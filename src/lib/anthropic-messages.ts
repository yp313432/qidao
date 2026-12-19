import type { ApiMessage, ChatDelta } from "./chat-client.ts";
import { normalizeUsage } from "./request-accounting.ts";
import { claudeCacheControl, claudeCachePoints, claudeCacheTtlRoute, describeClaudeCache, type ClaudeCacheTrace, type PromptCacheHint } from "./prompt-cache.ts";

export type UpstreamProtocol = "openai" | "anthropic";
type Block = Record<string, unknown>;
type Tool = { type?: string; function?: { name: string; description?: string; parameters?: unknown } };

export function anthropicEndpoint(base: string, resource: "messages" | "models") {
  const url = new URL(base);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("Anthropic 上游地址格式无效");
  }
  const path = url.pathname.replace(/\/+$/, "").replace(/\/v1\/(?:messages|models)$/, "/v1");
  url.pathname = (path || "/v1") + "/" + resource;
  return url.toString();
}

export const anthropicHeaders = (key: string) => ({
  "content-type": "application/json",
  "x-api-key": key,
  "anthropic-version": "2023-06-01",
});

function blocks(content: ApiMessage["content"]): Block[] {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  return content.flatMap((part): Block[] => {
    if (part.type === "text") return part.text ? [{ type: "text", text: part.text }] : [];
    if (part.type !== "image_url") return [];
    const url = part.image_url.url;
    const image = /^data:(image\/(?:jpeg|png|gif|webp));base64,([a-zA-Z0-9+/=\s]+)$/.exec(url);
    if (image) return [{ type: "image", source: { type: "base64", media_type: image[1], data: image[2] } }];
    if (/^https?:\/\//i.test(url)) return [{ type: "image", source: { type: "url", url } }];
    return [{ type: "text", text: "【此图片格式无法发送给 Anthropic】" }];
  });
}

export function anthropicPayload(
  model: string, maxTokens: number, messages: readonly ApiMessage[], tools: readonly Tool[] | undefined,
  cache?: PromptCacheHint, stream = true, observe?: (trace: ClaudeCacheTrace) => void, base?: string,
) {
  const system: Block[] = [];
  const dialogue: { role: "user" | "assistant"; content: Block[] }[] = [];
  const nativeTools = (tools ?? []).flatMap((tool) => {
    const fn = tool.function;
    return fn && tool.type === "function"
      ? [{ name: fn.name, description: fn.description, input_schema: fn.parameters ?? { type: "object", properties: {} } }]
      : [];
  });
  const points = claudeCachePoints(messages, nativeTools, model, cache);
  const ttl = claudeCacheTtlRoute(base, model, "anthropic") ? cache?.ttl : undefined;
  if (cache) observe?.(describeClaudeCache(points, messages, cache, ttl));
  for (const [index, message] of messages.entries()) {
    const content = blocks(message.content);
    if (message.role === "system") {
      if (points.has(index) && content.length) content.at(-1)!.cache_control = claudeCacheControl(ttl);
      system.push(...content);
      continue;
    }
    if (message.role === "assistant") {
      for (const call of message.tool_calls ?? []) {
        let args: unknown;
        try { args = JSON.parse(call.function.arguments); } catch { /* keep an empty input */ }
        const input = args && typeof args === "object" && !Array.isArray(args) ? args : {};
        content.push({ type: "tool_use", id: call.id, name: call.function.name, input });
      }
    } else if (message.role === "tool") {
      content.splice(0, content.length, { type: "tool_result", tool_use_id: message.tool_call_id, content: content.slice() });
    }
    if (points.has(index) && content.length) content.at(-1)!.cache_control = claudeCacheControl(ttl);
    if (!content.length) continue;
    const role = message.role === "assistant" ? "assistant" : "user";
    if (dialogue.at(-1)?.role === role) dialogue.at(-1)!.content.push(...content);
    else dialogue.push({ role, content });
  }
  if (dialogue[0]?.role === "assistant") dialogue.unshift({ role: "user", content: [{ type: "text", text: "请继续以下对话。" }] });
  return { model, max_tokens: maxTokens, stream, ...(system.length ? { system } : {}),
    messages: dialogue, ...(nativeTools.length ? { tools: nativeTools } : {}) };
}

type UpstreamPacket = {
  type?: string;
  index?: number;
  error?: { message?: string };
  content_block?: ClaudeBlock;
  content?: ClaudeBlock[];
  message?: { usage?: Block };
  usage?: Block;
  stop_reason?: string;
  delta?: { type?: string; text?: string; thinking?: string; partial_json?: string; stop_reason?: string };
};
type ClaudeBlock = {type?: string; text?: string; thinking?: string; id?: string; name?: string; input?: unknown};

function emitBlock(block: ClaudeBlock, index: number, receive: (d: ChatDelta) => void, streaming = false) {
  if (block.type === "tool_use" && block.id && block.name) {
    receive({ toolCalls: [{ index, id: block.id, type: "function",
      function: { name: block.name, arguments: streaming ? "" : JSON.stringify(block.input ?? {}) } }] });
  } else if (block.type === "text" && block.text) receive({ content: block.text });
  else if (block.type === "thinking" && block.thinking) receive({ thinking: block.thinking });
}

function finish(reason: string) {
  return reason === "end_turn" || reason === "stop_sequence" ? "stop" : reason === "max_tokens" ? "length" : reason === "tool_use" ? "tool_calls" : reason;
}

export function consumeAnthropicWhole(packet: UpstreamPacket, receive: (d: ChatDelta) => void) {
  packet.content?.forEach((block, i) => emitBlock(block, i, receive));
  if (packet.usage) receive({ usage: normalizeUsage(packet.usage) });
  if (packet.stop_reason) receive({ finishReason: finish(packet.stop_reason) });
  if (!packet.content?.length) receive({ error: packet.error?.message || "Anthropic 上游没返回内容" });
  receive({ done: true });
}

export async function consumeAnthropicSse(body: ReadableStream<Uint8Array>, receive: (d: ChatDelta) => void, signal?: AbortSignal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let ended = false;
  let usage: Block = {};
  const onAbort = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", onAbort, { once: true });
  function event(frame: string) {
    const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (!data || data === "[DONE]") return;
    let packet: UpstreamPacket;
    try { packet = JSON.parse(data); } catch { return; }
    const snapshot = { ...packet.message?.usage, ...packet.usage };
    if (Object.keys(snapshot).length) {
      usage = { ...usage, ...snapshot };
      receive({ usage: normalizeUsage(usage) });
    }
    if (packet.type === "message_start" || packet.type === "ping") receive({});
    if (packet.type === "content_block_start" && packet.content_block) emitBlock(packet.content_block, packet.index ?? 0, receive, true);
    if (packet.type === "content_block_delta") {
      const d = packet.delta;
      if (d?.type === "text_delta" && d.text) receive({ content: d.text });
      if (d?.type === "thinking_delta" && d.thinking) receive({ thinking: d.thinking });
      if (d?.type === "input_json_delta" && d.partial_json) {
        receive({ toolCalls: [{ index: packet.index ?? 0, function: { arguments: d.partial_json } }] });
      }
    }
    if (packet.type === "message_delta" && packet.delta?.stop_reason) receive({ finishReason: finish(packet.delta.stop_reason) });
    if (packet.type === "error") {
      ended = true;
      receive({ error: packet.error?.message || "Anthropic 上游返回错误", done: true });
    } else if (packet.type === "message_stop") {
      ended = true;
      receive({ done: true });
    }
  }
  try {
    while (!ended) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop() ?? "";
      if (pending.length > 2_000_000) { receive({ error: "Anthropic 流式响应过大", done: true }); break; }
      for (const frame of frames) { event(frame); if (ended) break; }
      if (done) {
        if (!ended && pending.trim()) event(pending);
        if (!ended) receive({ error: "Anthropic 回复流提前断开", done: true });
        break;
      }
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
