import { anthropicEndpoint, anthropicHeaders, anthropicPayload, consumeAnthropicSse, consumeAnthropicWhole, type UpstreamProtocol } from "./anthropic-messages.ts";
import { markHistoryVolatile, wirePromptCache, type ClaudeCacheTrace, type PromptCacheHint } from "./prompt-cache.ts";
import { withModelIdleTimeout, readModelChunk, ModelIdleTimeoutError } from "./generation-policy.ts";
import { StreamTextAccumulator } from "./reply-text.ts";
import { normalizeUsage, mergeReportedUsage, usageOptionsUnsupported } from "./request-accounting";
import { upstreamError } from "./chat-errors";
import { completionTokenLimit } from "./upstream-compat.ts";
import type { ModelId } from "./models";
import { DEFAULT_CHAT_OUTPUT_TOKENS } from "./models";
import type { ChatMessage, PermissionMode, ReplyStyle } from "./types";
import { attachmentsToText } from "./attachments";
import { assembleMessages } from "./prompt";
import type { PromptTool } from "./prompt";
import { createDeltaAccumulator, type WireToolCall } from "./tool-calls";
import { looksLikeToolsUnsupported } from "./tool-wire";
import { isNativeApp } from "./platform";
import { looksLikeNetworkBlock, nativeHttp } from "./native-http";
import type { ToolRoundResult, ToolRoundSend } from "./tool-loop";
import { estimateTokens } from "./tokens";
import { streamChatGptPlan } from "./chatgpt-plan.ts";
import { historyMessageTokens } from "./history-fit.ts";

export type ChatDelta = {
  thinking?: string;
  content?: string;
  /**
   * 原生 `tools` 的**分片增量**（OpenAI 兼容协议的原始形状）。
   * 直接透传给装配器（`lib/tool-calls`），别在这里拼 —— 分片规则只有一处实现。
   */
  toolCalls?: WireToolCall[];
  error?: string;
  done?: boolean;
  /** 上游返回的用量（有的实现只在最后一帧给） */
  usage?: { prompt?: number; completion?: number; cached?: number; cacheWritten?: number; total?: number };
  /** 服务端第一帧报回来的提示词指纹（用于判断前缀有没有变） */
  meta?: { promptHash?: string; systemTokens?: number; model?: string; cacheTrace?: ClaudeCacheTrace };
  /**
   * 上游给的结束原因（`stop` / `length` / `tool_calls` / `content_filter` …）。
   * `length` 表示**被 max_tokens 砍断** —— 抗截断（增量续写）靠它判断，
   * 以前这个字段根本没读，所以"砍断了"和"说完了"在客户端看来一模一样。
   */
  finishReason?: string;
};

/** 文本，或多模态的 content parts（OpenAI 风格）。 */
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

/** 发给上游的一条 `tool_calls`（只在**工具循环内部**的内存历史里出现） */
export type ApiToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type ApiMessage = {
  role: "user" | "assistant" | "system" | "tool";
  content: string | ContentPart[];
  /** 原生 tools：assistant 选中了哪些 function（回灌时必须原样带着） */
  tool_calls?: ApiToolCall[];
  /** 原生 tools：这条是哪个调用的结果 */
  tool_call_id?: string;
  /**
   * 这一条 assistant 消息**当时的思考链原文**（DeepSeek 思考模式要求）。
   *
   * 开了思考并携带 tools 时，历史 assistant（包括没有 tool_calls 的轮次）
   * 也必须回传，不能在下一条用户消息的历史组装中丢掉。
   */
  reasoning_content?: string;
};

/** 随每条消息一起上报的「用户此刻的状态」，让 AI 知道你在干什么。 */
export type ChatContext = {
  continuation?: string;
  documentText?: string;
  userMessageTiming?: string;
  /** 当前活动，例如「在听歌 · 夜航 · 播放中」 */
  activity?: string;
  /** 最近的活动轨迹（新 → 旧） */
  recent?: string[];
  /** 已被允许的能力（中文标题） */
  granted?: string[];
  /** 此刻正在播放的音乐（如果有） */
  nowPlaying?: string;
  /** 用户那边的天气（"晴 22°C"）—— 跟此刻并列，不塞进 aware 清单 */
  weather?: string;
  /** 逐项感知内容（已按权限过滤），每行形如「文档库：…」 */
  aware?: string[];
  /** 客户端当前时间 */
  now?: string;
};

