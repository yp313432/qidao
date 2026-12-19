import { makeDirectRound, type ApiMessage } from "./chat-client.ts";
import { failedProbeResult, type ToolProbeResult } from "./tool-probe.ts";

/** Same transport as chat, using only a synthetic tool that is never executed. */
export async function probeAnthropicToolCalling(base: string, key: string, model: string): Promise<ToolProbeResult> {
  const started = Date.now();
  const signal = AbortSignal.timeout(20_000);
  const messages: ApiMessage[] = [{ role: "user", content: '调用 yisle_test_marker，参数 marker 填 "coffee"。不要直接回复。' }];
  const tools = [{ type: "function" as const, function: {
    name: "yisle_test_marker", description: "仅供工具连接检测",
    parameters: { type: "object", properties: { marker: { type: "string" } }, required: ["marker"] },
  } }];
  try {
    let mode: "stream" | "whole" | undefined;
    const fetchForProbe: typeof fetch = async (...args) => {
      const res = await fetch(...args);
      if (res.ok) mode = /text\/event-stream/i.test(res.headers.get("content-type") ?? "") ? "stream" : "whole";
      return res;
    };
    const send = makeDirectRound({ model: "haiku", name: "", messages, tools: [], customBaseUrl: base,
      customApiKey: key, upstreamModel: model, upstreamProtocol: "anthropic" }, fetchForProbe);
    const result = await send({ messages, tools, maxTokens: 120, signal, onDelta: () => {} });
    const ok = !result.error && result.toolCalls.some((call) => {
      if (call.name !== "yisle_test_marker" || !call.id) return false;
      try { return JSON.parse(call.args).marker === "coffee"; } catch { return false; }
    });
    return { ...failedProbeResult(""), ok, httpOk: !result.error, streamToolCall: ok && mode === "stream",
      nonStreamToolCall: ok && mode !== "stream", latencyMs: Date.now() - started,
      error: ok ? undefined : result.error || "没有收到符合要求的测试工具调用" };
  } catch {
    return { ...failedProbeResult("Anthropic 工具检测未完成，请检查网络。"), latencyMs: Date.now() - started };
  }
}
