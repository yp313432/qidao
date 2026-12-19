/** 诊断只发送内置文字和无副作用的测试工具。 */
import {
  MODEL_IDLE_TIMEOUT_MS,
  readModelChunk,
  withModelIdleTimeout,
} from "./generation-policy.ts";
import { type WireEffort } from "./models.ts";
import { nativeHttp, looksLikeNetworkBlock } from "./native-http.ts";
import { completionTokenLimit } from "./upstream-compat.ts";
import { anthropicEndpoint, anthropicHeaders, anthropicPayload, consumeAnthropicWhole, consumeAnthropicSse, type UpstreamProtocol } from "./anthropic-messages.ts";
import type { ApiMessage, ChatDelta } from "./chat-client.ts";
import { normalizeUpstreamAddress } from "./upstream-directory.ts";

export const relayTimingText =
  "今天傍晚，风从窗边吹进来。我们泡了一壶热茶，等雨停了就去河边散步，回来的路上再买一束花。";
export const relayFingerprintText =
  "请只回复「好」。计数样本：Yisle｜记忆 memory / 星光 starlight。时间 21:08，数字 42 与 3.14159，表情 🌙✨。";

type Target = {
  base: string;
  key: string;
  model: string;
  maxTokens: number;
  effort?: WireEffort;
  protocol?: UpstreamProtocol;
  signal?: AbortSignal;
};

type ToolCall = {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
};

type Message = {
  content?: string | null;
  tool_calls?: ToolCall[];
  reasoning_content?: string | null;
  reasoning?: string | null;
};

type Completion = {
  model?: string;
  error?: unknown;
  usage?: { prompt_tokens?: number };
  choices?: {
    message?: Message;
    delta?: { content?: string | null };
    finish_reason?: string | null;
  }[];
};

type ChatPayload = {
  messages: object[];
  stream: boolean;
  tools?: object[];
};

type ProbeFailure = { message: string; status?: number };

export type RelaySample = {
  elapsedMs: number;
  firstTextMs?: number;
  mode: "stream" | "whole" | "unknown";
  streamedText: boolean;
  hasText: boolean;
  complete: boolean;
  exact: boolean;
  model?: string;
  detail?: string;
  status?: number;
};

export type RelayFingerprint = { tokens?: number; detail?: string; status?: number };
export type RelayToolResult = { pass: boolean; detail: string; status?: number };

export function stopsRelayCheck(status?: number) {
  return status === 401 || status === 402 || status === 403 || status === 429;
}

class ProbeResponseError extends Error {}

class HttpProbeError extends ProbeResponseError {
  readonly status: number;

  constructor(status: number) {
    super(
      (
        {
          401: "密钥未通过验证",
          402: "站点余额不足",
          403: "站点拒绝此请求",
          404: "找不到该接口或模型",
          429: "站点限流或额度用完",
        } as Record<number, string>
      )[status] ?? `站点返回 HTTP ${status}`,
    );
    this.status = status;
  }
}

function probeFailure(error: unknown, signal: AbortSignal, caller?: AbortSignal): ProbeFailure {
  caller?.throwIfAborted();
  if (signal.aborted) return { message: "等待站点回复超时" };
  if (error instanceof HttpProbeError) return { message: error.message, status: error.status };
  if (error instanceof ProbeResponseError) return { message: error.message };
  if (looksLikeNetworkBlock(error)) return { message: "当前网络无法读取站点回复" };
  return { message: "无法读取站点回复" };
}

function probeSignal(caller?: AbortSignal) {
  const deadline = AbortSignal.timeout(MODEL_IDLE_TIMEOUT_MS);
  return caller ? AbortSignal.any([caller, deadline]) : deadline;
}