export type ChatRequest = {
  model: ModelId;
  promptCache?: PromptCacheHint;
  messages: ApiMessage[];
  style?: ReplyStyle;
  /**
   * 要不要在系统提示词里加「可以分段说」这条规矩（见 `prompt.ts` 的 `segmentRule`）。
   *
   * 2026-11：条数/句数不再由旋钮定，交给模型自己按语气判断；设置页只留段间延迟。
   */
  segmentEnabled?: boolean;
  emotionReporting?: boolean;
  tools: PromptTool[];
  /**
   * **原生 `tools`（function calling）** —— 61 个内部动作的定义，见 `action-schema.ts`。
   *
   * 只有确认上游支持时才发（探测过 / 用户在设置里强制开）；
   * 走服务端时由 `/api/chat` 透传给上游，走直连时由 `streamDirect` 直接带上。
   * 不发就是老路子：动作写在正文的 ```qidao 代码块里（见 use-chat 的 takeActions）。
   */
  /**
   * 这一轮发给上游的 `tools`。
   *
   * 类型故意比 `ActionTool` 宽一点（`parameters: unknown`）：MCP 工具的 `inputSchema`
   * 是任意 JSON Schema，不是我们那张窄表 —— 见 `lib/external-tools.ts` 的文件头。
   */
  actionTools?: {
    type: "function";
    function: { name: string; description: string; parameters: unknown };
  }[];
  /**
   * 已经拼好的 messages（工具循环自带系统提示词 + tool 回灌时用，避免二次拼装）。
   *
   * ⚠️ 服务端**不会**用它拼系统提示词 —— 那里仍然读 `req` 的各字段自己拼（提示词指纹、
   * token 统计都靠那份）。这个字段只跟你走服务端时的"工具循环"有关（见 `makeServerRound`）。
   */
  assembled?: ApiMessage[];
  /**
   * 这一轮**强制**走哪条通道（诊断用）。
   *
   * 为什么留这个口子：探测结论可能是错的（换了一把上游、或者中转偷偷改了行为），
   * 用户需要一个"我就是要试原生 / 我就是要回保底"的开关，
   * 而自动降级只能单向（从原生掉到文本、回不去）。
   * 验收脚本也靠它来真跑"上游不认 tools → 自动降级"这条路。生产代码不传它。
   */
  toolProtocol?: "native" | "text";
  unifiedManual?: boolean;
  turnActionHints?: string;
  toolClassIndex?: string;
  fixedToolHints?: string;
  aiStickers?: boolean;
  discoverExternal?: boolean;
  /**
   * 这一轮的原生 `tools` 是**按需挑的**（P3 按需注册）：只发跟当前对话相关的动作。
   *
   * 服务端据此在系统提示词里加一条兜底规则 —— 筛掉的动作**不等于不存在**，
   * 模型不能因为"工具列表里没有"就回答"我做不到"（那会让用户以为功能坏了）。
   */
  selectiveTools?: boolean;
  /**
   * ⭐ 工具循环里**每一轮**都从这条口子发出去（而不是重拼 `messages`）：
   * 那一轮要带的东西（上一轮 assistant 的 tool_calls + tool 结果）只有客户端有。
   *
   * 服务端收到它就用它当上游的 messages（自己仍然按 `req` 拼系统提示词做指纹/token 统计）。
   * 这样"电脑上（走服务端）"和"手机上（直连）"是**同一条逻辑**，不会走散。
   */
  assembledMessages?: ApiMessage[];

  chatGptPlanModel?: string;
  historyBudget?: number;
  recentSummary?: string;
  chatFiles?: boolean;
  customBaseUrl?: string;
  upstreamProtocol?: UpstreamProtocol;
  upstreamClaudeCache?: boolean;
  customApiKey?: string;
  /** 自定义上游的真实模型名（留空则用服务端配的） */
  upstreamModel?: string;
  userGender?: "" | "女" | "男";
  name: string;
  /** AI 的名字（用户在设置里自填），用于服务端拼系统提示词 */
  aiName?: string;
  /** 他的人设/自述 */
  /** 用户此刻在干什么 —— 感知层 */
  context?: ChatContext;
  /** 世界书 · 常驻条目（进系统提示词） */
  worldAlways?: string[];
  /** 世界书 · 这轮命中关键词的条目（挂最后一条用户消息尾部） */
  worldHit?: string[];
  /** 他刚才动手的**结果**（回执）—— 让他下一轮知道自己到底做没做 */
  recentActions?: string[];
  /** 用户给它的授权（实时）—— 用来生成说明书里"你现在的权限"那一节 */
  permissions?: Record<string, PermissionMode>;
  /**
   * 最大输出长度（token）。0 / 留空 = 跟随所选档位的默认值。
   *
   * 用户实测：思考链一长就被掐断、只剩空回复。有些网关把**思考也算进 max_tokens**，
   * 所以调大它能缓解；但调太大某些模型会直接报错 —— 所以做成可调，默认跟随档位。
   */
  maxTokens?: number;
};

/** 解析不稳的 JSON；解析不了就当空对象，别把整条链炸掉 */
function parseJsonSafe(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return {};
  }
}

/** 一次流式请求的结果（两种"结束后才知道的状态"） */
type StreamOutcome = {
  /** 看门狗掐断了连接（已经收到的内容仍然有效） */
  stalled: boolean;
  /**
   * ⭐ 上游**明确拒绝**了 `tools` 参数 —— 该摘掉 tools、按文本协议重来。
   *
   * 为什么必须从这儿带出来：这是"自动降级"唯一的触发点。少了它，
   * 用户会看到一句英文报错（"tools is not supported"）然后什么都没发生 ——
   * 这正是**手机上（直连）**那条路最容易漏的地方（走服务端时由服务端标这个信号）。
   */
  toolsRejected: boolean;
};

