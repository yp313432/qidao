/** 上游协议体检与客户端流式基准。探针使用固定输入，不读取聊天记录。 */

import { nativeHttp, looksLikeNetworkBlock } from "./native-http.ts";
import { completionTokenLimit } from "./upstream-compat.ts";
import { normalizeUpstreamAddress } from "./upstream-directory.ts";
import { readModelChunk } from "./generation-policy.ts";

export type ProbeItem = {
  key: string;
  label: string;
  /** true = 正常，false = 有问题，null = 没测出结论（网络/鉴权失败等） */
  pass: boolean | null;
  detail: string;
};

export type UpstreamProbeResult = {
  ok: boolean;
  items: ProbeItem[];
  /** 人话结论（可能多条） */
  verdict: string[];
  error?: string;
};

/** 固定文本：中英混排 + 数字 + emoji，不同分词器数出来的 token 数差得明显 */
const FINGERPRINT_TEXT = `请只回复一个字符：好。
下面这段文字用来测分词：Yisle 是一个把长期记忆、情绪和星空放在一起的小应用。它在 2026 年 11 月 1 日凌晨改过一版界面，包含中文标点、英文单词 memory / emotion / universe、数字 42 和 3.14159，以及 emoji 🌙 与 ✨。请不要改写、不要解释，只需确认收到。`;

export type UpstreamProbeTarget = {
  base: string;
  key: string;
  model: string;
  signal?: AbortSignal;
};
type Base = UpstreamProbeTarget;

function joinUrl(base: string, path: string) {
  const address = normalizeUpstreamAddress(base);
  if (!address) throw new Error("API 地址无效");
  return new URL(address).pathname === "/" ? `${address}/v1${path}` : `${address}${path}`;
}