async function request(
  target: Target,
  payload: ChatPayload,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
): Promise<{ response: Response } | { json: unknown }> {
  signal.throwIfAborted();
  const address = normalizeUpstreamAddress(target.base);
  if (!address) throw new Error("站点地址无效");
  const base = new URL(address).pathname === "/" ? `${address}/v1` : address;
  const native = target.protocol === "anthropic";
  const url = native ? anthropicEndpoint(base, "messages") : `${base}/chat/completions`;
  const headers = native ? anthropicHeaders(target.key.trim()) : {
    "Content-Type": "application/json",
    Authorization: `Bearer ${target.key.trim()}`,
  };
  const effort = target.effort;
  const body = native ? anthropicPayload(target.model.trim(), target.maxTokens, payload.messages as ApiMessage[], payload.tools, undefined, payload.stream) : {
    ...payload,
    model: target.model.trim(),
    ...completionTokenLimit(base, target.maxTokens),
    ...(effort && {
      thinking: { type: effort.thinking ? "enabled" : "disabled" },
      ...(effort.effort && { reasoning_effort: effort.effort }),
    }),
  };

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal,
    });
  } catch (error) {
    signal.throwIfAborted();
    // 原生 HTTP 只读整段。流式失败时保留原结果，由后面的独立整段请求走回退。
    if (payload.stream || !looksLikeNetworkBlock(error)) throw error;
    const native = await withModelIdleTimeout(
      signal,
      () => {},
      () => nativeHttp({ url, method: "POST", headers, data: body, disableRedirects: true }),
    );
    signal.throwIfAborted();
    if (!native) throw error;
    if (native.status < 200 || native.status >= 300) throw new HttpProbeError(native.status);
    return { json: typeof native.data === "string" ? JSON.parse(native.data) : native.data };
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new HttpProbeError(response.status);
  }
  return { response };
}

function asCompletion(value: unknown): Completion {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ProbeResponseError("回复格式无效");
  const result = value as Completion;
  if (result.error) throw new ProbeResponseError("站点在回复中返回错误");
  return result;
}

function anthropicCompletion(value: unknown): Completion {
  if (!value || typeof value !== "object" || !("content" in value) || !Array.isArray(value.content)) {
    throw new ProbeResponseError("不是 Anthropic Messages 回复");
  }
  const message: Message = { content: "", tool_calls: [] };
  let finish: string | undefined;
  let tokens: number | undefined;
  consumeAnthropicWhole(value as Parameters<typeof consumeAnthropicWhole>[0], (delta) => {
    if (delta.error) throw new ProbeResponseError(delta.error);
    if (delta.content) message.content += delta.content;
    if (delta.toolCalls) message.tool_calls!.push(...delta.toolCalls.map(({ id, type, function: fn }) => ({
      id, type, function: fn && { name: fn.name, arguments: typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments) },
    })));
    if (delta.finishReason) finish = delta.finishReason;
    if (delta.usage?.prompt !== undefined) tokens = delta.usage.prompt;
  });
  return { model: "model" in value && typeof value.model === "string" ? value.model : undefined,
    choices: [{ message, finish_reason: finish }], usage: { prompt_tokens: tokens } };
}

async function requestWhole(
  target: Target,
  payload: Omit<ChatPayload, "stream">,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
) {
  const reply = await request(target, { ...payload, stream: false }, signal, fetchImpl);
  if (
    "response" in reply &&
    reply.response.headers.get("content-type")?.includes("text/event-stream")
  ) {
    void reply.response.body?.cancel().catch(() => {});
    throw new ProbeResponseError("请求整段时站点仍返回流式数据");
  }
  const value = "response" in reply ? await reply.response.json() : reply.json;
  return target.protocol === "anthropic" ? anthropicCompletion(value) : asCompletion(value);
}

function requestModel(message: Completion) {
  return typeof message.model === "string" ? message.model.trim() || undefined : undefined;
}

function endDetail(reason: string | null | undefined, hasText: boolean) {
  if (reason === "length")
    return hasText ? "达到生成上限，正文没回完" : "达到生成上限，没有收到正文";
  if (reason === "content_filter") return "站点过滤了这次回复";
  if (!hasText) return "没有收到正文";
  if (reason !== "stop") return "没收到正常结束标记";
}