function guardedRound(send: ToolRoundSend): ToolRoundSend {
  return async (args) => {
    const content = new StreamTextAccumulator();
    let thinking = "";
    let usage: ToolRoundResult["usage"];
    let finishReason: string | undefined;
    try {
      return await withModelIdleTimeout(args.signal, (delta: ChatDelta) => {
        if (delta.content) content.append(delta.content);
        if (delta.thinking) thinking += delta.thinking;
        if (delta.usage) usage = mergeReportedUsage(usage, delta.usage);
        if (delta.finishReason) finishReason = delta.finishReason;
        args.onDelta(delta);
      }, (signal, onDelta) => send({ ...args, signal, onDelta }));
    } catch (error) {
      if (args.signal?.aborted || !(error instanceof ModelIdleTimeoutError)) throw error;
      return { content: content.text, thinking, toolCalls: [], usage, finishReason, error: error.message, stalled: true };
    }
  };
}

/**
 * 直连模式：手机直接跟模型说话，中间不经过任何服务器。
 *
 * 为什么要它：封装成 APK 之后没有 `/api/chat` 这个服务端了。
 * 而这正是**解决"要挂梯子"的关键** —— 国内接口（DeepSeek 等）允许浏览器直连
 * （CORS 已实测放开），所以手机 ↔ 模型 是直路：又快又不用 proxy。
 *
 * 与走服务端**共用同一份提示词**（lib/prompt），所以他人设、感知层一模一样。
 *
 * P2 起它多了一个身份：**工具循环的直接通道**（`makeDirectRound` 就是拿它当一轮用）。
 *
 * `fetchImpl` 是给验收脚本注入假 fetch 用的（默认就是真 fetch）。
 */