export async function requestUpstreamProbe(
  { base, key, signal }: Base,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<{ status: number; json: unknown; text: string }> {
  signal?.throwIfAborted();
  const url = joinUrl(base, path);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${key}`,
  };
  const bodyText = init.body === undefined ? undefined : JSON.stringify(init.body);
  const requestSignal = deadline(signal);

  // 先直接 fetch（Web / 允许跨域的上游都能走通）
  try {
    const res = await fetch(url, {
      method: init.method ?? "GET",
      headers,
      body: bodyText,
      redirect: "error",
      signal: requestSignal,
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  } catch (err) {
    // App 里被 CORS 拦（Failed to fetch）→ 退到原生请求再来一次
    signal?.throwIfAborted();
    if (!looksLikeNetworkBlock(err)) throw err;
    const native = await nativeProbe(
      {
        url,
        method: init.method ?? "GET",
        headers,
        data: init.body,
      },
      requestSignal,
    );
    if (!native) throw err;
    const text =
      typeof native.data === "string" ? native.data : JSON.stringify(native.data ?? null);
    return { status: native.status, json: parseJson(text), text };
  }
}

function pick(obj: unknown, path: (string | number)[]): unknown {
  let cur: unknown = obj;
  for (const k of path) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string | number, unknown>)[k];
  }
  return cur;
}

export async function probeUpstreamModel(input: Base): Promise<UpstreamProbeResult> {
  const cfg: Base = {
    base: input.base.trim(),
    key: input.key.trim(),
    model: input.model.trim(),
    signal: input.signal,
  };
  const items: ProbeItem[] = [];
  const verdict: string[] = [];

  // ① 模型清单
  let modelIds: string[] = [];
  try {
    const r = await requestUpstreamProbe(cfg, "/models");
    const data = pick(r.json, ["data"]);
    if (Array.isArray(data)) {
      modelIds = data.map((m) => String((m as { id?: string }).id ?? "")).filter(Boolean);
    }
    const hit = modelIds.includes(cfg.model);
    items.push({
      key: "models",
      label: "这个模型名在上游清单里",
      pass: r.status === 200 ? hit : null,
      detail:
        r.status !== 200
          ? `清单没拿到（HTTP ${r.status}）`
          : hit
            ? `清单里有它（共 ${modelIds.length} 个）`
            : `清单里没有「${cfg.model}」（共 ${modelIds.length} 个，有些中转只给别名）`,
    });
  } catch (err) {
    items.push({
      key: "models",
      label: "这个模型名在上游清单里",
      pass: null,
      detail: `请求失败：${(err as Error).message}`,
    });
  }

  // ② 分词指纹
  let promptTokens: number | null = null;
  try {
    const r = await requestUpstreamProbe(cfg, "/chat/completions", {
      method: "POST",
      body: {
        model: cfg.model,
        messages: [{ role: "user", content: FINGERPRINT_TEXT }],
        ...completionTokenLimit(cfg.base, 256),
        stream: false,
      },
    });
    promptTokens = (pick(r.json, ["usage", "prompt_tokens"]) as number | undefined) ?? null;
    items.push({
      key: "fingerprint",
      label: "分词指纹（同一段固定文本的 prompt_tokens）",
      pass: r.status === 200 && promptTokens !== null,
      detail:
        r.status === 200
          ? promptTokens === null
            ? "上游没回 usage.prompt_tokens"
            : `${promptTokens} tokens —— 记下来，换站或换模型时对比这一项`
          : `HTTP ${r.status}`,
    });
  } catch (err) {
    items.push({
      key: "fingerprint",
      label: "分词指纹（同一段固定文本的 prompt_tokens）",
      pass: null,
      detail: `请求失败：${(err as Error).message}`,
    });
  }

  // ③ 思考链开关
  try {
    const off = await requestUpstreamProbe(cfg, "/chat/completions", {
      method: "POST",
      body: {
        model: cfg.model,
        messages: [{ role: "user", content: "现在几点？用一句话回答。" }],
        ...completionTokenLimit(cfg.base, 64),
        thinking: { type: "disabled" },
      },
    });
    const on = await requestUpstreamProbe(cfg, "/chat/completions", {
      method: "POST",
      body: {
        model: cfg.model,
        messages: [{ role: "user", content: "现在几点？用一句话回答。" }],
        ...completionTokenLimit(cfg.base, 64),
        thinking: { type: "enabled" },
        reasoning_effort: "max",
      },
    });
    const thinkOn = pick(on.json, ["choices", 0, "message", "reasoning_content"]);
    const lenOn = typeof thinkOn === "string" ? thinkOn.length : 0;
    const lenOff = (() => {
      const v = pick(off.json, ["choices", 0, "message", "reasoning_content"]);
      return typeof v === "string" ? v.length : 0;
    })();
    const hasField = lenOn > 0;
    items.push({
      key: "thinking",
      label: "思考链：能开能关，长度有差别",
      pass: hasField ? lenOn > lenOff : null,
      detail: hasField
        ? `关思考 ${lenOff} 字 / 开思考 ${lenOn} 字`
        : "拿不到 reasoning_content：要么不是思考型模型，要么上游把思考字段丢了",
    });
    if (!hasField)
      verdict.push("无法确认思考参数是否透传。部分模型或协议不返回 reasoning_content。");
    else if (lenOn <= lenOff) verdict.push("这一轮未观察到开关思考后的预期差异。");
  } catch (err) {
    items.push({
      key: "thinking",
      label: "思考链：能开能关，长度有差别",
      pass: null,
      detail: `请求失败：${(err as Error).message}`,
    });
  }

  // ④ tools
  try {
    const r = await requestUpstreamProbe(cfg, "/chat/completions", {
      method: "POST",
      body: {
        model: cfg.model,
        messages: [{ role: "user", content: "现在几点？请调用 get_time 工具，不要自己编。" }],
        ...completionTokenLimit(cfg.base, 120),
        tools: [
          {
            type: "function",
            function: {
              name: "get_time",
              description: "获取当前时间",
              parameters: { type: "object", properties: {} },
            },
          },
        ],
      },
    });
    const calls =
      (pick(r.json, ["choices", 0, "message", "tool_calls"]) as unknown[] | undefined) ?? [];
    const called =
      Array.isArray(calls) && calls.some((call) => pick(call, ["function", "name"]) === "get_time");
    items.push({
      key: "tools",
      label: "认原生 tools（回结构化 tool_calls）",
      pass: r.status === 200 ? called : null,
      detail:
        r.status === 200
          ? called
            ? "探针收到结构化工具调用"
            : "这次请求没有返回结构化工具调用"
          : `HTTP ${r.status}`,
    });
    if (r.status === 200 && !called)
      verdict.push("这次工具探针没有返回调用，可切换同型号的线路复测。");
  } catch (err) {
    items.push({
      key: "tools",
      label: "认原生 tools（回结构化 tool_calls）",
      pass: null,
      detail: `请求失败：${(err as Error).message}`,
    });
  }

  input.signal?.throwIfAborted();
  return { ok: items.every((item) => item.pass === true), items, verdict };
}

function deadline(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(35_000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

// Capacitor may finish an already-sent HTTP call after the UI stops waiting.
async function nativeProbe(options: Parameters<typeof nativeHttp>[0], signal: AbortSignal) {
  signal.throwIfAborted();
  let onAbort: () => void = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([nativeHttp({ ...options, disableRedirects: true }), cancelled]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const expected = Array.from({ length: 48 }, (_, index) => index + 1);
const prompt = "把整数 1 到 48 按从小到大写成一个完整 JSON 数组。只输出数组，不加解释或代码围栏。";

export type RelaySample = {
  totalMs: number;
  firstTextMs?: number;
  charsPerSecond?: number;
  chunks: number;
  complete: boolean;
  correct: boolean;
  mode: "stream" | "buffered" | "unknown";
  detail?: string;
};

export async function measureRelaySample(
  target: Base,
  fetchImpl: typeof fetch = fetch,
): Promise<RelaySample> {
  const started = performance.now();
  const url = joinUrl(target.base, "/chat/completions");
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${target.key.trim()}`,
  };
  const body = {
    model: target.model.trim(),
    messages: [{ role: "user", content: prompt }],
    ...completionTokenLimit(target.base, 1024),
    stream: true,
  };
  let firstAt: number | undefined;
  let lastAt: number | undefined;
  let chars = 0;
  let firstChars = 0;
  let chunks = 0;
  let answer = "";
  let stopped = false;
  let mode: RelaySample["mode"] = "unknown";
  let detail: string | undefined;
  const signal = deadline(target.signal);
  const acceptBuffered = (json: unknown) => {
    mode = "buffered";
    const content = pick(json, ["choices", 0, "message", "content"]);
    answer = typeof content === "string" ? content : "";
    stopped = pick(json, ["choices", 0, "finish_reason"]) === "stop";
    if (!stopped) detail = "整段响应缺少正常结束标记，或已截断。";
  };
  try {
    let response: Response | undefined;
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
      if (!looksLikeNetworkBlock(error)) throw error;
      const native = await nativeProbe(
        {
          url,
          method: "POST",
          headers,
          data: { ...body, stream: false },
        },
        signal,
      );
      signal.throwIfAborted();
      if (!native) throw error;
      if (native.status < 200 || native.status >= 300) detail = `HTTP ${native.status}`;
      else acceptBuffered(typeof native.data === "string" ? parseJson(native.data) : native.data);
    }
    if (response) {
      if (!response.ok) {
        detail = `HTTP ${response.status}`;
        void response.body?.cancel().catch(() => {});
      } else if (/application\/json/i.test(response.headers.get("content-type") ?? "")) {
        acceptBuffered(await response.json());
      } else if (response.body) {
        mode = "stream";
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        const consume = (line: string) => {
          if (!line.startsWith("data:")) return false;
          const data = line.slice(5).trim();
          if (data === "[DONE]") return true;
          const packet = parseJson(data);
          if (pick(packet, ["error"])) throw new Error("上游在流中返回错误");
          const finish = pick(packet, ["choices", 0, "finish_reason"]);
          if (typeof finish === "string") {
            stopped = finish === "stop";
            if (!stopped) detail = `结束原因：${finish.slice(0, 40)}`;
          }
          const content = pick(packet, ["choices", 0, "delta", "content"]);
          if (typeof content === "string" && content.length) {
            const received = Array.from(content).length;
            if (firstAt === undefined && content.trim()) {
              firstAt = performance.now();
              firstChars = received;
            }
            if (firstAt !== undefined) {
              lastAt = performance.now();
              chars += received;
              chunks += 1;
            }
            answer += content;
            if (answer.length > 65_536) throw new Error("探针返回内容过大");
          }
          return false;
        };
        try {
          while (true) {
            const { done, value } = await readModelChunk(reader, signal);
            buffer += decoder.decode(value, { stream: !done });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            if (buffer.length > 262_144) throw new Error("探针流式片段过大");
            if (lines.some((line) => consume(line.trimEnd()))) break;
            if (done) {
              consume(buffer.trimEnd());
              break;
            }
          }
        } finally {
          void reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        if (!detail && !stopped) detail = "流提前结束，未收到正常结束标记。";
      }
    }
  } catch (error) {
    target.signal?.throwIfAborted();
    stopped = false;
    detail = signal.aborted
      ? "请求超时"
      : looksLikeNetworkBlock(error)
        ? "连接失败或浏览器跨域限制"
        : "无法读取上游响应";
  }
  const parsed = parseJson(answer.trim());
  const correct =
    Array.isArray(parsed) &&
    parsed.length === expected.length &&
    expected.every((value, index) => parsed[index] === value);
  const duration = firstAt === undefined || lastAt === undefined ? 0 : lastAt - firstAt;
  return {
    totalMs: Math.round(performance.now() - started),
    firstTextMs: firstAt === undefined ? undefined : Math.round(firstAt - started),
    charsPerSecond:
      duration >= 20 && stopped ? Math.round(((chars - firstChars) * 1000) / duration) : undefined,
    chunks,
    complete: stopped && Boolean(answer.trim()),
    correct,
    mode,
    detail,
  };
}