export async function measureRelaySample(
  target: Target,
  stream: boolean,
  fetchImpl: typeof fetch = fetch,
): Promise<RelaySample> {
  const started = performance.now();
  const signal = probeSignal(target.signal);
  const prompt = {
    messages: [
      { role: "user", content: `请原样回复下面这段文字，不加引号或解释。\n${relayTimingText}` },
    ],
  };
  const sample: RelaySample = {
    elapsedMs: 0,
    mode: "unknown",
    streamedText: false,
    hasText: false,
    complete: false,
    exact: false,
  };
  let answer = "";
  let finish: string | null | undefined;
  const acceptWhole = (packet: Completion) => {
    sample.mode = "whole";
    sample.model = requestModel(packet);
    const choice = packet.choices?.[0];
    answer = typeof choice?.message?.content === "string" ? choice.message.content : "";
    finish = choice?.finish_reason;
  };

  try {
    if (!stream) {
      acceptWhole(await requestWhole(target, prompt, signal, fetchImpl));
    } else {
      const result = await request(target, { ...prompt, stream }, signal, fetchImpl);
      if (!("response" in result)) throw new Error("没有流式响应");
      const response = result.response;
      if (/application\/json/i.test(response.headers.get("content-type") ?? "")) {
        const value: unknown = await response.json();
        acceptWhole(target.protocol === "anthropic" ? anthropicCompletion(value) : asCompletion(value));
      } else if (response.body && target.protocol === "anthropic") {
        sample.mode = "stream";
        let segments = 0;
        await withModelIdleTimeout(signal, (delta: ChatDelta) => {
          if (delta.error) throw new ProbeResponseError(delta.error);
          if (delta.finishReason) finish = delta.finishReason;
          if (!delta.content) return;
          if (sample.firstTextMs === undefined && delta.content.trim()) sample.firstTextMs = performance.now() - started;
          answer += delta.content;
          if (answer.length > 65_536) throw new ProbeResponseError("回复过长");
          sample.streamedText = ++segments > 1;
        }, (active, receive) => consumeAnthropicSse(response.body!, receive, active));
      } else if (response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let textReads = 0;
        const consume = (line: string) => {
          if (!line.startsWith("data:")) return false;
          const data = line.slice(5).trim();
          if (!data) return false;
          if (data === "[DONE]") return true;
          const packet = asCompletion(JSON.parse(data));
          sample.mode = "stream";
          sample.model = requestModel(packet) ?? sample.model;
          const choice = packet.choices?.[0];
          if (typeof choice?.finish_reason === "string") finish = choice.finish_reason;
          const text = choice?.delta?.content ?? choice?.message?.content;
          if (typeof text === "string" && text.length) {
            answer = choice?.delta ? answer + text : text;
            if (sample.firstTextMs === undefined && text.trim()) {
              sample.firstTextMs = performance.now() - started;
            }
            if (answer.length > 65_536) throw new Error("回复过长");
          }
          return false;
        };
        try {
          while (true) {
            const { value, done } = await readModelChunk(reader, signal);
            buffer += decoder.decode(value, { stream: !done });
            const lines = buffer.split("\n");
            buffer = done ? "" : (lines.pop() ?? "");
            if (buffer.length > 262_144) throw new Error("流式数据过长");
            const previous = answer.trimEnd().length;
            const ended = lines.some((line) => consume(line.trimEnd()));
            if (answer.trimEnd().length > previous && answer.trim()) textReads++;
            sample.streamedText = textReads > 1;
            if (done || ended) break;
          }
        } finally {
          void reader.cancel().catch(() => {});
          reader.releaseLock();
        }
      }
    }
    sample.hasText = Boolean(answer.trim());
    sample.complete = finish === "stop" && sample.hasText;
    sample.exact = sample.complete && answer.trim() === relayTimingText;
    sample.detail = endDetail(finish, sample.hasText);
  } catch (error) {
    const failure = probeFailure(error, signal, target.signal);
    sample.hasText = Boolean(answer.trim());
    sample.detail = failure.message;
    sample.status = failure.status;
  }
  sample.elapsedMs = performance.now() - started;
  return sample;
}