async function streamDirect(
  req: ChatRequest,
  onDelta: (d: ChatDelta) => void,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<StreamOutcome> {
  signal?.throwIfAborted();
  if (req.chatGptPlanModel !== undefined) {
    const messages = req.assembled ?? assembleMessages(req, req.messages) as ApiMessage[];
    await streamChatGptPlan(req.chatGptPlanModel, messages, onDelta, signal);
    return { stalled: false, toolsRejected: false };
  }
  const rawBase = (req.customBaseUrl ?? "").trim().replace(/\/+$/, "");
  /**
   * 用户填自定义上游有两种习惯：填到根（`https://api.lmuai.ai`）或填到 `/v1`。
   * 真正的 OpenAI 兼容接口在 `/v1` 下面，填到根的话 `/chat/completions`
   * 会打到网站首页（404/HTML）。这里统一补到 `/v1` —— 只补「根路径」那种，
   * 带路径的（`.../api/paas/v4`、`.../v1`）原样不动。
   */
  const base = (() => {
    try {
      const u = new URL(rawBase);
      return u.pathname === "" || u.pathname === "/" ? `${rawBase}/v1` : rawBase;
    } catch {
      return rawBase;
    }
  })();
  const key = (req.customApiKey ?? "").trim();
  const model = (req.upstreamModel ?? "").trim();

  if (!base || !key) {
    onDelta({
      error: "还没接模型：去「我的 → 自定义上游」填地址和密钥。",
      done: true,
    });
    return { stalled: false, toolsRejected: false };
  }
  if (!model) {
    onDelta({
      error: "还差模型名：去「我的 → 自定义上游」填（可点「拉取可用模型」问对方要列表）。",
      done: true,
    });
    return { stalled: false, toolsRejected: false };
  }

  const messages = req.assembled ?? assembleMessages(req, req.messages);
  const maxTokens = req.maxTokens && req.maxTokens > 0 ? req.maxTokens : DEFAULT_CHAT_OUTPUT_TOKENS;
  if (req.upstreamProtocol === "anthropic") {
    return streamAnthropic(base, key, model, maxTokens, messages as ApiMessage[], req, onDelta, signal, fetchImpl);
  }
  const payload = {
    model,
    ...wirePromptCache(messages, req.actionTools, base, model, req.promptCache, req.upstreamClaudeCache,
      (cacheTrace) => onDelta({ meta: { cacheTrace } })),
    stream: true,
    stream_options: { include_usage: true },
    ...completionTokenLimit(base, maxTokens),
    // 只有真的要走原生工具调用时才带 tools —— 留空就是老协议（正文里的动作块）
    ...(req.actionTools && req.actionTools.length > 0 ? { tools: req.actionTools } : {}),
  };

  let res: Response;
  try {
    res = await fetchImpl(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(payload),
      signal,
    });
    if ([400, 422].includes(res.status) && usageOptionsUnsupported(res.status, await res.clone().text())) {
      const { stream_options: _usageOptions, ...compatiblePayload } = payload;
      res = await fetchImpl(`${base}/chat/completions`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify(compatiblePayload), signal,
      });
    }
  } catch (err) {
    /**
     * 「失败才降级」：有些中转/自建网关**没开 CORS**（实测 lmuai 的预检 OPTIONS
     * 直接 403），WebView 里的 fetch 一定会抛 `Failed to fetch`，跟密钥对不对无关。
     * 这时在 App 里改用原生 HTTP 再要一次 —— 拿不到流式增量，只能整段回来。
     *
     * 能逐字的上游（DeepSeek 官方等）根本走不到这里；网页版没有 CapacitorHttp，
     * 也不会走。所以这个分支只在「App + 浏览器层被拦」时生效。
     */
    signal?.throwIfAborted();
    if (isNativeApp() && looksLikeNetworkBlock(err)) {
      const nat = await nativeHttp({
        url: `${base}/chat/completions`,
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        data: { ...payload, stream: false, stream_options: undefined },
      });
      signal?.throwIfAborted();
      if (nat) {
        const raw = typeof nat.data === "string" ? nat.data : JSON.stringify(nat.data ?? {});
        if (nat.status < 200 || nat.status >= 300) {
          onDelta({ error: upstreamError(nat.status, raw), done: true });
          return { stalled: false, toolsRejected: looksLikeToolsUnsupported(nat.status, raw) };
        }
        onDelta({ meta: { model } });
        const j = (typeof nat.data === "object" ? nat.data : parseJsonSafe(raw)) as {
          choices?: {
            finish_reason?: string;
            message?: {
              content?: string | null;
              reasoning_content?: string | null;
              tool_calls?: WireToolCall[];
            };
          }[];
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
            prompt_cache_hit_tokens?: number;
            prompt_tokens_details?: { cached_tokens?: number };
          } | null;
        } | null;
        const msg = j?.choices?.[0]?.message;
        if (j?.choices?.[0]?.finish_reason) onDelta({ finishReason: j.choices[0].finish_reason });
        if (msg?.reasoning_content) onDelta({ thinking: msg.reasoning_content });
        if (msg?.content) onDelta({ content: msg.content });
        if (msg?.tool_calls?.length) onDelta({ toolCalls: msg.tool_calls });
        if (j?.usage) {
          onDelta({
            usage: normalizeUsage(j.usage, base),
          });
        }
        if (!msg?.content && !msg?.tool_calls?.length && !msg?.reasoning_content) {
          onDelta({ error: "上游没返回内容（这条上游可能不支持非流式请求）", done: true });
          return { stalled: false, toolsRejected: false };
        }
        onDelta({ done: true });
        return { stalled: false, toolsRejected: false };
      }
    }
    onDelta({
      error: `连不上上游：${(err as Error).message || "网络错误"}（检查地址、密钥、以及手机能不能上网）`,
      done: true,
    });
    return { stalled: false, toolsRejected: false };
  }

  if (!res.ok) {
    let text = "";
    try {
      text = await res.text();
    } catch {
      /* ignore */
    }
    onDelta({ error: upstreamError(res.status, text, res.headers.get("x-request-id")), done: true });
    /**
     * 只认"明确拒绝 tools"这一种 —— 401（密钥）、429（限流）、5xx（对方挂了）
     * 摘掉 tools 也一样不通，降级只会掩盖真正的问题。
     */
    const rejected = looksLikeToolsUnsupported(res.status, text);
    return { stalled: false, toolsRejected: rejected };
  }
  if (!res.body) {
    onDelta({ error: "上游没返回内容", done: true });
    return { stalled: false, toolsRejected: false };
  }

  onDelta({ meta: { model } });
  return readSseStream(res.body, onDelta, signal, base);
}

async function streamAnthropic(
  base: string, key: string, model: string, maxTokens: number, messages: ApiMessage[], req: ChatRequest,
  onDelta: (d: ChatDelta) => void, signal: AbortSignal | undefined, fetchImpl: typeof fetch,
): Promise<StreamOutcome> {
  const ok = { stalled: false, toolsRejected: false };
  let url: string;
  try { url = anthropicEndpoint(base, "messages"); }
  catch { onDelta({ error: "Anthropic 上游地址格式无效", done: true }); return ok; }
  const headers = anthropicHeaders(key);
  const payload = anthropicPayload(model, maxTokens, messages, req.actionTools, req.upstreamClaudeCache === false ? undefined : req.promptCache, true,
    (cacheTrace) => onDelta({ meta: { cacheTrace } }));
  let status: number;
  let raw: string;
  let res: Response | undefined;
  try {
    res = await fetchImpl(url, { method: "POST", headers, body: JSON.stringify(payload), redirect: "error", signal });
  } catch (err) {
    signal?.throwIfAborted();
    if (!isNativeApp() || !looksLikeNetworkBlock(err)) {
      onDelta({ error: "连不上 Anthropic 上游，请检查网络和站点地址。", done: true });
      return ok;
    }
  }
  const requestId = res?.headers.get("request-id") ?? res?.headers.get("x-request-id") ?? null;
  if (res) {
    status = res.status;
    if (res.ok && res.body && /text\/event-stream/i.test(res.headers.get("content-type") ?? "")) {
      onDelta({ meta: { model } });
      await consumeAnthropicSse(res.body, onDelta, signal);
      return ok;
    }
    raw = await res.text();
  } else {
    const nat = await nativeHttp({ url, method: "POST", headers, data: { ...payload, stream: false }, disableRedirects: true });
    signal?.throwIfAborted();
    if (!nat) {
      onDelta({ error: "连不上 Anthropic 上游，请检查网络和站点地址。", done: true });
      return ok;
    }
    status = nat.status;
    raw = typeof nat.data === "string" ? nat.data : JSON.stringify(nat.data ?? {});
  }
  if (status < 200 || status >= 300) {
    onDelta({ error: upstreamError(status, raw, requestId), done: true });
    return { ...ok, toolsRejected: looksLikeToolsUnsupported(status, raw) };
  }
  onDelta({ meta: { model } });
  consumeAnthropicWhole((parseJsonSafe(raw) ?? {}) as Parameters<typeof consumeAnthropicWhole>[0], onDelta);
  return ok;
}

/**
 * 读一束 SSE 直到结束。
 *
 * 从 `streamDirect` 里抽出来的原因：P2 之后有两处要读流（老的 UI 流、工具循环的每一轮）。
 * 看门狗、缓冲切行、`[DONE]`、错误帧 —— 只能有一份实现。
 *
 * `contentType` 传进来是为了一个实测过的坑：**有的中转无视 `stream:true`，
 * 直接回一整份非流式 JSON**。那时 body 里没有 `data:` 行，得按非流式解析，
 * 否则会得到"上游没返回内容"这种看不懂的失败。
 */
async function readSseStream(
  body: ReadableStream<Uint8Array>,
  onDelta: (d: ChatDelta) => void,
  signal?: AbortSignal,
  base?: string,
): Promise<StreamOutcome> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let finished = false;
  let sawAnyData = false;

  const textStream = new StreamTextAccumulator();
  const thinkingStream = new StreamTextAccumulator();
  const handle = (payload: string) => {
    if (!payload || payload === "[DONE]") {
      if (!finished) {
        finished = true;
        onDelta({ done: true });
      }
      return;
    }
    try {
      const j = JSON.parse(payload) as {
        choices?: {
          /** 结束原因（`stop` / `length` / `tool_calls` …） */
          finish_reason?: string | null;
          message?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; tool_calls?: WireToolCall[] };
          delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
            tool_calls?: WireToolCall[];
            function_call?: { name?: string; arguments?: string };
          };
        }[];
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
          /** DeepSeek 用这个字段报"命中缓存的 token 数" */
          prompt_cache_hit_tokens?: number;
          prompt_tokens_details?: { cached_tokens?: number };
        } | null;
        error?: { message?: string } | string;
      };
      if (j.error) {
        const m = upstreamError(undefined, JSON.stringify(j));
        onDelta({ error: m, done: true });
        finished = true;
        return;
      }
      const choice = j.choices?.[0];
      if (choice?.finish_reason) onDelta({ finishReason: choice.finish_reason });
      const d = choice?.delta ?? choice?.message;
      // 思考链：DeepSeek 用 reasoning_content，个别实现用 reasoning
      const think = d?.reasoning_content ?? d?.reasoning;
      if (think) { const added = thinkingStream.append(think, !choice?.delta); if (added) onDelta({ thinking: added }); }
      if (d?.content) { const added = textStream.append(d.content, !choice?.delta); if (added) onDelta({ content: added }); }
      // 原生工具调用：**原样透传**分片，拼装只有一处实现（lib/tool-calls）
      if (d?.tool_calls?.length) sawAnyData = true;
      if (d?.tool_calls?.length) onDelta({ toolCalls: d.tool_calls });
      if (j.usage) {
        onDelta({
          usage: normalizeUsage(j.usage, base),
        });
      }
    } catch {
      /* 半截帧先跳过，下一轮补全 */
    }
  };

  const stalled = false;
  try {
    while (!finished) {
      const { done, value } = await readModelChunk(reader, signal);
      if (done) break;
      onDelta({}); // 包括心跳在内的真实网络数据都刷新无数据等待时间。
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        sawAnyData = true;
        handle(trimmed.slice(5).trim());
      }
    }
    if (buf.trim().startsWith("data:")) handle(buf.trim().slice(5).trim());
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }

  /**
   * 一整束里连一个 `data:` 行都没有 → 对方把流式请求当成非流式答了。
   * 这是**不能猜**的地方（猜错就是"半个字都不回"），所以明说。
   */
  if (!sawAnyData && !stalled && !signal?.aborted) {
    onDelta({
      error:
        "上游没有按流式回内容（一帧 data: 都没有）—— 有些中转会无视 stream:true。" +
        "已经把这一轮当成失败，可以点「重新生成」再试。",
      done: true,
    });
  }
  if (!finished) onDelta({ done: true });
  // 走到这儿说明上游**收下了** tools（HTTP 2xx）—— 不是"不支持"那种情况
  return { stalled, toolsRejected: false };
}