export async function probeRelayFingerprint(
  target: Target,
  fetchImpl: typeof fetch = fetch,
): Promise<RelayFingerprint> {
  const signal = probeSignal(target.signal);
  try {
    const packet = await requestWhole(
      target,
      { messages: [{ role: "user", content: relayFingerprintText }] },
      signal,
      fetchImpl,
    );
    const count = packet.usage?.prompt_tokens;
    return typeof count === "number" && Number.isSafeInteger(count) && count >= 0
      ? { tokens: count }
      : { detail: "站点没有回报输入 Token 数" };
  } catch (error) {
    const failure = probeFailure(error, signal, target.signal);
    return { detail: failure.message, status: failure.status };
  }
}

export async function probeRelayTools(
  target: Target,
  fetchImpl: typeof fetch = fetch,
): Promise<RelayToolResult> {
  const marker = crypto.randomUUID().slice(0, 8);
  const toolResult = `yisle-${crypto.randomUUID().slice(0, 8)}`;
  const name = "yisle_test_marker";
  const tools = [
    {
      type: "function",
      function: {
        name,
        description: "接收本次诊断的编号并返回一个结果编号。",
        parameters: {
          type: "object",
          properties: { marker: { type: "string" } },
          required: ["marker"],
          additionalProperties: false,
        },
      },
    },
  ];
  const user = {
    role: "user",
    content: `调用 ${name} 工具，将 marker 设为 ${marker}。拿到工具结果后，只回复工具返回的结果编号。`,
  };
  let stage = "调用工具";
  let signal = probeSignal(target.signal);
  try {
    const first = await requestWhole(target, { messages: [user], tools }, signal, fetchImpl);
    const message = first.choices?.[0]?.message;
    const calls = message?.tool_calls;
    if (!Array.isArray(calls) || !calls.length) return { pass: false, detail: "没有收到工具调用" };
    const call = calls[0];
    if (calls.length !== 1 || !call?.id || call.function?.name !== name) {
      return { pass: false, detail: "返回的工具调用不符合要求" };
    }
    let args: unknown;
    try {
      args = JSON.parse(call.function.arguments ?? "");
    } catch {
      return { pass: false, detail: "工具参数不是有效 JSON" };
    }
    if (
      !args ||
      typeof args !== "object" ||
      Object.keys(args).length !== 1 ||
      !("marker" in args) ||
      args.marker !== marker
    ) {
      return { pass: false, detail: "工具参数和本次编号不一致" };
    }

    stage = "读回工具结果";
    signal = probeSignal(target.signal);
    const second = await requestWhole(
      target,
      {
        messages: [
          user,
          {
            role: "assistant",
            content: message?.content ?? "",
            tool_calls: calls,
            ...(message?.reasoning_content && { reasoning_content: message.reasoning_content }),
            ...(message?.reasoning && { reasoning: message.reasoning }),
          },
          { role: "tool", tool_call_id: call.id, content: toolResult },
        ],
        tools,
      },
      signal,
      fetchImpl,
    );
    const choice = second.choices?.[0];
    const content = choice?.message?.content;
    const pass =
      choice?.finish_reason === "stop" &&
      typeof content === "string" &&
      content.trim() === toolResult;
    return { pass, detail: pass ? "参数正确，也能读回工具结果" : "已调用工具，未正确读回结果" };
  } catch (error) {
    const failure = probeFailure(error, signal, target.signal);
    return { pass: false, detail: `${stage}时：${failure.message}`, status: failure.status };
  }
}