export async function streamChat(req: ChatRequest, onDelta: (delta: ChatDelta) => void, signal?: AbortSignal): Promise<void> {
  try {
    await withModelIdleTimeout(signal, onDelta, (activeSignal, receive) => streamChatUnwatched(req, receive, activeSignal));
  } catch (error) {
    if (signal?.aborted || !(error instanceof ModelIdleTimeoutError)) throw error;
    onDelta({ error: error.message, done: true });
  }
}

/* ─────────────────── 工具循环用的一轮（同一条直连路径） ─────────────────── */

/**
 * 把"一轮带 tools 的流式请求"包成工具循环要的形状（`ToolRoundSend`）。
 *
 * ⚠️ 必须和 UI 那条路**共用 `streamDirect`** —— 否则"手机上（直连）"和
 * "电脑上（走服务端）"就会是两套行为，那是这个仓库最忌讳的走散。
 *
 * @param fetchImpl 测试注入用的假 fetch（默认真 fetch）
 */
export function makeDirectRound(req: ChatRequest, fetchImpl?: typeof fetch): ToolRoundSend {
  return guardedRound(async ({ messages, tools, maxTokens, onDelta, signal }): Promise<ToolRoundResult> => {
    const acc = createDeltaAccumulator();
    let content = "";
    let thinking = "";
    let usage: ToolRoundResult["usage"];
    let error: string | undefined;
    let finishReason: string | undefined;

    const outcome = await streamDirect(
      { ...req, maxTokens: maxTokens ?? req.maxTokens, assembled: messages, assembledMessages: messages, actionTools: tools ?? undefined },
      (d: ChatDelta) => {
        if (d.error) error = d.error;
        if (d.finishReason) finishReason = d.finishReason;
        if (d.usage) usage = mergeReportedUsage(usage, d.usage);
        if (d.thinking) thinking += d.thinking;
        if (d.content) content += d.content;
        if (d.toolCalls) acc.push({ tool_calls: d.toolCalls });
        onDelta(d);
      },
      signal,
      fetchImpl,
    );

    return {
      content,
      finishReason,
      thinking,
      toolCalls: acc.calls(),
      usage,
      error,
      stalled: outcome.stalled,
      toolsRejected: outcome.toolsRejected,
    };
  });
}

/** 构建时就定下来：给 APK 打包时设 VITE_DIRECT_UPSTREAM=1 */
const DIRECT_BUILD = (import.meta.env?.VITE_DIRECT_UPSTREAM as string | undefined) === "1";

/**
 * POST `/api/chat`。
 *
 * 返回 `null` = **这一跳不能用**，有两种情况，调用方都该改走直连：
 *   ① 拿到了 SPA 的 HTML（这个壳里根本没有服务端 —— 比如忘了设构建标志就打了包）
 *   ② 非 2xx（服务端已经把错因写进 onDelta 了）
 * 否则返回那个 `text/event-stream` 响应。
 *
 * `out.fail` 顺带带出"这一跳为什么失败"：降级判断要用（见 `makeServerRound`）。
 */
async function postServerChat(
  req: ChatRequest,
  onDelta: (d: ChatDelta) => void,
  signal?: AbortSignal,
  out?: { fail?: { status: number; message: string; toolsUnsupported?: boolean } },
): Promise<Response | null> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
    signal,
  });

  /**
   * 兜底：万一在没有服务端的壳里跑（比如忘了设构建标志就打了包），
   * `/api/chat` 会返回 SPA 的 HTML 而不是事件流。认出来就改走直连 ——
   * 否则用户会看到"发出去了、一个字都不回"这种最难查的失败。
   */
  const ctype = res.headers.get("content-type") ?? "";
  if (res.ok && !ctype.includes("text/event-stream")) return null;

  if (!res.ok) {
    const raw = await res.text();
    const msg = upstreamError(res.status, raw, res.headers.get("x-request-id"));
    let toolsUnsupported: boolean | undefined;
    try {
      toolsUnsupported = (JSON.parse(raw) as { toolsUnsupported?: boolean }).toolsUnsupported;
    } catch { /* Plain text errors still retain status and body. */ }
    /**
     * ⚠️ 这里有个容易踩的坑：本地 dev server 把上游的 400 变成了 **502**，
     * 所以"上游不要 tools"这个信号**只能靠服务端显式告诉我们**（`toolsUnsupported`），
     * 不能靠状态码猜 —— 猜的话 502 会被当成"服务端挂了"，于是永远不降级。
     */
    if (out) out.fail = { status: res.status, message: msg, toolsUnsupported };
    onDelta({ error: msg, done: true });
    return null;
  }
  return res;
}

/** 读服务端那一跳的事件流（每帧就是一个 ChatDelta；服务端已经把上游的 tool_calls 透传过来了） */
async function readServerStream(
  body: ReadableStream<Uint8Array>,
  onDelta: (d: ChatDelta) => void,
  signal?: AbortSignal,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const content = new StreamTextAccumulator();
  let buf = "";
  let ended = false;
  const handle = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (payload === "[DONE]") { ended = true; return; }
    if (!payload) return;
    let delta: ChatDelta;
    try { delta = JSON.parse(payload) as ChatDelta; } catch { return; }
    if (delta.content) delta = { ...delta, content: content.append(delta.content) || undefined };
    if (delta.done) ended = true;
    onDelta(delta);
  };
  try {
    while (!ended) {
      const { done, value } = await readModelChunk(reader, signal);
      if (done) break;
      onDelta({});
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n"); buf = lines.pop() ?? "";
      for (const line of lines) handle(line);
    }
    if (buf.trim()) handle(buf);
    onDelta({ done: true });
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function streamChatUnwatched(
  req: ChatRequest,
  onDelta: (d: ChatDelta) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (DIRECT_BUILD || req.chatGptPlanModel !== undefined || req.upstreamProtocol === "anthropic" || req.upstreamClaudeCache === true) {
    await streamDirect(req, onDelta, signal);
    return;
  }

  const outcome: { fail?: { status: number; message: string } } = {};
  const res = await postServerChat(req, onDelta, signal, outcome);
  if (outcome.fail) return;
  if (!res) {
    // 服务端那一跳不可用 → 直连（错误信息已经在上面报过了，这里只补数据）
    await streamDirect(req, onDelta, signal);
    return;
  }
  if (!res.body) {
    onDelta({ error: "无法读取回复流", done: true });
    return;
  }
  await readServerStream(res.body, onDelta, signal);
}

/* ─────────────────── 工具循环用的一轮（走服务端那一跳） ─────────────────── */

/**
 * 把"一轮带 tools 的流式请求"包成工具循环要的形状（`ToolRoundSend`），**走服务端**。
 *
 * 跟 `makeDirectRound` 只差"中间那一跳"：解析、分片拼装、降级判断全都共用
 * （`createDeltaAccumulator` / `looksLikeToolsUnsupported`），
 * 免得"电脑上"和"手机上"变成两套行为。
 */
export function makeServerRound(req: ChatRequest): ToolRoundSend {
  return guardedRound(async ({ messages, tools, maxTokens, onDelta, signal }): Promise<ToolRoundResult> => {
    const acc = createDeltaAccumulator();
    let content = "";
    let thinking = "";
    let usage: ToolRoundResult["usage"];
    let error: string | undefined;
    let finishReason: string | undefined;

    const payload: ChatRequest = {
      ...req,
      maxTokens: maxTokens ?? req.maxTokens,
      assembled: messages,
      assembledMessages: messages,
      actionTools: tools ?? undefined,
    };
    const outcome: { fail?: { status: number; message: string; toolsUnsupported?: boolean } } = {};
    const receiveDelta = (d: ChatDelta) => {
      if (d.error) error = d.error;
        if (d.finishReason) finishReason = d.finishReason;
      if (d.usage) usage = mergeReportedUsage(usage, d.usage);
      if (d.thinking) thinking += d.thinking;
      if (d.content) content += d.content;
      if (d.toolCalls) acc.push({ tool_calls: d.toolCalls });
      onDelta(d);
    };
    const res = await postServerChat(
      payload,
      receiveDelta,
      signal,
      outcome,
    );
    const fail = outcome.fail ?? { status: 0, message: "" };

    if (!res) {
      /**
       * "这一跳不可用"有三种，降级只该发生在**第一种**：
       *   ① 上游明确不要 tools（服务端标了 `toolsUnsupported`，或它把 400 原样透传了）
       *   ② 这个壳里没有服务端 → 不是上游的问题
       *   ③ 服务端自己挂了 / 密钥不对 / 限流 → 摘掉 tools 也一样不通
       */
      const unsupported =
        fail.toolsUnsupported === true ||
        looksLikeToolsUnsupported(fail.status, `${fail.message} ${error ?? ""}`);
      return {
        content,
        thinking,
        toolCalls: acc.calls(),
        usage,
        error,
        toolsRejected: unsupported,
      };
    }
    if (!res.body) {
      return { content, thinking, toolCalls: acc.calls(), usage, error: "无法读取回复流" };
    }
    await readServerStream(res.body, receiveDelta, signal);
    return { content, thinking, toolCalls: acc.calls(), usage, error, finishReason };
  });
}

export type HistoryOpts = {
  /** 主聊天在系统开销确定后再计算历史空间。 */
  deferFit?: boolean;
  /**
   * 这一轮的**整轮预算**（系统提示词 + 工具 + 历史都算在里面）。
   *
   * ⚠️ 口径在 2026-10 改过：原来这里框的是"只有历史"，于是设置 6000 时
   * 系统提示词 2889 + 工具 4007 早就超了，用户从界面上看不出来
   * （实测长对话稳在 11550，超设置近一倍）。现在按整轮算。
   */
  budget?: number;
  /** 至少保留最近多少条 */
  keepRecent?: number;
  /** 超预算是否折叠更早的消息 */
  autoCompact?: boolean;
  /** 用到预算的百分之多少开始折叠 */
  compactAt?: number;
  /** 系统提示词 token（整轮口径要扣掉它） */
  systemTokens?: number;
  /** 这一轮 tools 定义 token（整轮口径要扣掉它） */
  toolTokens?: number;
  /** 已经压好的「更早的对话摘要」——挂在历史最前面一起发 */
  summary?: { text: string; upToIndex: number };
};

/**
 * 组装发给上游的历史。
 *
 * 加了预算控制：从最近往回收，装不下就停 —— 但最近 keepRecent 条
 * 无论多长都保留（否则一句长文就能把当前问题挤掉）。
 *
 * 2026-10 起：预算按**整轮**算（扣掉系统提示词和工具），并且会把
 * 「更早的对话摘要」放在最前面（那些原文已经不再发了）。
 */
export function historyForApi(messages: ChatMessage[], opts: HistoryOpts = {}): ApiMessage[] {
  const built: ApiMessage[] = messages.slice(Math.max(0, opts.summary?.upToIndex ?? 0))
    .filter((m) => m.content.trim() || m.role === "user" || m.storyWritings?.length)
    .map((m) => {
      const notes = m.storyWritings?.map((note) =>
        `【${note.kind === "diary" ? "日记" : "信件"} · ${note.author} · ${note.title}】\n${note.body}`).join("\n\n");
      const text = [m.content, notes].filter(Boolean).join("\n\n") + attachmentsToText(m.attachments);
      /**
       * ⚠️ **图片只能挂在用户消息上**（2026-11 真机，报错原文：
       * `Image in assistant message is not supported`）。
       *
       * 起因：他发了一张表情 → 那条**助手**消息带上了 `sticker` 附件 →
       * 下一轮把历史发回上游时就成了 `role:"assistant"` + `image_url`，
       * 而 DeepSeek 这类接口**只允许 user 消息带图** → 整轮直接失败，
       * 界面上还会说成"连接被掐断 / 地址密钥不对"，连点两次都一样。
       *
       * 所以：图片通道**只给 user**；assistant 的附件一律靠
       * `attachmentsToText()` 折成文字（表情会折成「【表情包】」，他照样知道自己发过）。
       */
      const images =
        m.role === "user"
          ? (m.attachments ?? []).filter(
              (a) => (a.kind === "image" || a.kind === "sticker") && a.dataUrl,
            )
          : [];
      // 没有图片就走纯文本（兼容所有上游）；
      // 有图片就发 content parts，模型支持视觉时自然就看得见。
      const reasoning = m.reasoningContent ?? m.thinking;
      const unstable = m.cacheIncomplete || m.requestError ? "unfinished"
        : m.attachments?.some((a) => a.kind === "file" || (a.kind === "image" && !a.dataUrl)) ? "attachment" : undefined;
      if (images.length === 0) {
        const item: ApiMessage = { role: m.role, content: text, ...(m.role === "assistant" && reasoning ? { reasoning_content: reasoning } : {}) };
        return unstable ? markHistoryVolatile(item, unstable) : item;
      }
      const item: ApiMessage = {
        role: m.role,
        content: [
          { type: "text" as const, text },
          ...images.map((a) => ({
            type: "image_url" as const,
            image_url: { url: a.dataUrl as string },
          })),
        ],
      };
      return unstable ? markHistoryVolatile(item, unstable) : item;
    });

  return opts.deferFit ? built : fitApiHistory(built, opts);
}

export function fitApiHistory(history: ApiMessage[], opts: HistoryOpts = {}): ApiMessage[] {
  const keep = Math.max(2, opts.keepRecent ?? 16);
  const autoCompact = opts.autoCompact ?? true;
  const budget = Math.max(500, opts.budget ?? 6000);
  const limit = budget * ((opts.compactAt ?? 80) / 100);

  if (!autoCompact) return history.slice(-keep);

  /**
   * 整轮口径：额度 = 预算 − 系统提示词 − 工具定义。
   * （原来只减 0，所以"预算 6000"其实框不住任何东西。）
   */
  const room = Math.max(0, budget - (opts.systemTokens ?? 0) - (opts.toolTokens ?? 0));
  const fitLimit = Math.min(limit, room);

  const kept: ApiMessage[] = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const item = history[i]!;
    const forced = history.length - i <= keep;
    const t = historyMessageTokens(item);
    if (!forced && used + t > fitLimit) break;
    used += t;
    kept.unshift(item);
  }
  if (kept.length === 0) return [];
  return kept;
}


