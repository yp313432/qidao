import { wirePromptCache, type PromptCacheHint } from "@/lib/prompt-cache";
import { StreamTextAccumulator } from "@/lib/reply-text";
import { normalizeUsage, usageOptionsUnsupported, type ReportedUsage } from "@/lib/request-accounting";
import { upstreamError } from "@/lib/chat-errors";
import { completionTokenLimit } from "@/lib/upstream-compat";
import { createFileRoute } from "@tanstack/react-router";
import type { ActionTool } from "@/lib/action-schema";
import { DEFAULT_CHAT_OUTPUT_TOKENS, type ModelId } from "@/lib/models";
import { assembleMessages, systemPrompt, type PromptTool } from "@/lib/prompt";
import { estimateTokens, shortHash } from "@/lib/tokens";
import type { PermissionMode, ReplyStyle } from "@/lib/types";

type Body = {
  model: ModelId;
  messages: { role: "user" | "assistant" | "system"; content: string | unknown[] }[];
  style: ReplyStyle;
  /** 分段回复的旋钮 —— 跟客户端 `assembleMessages` 共用一份 prompt 规则 */
  segment?: { maxParts: number; maxSentences: number };
  tools: PromptTool[];
  /**
   * **原生 `tools`（function calling）**：61 个内部动作的定义。
   *
   * 客户端已经判过"这把上游支不支持"（P1 的探测结果缓存在设置里），
   * 服务端**只负责原样转发**，不自己决定要不要带 —— 判断逻辑只有客户端一处
   * （`lib/tool-calls` / `lib/tool-wire`），否则两边会走散。
   */
  actionTools?: ActionTool[];
  /** 这一轮的原生 tools 是**按需挑的**（P3）→ 系统提示词要带一条"筛掉 != 不存在"的兜底规则 */
  selectiveTools?: boolean;
  emotionReporting?: boolean;
  unifiedManual?: boolean;
  turnActionHints?: string;
  toolClassIndex?: string;
  fixedToolHints?: string;
  aiStickers?: boolean;
  discoverExternal?: boolean;
  /**
   * **原生工具循环里已经拼好的 messages**（含系统提示词、assistant 的 tool_calls、
   * role:"tool" 的执行结果）。有它就直接用它当上游的 messages ——
   * 那些"上一轮调了什么、结果是什么"只有客户端知道。
   *
   * 不带它（普通一轮）就走下面 `assembleMessages(body, body.messages)` 那条老路。
   * 两条路用的是**同一份** `lib/prompt`，所以人设、感知层、权限那一节不会有两套。
   */
  promptCache?: PromptCacheHint;
  assembledMessages?: { role: string; content: unknown }[];

  customBaseUrl?: string;
  customApiKey?: string;
  /**
   * 自定义上游要用的**真实模型名**。
   *
   * 内置那三档（快答/均衡/深思）只是我们自己的推理力度分层；
   * 换成别家（DeepSeek / 智谱 / 通义…）时，模型名得听对方的 ——
   * 早先这里写死过一个厂商名，于是上游回来一句「不支持的模型名」，
   * 看起来像密钥不对，其实是名字不对。
   */
  upstreamModel?: string;
  upstreamClaudeCache?: boolean;
  name: string;
  aiName?: string;
  /** 他的人设/自述 */
  /**
   * 世界书条目（客户端本地存的，所以由客户端算好传上来）。
   * always = 常驻（进系统提示词）；hit = 这轮命中关键词（挂最后一条用户消息尾部）。
   */
  worldAlways?: string[];
  worldHit?: string[];
  recentSummary?: string;
  chatFiles?: boolean;
  /** 他刚才动手的结果（回执）—— 由客户端算好传上来 */
  recentActions?: string[];
  /** 用户给它的授权（客户端本地存的，所以由客户端传上来）—— 用于生成说明书里的权限一节 */
  permissions?: Record<string, PermissionMode>;
  /** 最大输出长度（0/空 = 跟随档位）—— 见 chat-client 里的说明 */
  maxTokens?: number;
  /** 客户端上报的用户状态（感知层） */
  context?: {
    userMessageTiming?: string;
    activity?: string;
    recent?: string[];
    granted?: string[];
    nowPlaying?: string;
    aware?: string[];
    documentText?: string;
    now?: string;
  };
};

function extractDelta(chunk: unknown, base: string): {
  thinking?: string;
  content?: string;
  finishReason?: string;
  snapshot?: boolean;
  /** 原生 tools：**原样透传**分片，拼装交给客户端（一处实现见 lib/tool-calls） */
  toolCalls?: unknown[];
  usage?: ReportedUsage;
} {
  const c = chunk as {
    choices?: {
      finish_reason?: string;
      message?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | { content?: string } | null; tool_calls?: unknown[] };
      delta?: {
        content?: string | null;
        reasoning_content?: string | null;
        reasoning?: string | { content?: string } | null;
        tool_calls?: unknown[];
      };
    }[];
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
      prompt_tokens_details?: { cached_tokens?: number };
      cached_tokens?: number;
      /** DeepSeek 用的是这个名字（命中缓存的 token 数）—— 不读它命中率永远是 0 */
      prompt_cache_hit_tokens?: number;
    } | null;
  };

  const out: {
    thinking?: string;
    content?: string;
    finishReason?: string;
    snapshot?: boolean;
    toolCalls?: unknown[];
    usage?: ReportedUsage;
  } = {};

  // 用量可能单独一帧发过来（此时没有 choices）
  const u = c.usage;
  if (u) {
    out.usage = normalizeUsage(u, base);
  }

  const choice = c.choices?.[0];
  if (choice?.finish_reason) out.finishReason = choice.finish_reason;
  const d = choice?.delta ?? choice?.message;
  if (!choice?.delta && choice?.message) out.snapshot = true;
  if (d) {
    const thinking =
      (typeof d.reasoning_content === "string" && d.reasoning_content) ||
      (typeof d.reasoning === "string" && d.reasoning) ||
      (d.reasoning && typeof d.reasoning === "object" && d.reasoning.content) ||
      undefined;
    if (thinking) out.thinking = thinking;
    if (typeof d.content === "string") out.content = d.content;
    if (Array.isArray(d.tool_calls) && d.tool_calls.length > 0) out.toolCalls = d.tool_calls;
  }
  return out;
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: Body;
        try {
          body = (await request.json()) as Body;
        } catch {
          return Response.json({ error: "无效请求" }, { status: 400 });
        }
        if (!Array.isArray(body.messages) || body.messages.length === 0) {
          return Response.json({ error: "请先输入内容" }, { status: 400 });
        }


        /**
         * 上游怎么定：**不绑定任何厂商**。
         *
         *   ① 用户在「我的 → 自定义上游」里填了地址+密钥 → 用他的（密钥只在他设备上）
         *   ② 否则用服务端环境变量配的那份（QIDAO_UPSTREAM_BASE / KEY / MODEL）
         *   ③ 都没有 → 明确告诉他要配什么，而不是偷偷调某个厂商的接口
         */
        const builtinBase = (process.env.QIDAO_UPSTREAM_BASE ?? "").trim();
        const builtinKey = (process.env.QIDAO_UPSTREAM_KEY ?? "").trim();
        const builtinModel = (process.env.QIDAO_UPSTREAM_MODEL ?? "").trim();

        const useCustom = Boolean(body.customBaseUrl && body.customApiKey);
        const apiKey = useCustom ? body.customApiKey : builtinKey;
        const base = (useCustom ? body.customBaseUrl : builtinBase)?.replace(/\/+$/, "");
        const upstreamModel = (useCustom ? body.upstreamModel?.trim() : "") || builtinModel;

        if (!apiKey || !base) {
          return Response.json(
            {
              error:
                "还没接模型：去「我的 → 自定义上游」填地址和密钥（推荐），或让服务端设 QIDAO_UPSTREAM_BASE / QIDAO_UPSTREAM_KEY。",
            },
            { status: 503 },
          );
        }
        if (!upstreamModel) {
          return Response.json(
            {
              error:
                "还差模型名：自定义上游要填「上游模型名」（可点「拉取可用模型」问对方要列表）。",
            },
            { status: 400 },
          );
        }

        // 拼提示词走 lib/prompt —— 和 App 内直连上游时**同一份实现**，
        // 否则封装成 APK 之后他的人设和感知层就丢了。
        const staticPrompt = systemPrompt(body);
        /**
         * 工具循环里由客户端拼好的那一份优先（它带着 assistant 的 tool_calls 和 tool 结果，
         * 服务端补不出来）；普通一轮仍然在这里拼 —— 两条路共用 lib/prompt，不会走散。
         */
        const messages =
          Array.isArray(body.assembledMessages) && body.assembledMessages.length > 0
            ? body.assembledMessages
            : assembleMessages(body, body.messages);

        const meta: NonNullable<import("@/lib/chat-client").ChatDelta["meta"]> = {
          promptHash: shortHash(staticPrompt),
          systemTokens: estimateTokens(staticPrompt),
          model: body.model,
        };

        // 自定义上游：模型名听对方的；没填就用服务端配的那个
        const payload: Record<string, unknown> = {
          model: upstreamModel,
          ...wirePromptCache(messages, body.actionTools, base, upstreamModel, body.promptCache, body.upstreamClaudeCache, (trace) => { meta.cacheTrace = trace; }),
          stream: true,
          stream_options: { include_usage: true },
          ...completionTokenLimit(base, body.maxTokens && body.maxTokens > 0 ? body.maxTokens : DEFAULT_CHAT_OUTPUT_TOKENS),
        };
        /**
         * 客户端判过"这把上游支不支持原生 tools"才把 actionTools 传上来 ——
         * 这里只负责原样转发（判断逻辑只有客户端一处，别在这里再判一遍）。
         */
        if (Array.isArray(body.actionTools) && body.actionTools.length > 0) {
          payload.tools = body.actionTools;
        }
        let upstream = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(payload),
          signal: request.signal,
        });

        if ([400, 422].includes(upstream.status) && usageOptionsUnsupported(upstream.status, await upstream.clone().text())) {
          const { stream_options: _usageOptions, ...compatiblePayload } = payload;
          upstream = await fetch(`${base}/chat/completions`, {
            method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify(compatiblePayload), signal: request.signal,
          });
        }

        if (!upstream.ok || !upstream.body) {
          const raw = await upstream.text();
          const detail = upstreamError(upstream.status, raw, upstream.headers.get("x-request-id"));
          const toolsUnsupported = !/reasoning_content/i.test(detail) &&
            [400, 404, 422].includes(upstream.status) && /tools?/i.test(detail) && /not supported|unsupported|unknown parameter/i.test(detail);
          return Response.json({ error: detail, toolsUnsupported }, { status: upstream.ok ? 502 : upstream.status });
        }

        const encoder = new TextEncoder();
        const decoder = new TextDecoder();
        const reader = upstream.body.getReader();

        const stream = new ReadableStream({
          async start(controller) {
            let buf = "";
            const content = new StreamTextAccumulator();
            const thinking = new StreamTextAccumulator();
            const send = (obj: unknown) => {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
            };
            // 先把元信息发出去，界面据此判断前缀有没有变
            send({ meta });
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buf += decoder.decode(value, { stream: true });
                const lines = buf.split("\n");
                buf = lines.pop() ?? "";
                for (const line of lines) {
                  const t = line.trim();
                  if (!t.startsWith("data:")) continue;
                  const raw = t.slice(5).trim();
                  if (!raw) continue;
                  if (raw === "[DONE]") {
                    send({ done: true });
                    continue;
                  }
                  try {
                    const parsed = JSON.parse(raw) as unknown;
                    if (parsed && typeof parsed === "object" && "error" in parsed) {
                      send({ error: upstreamError(undefined, raw), done: true });
                      continue;
                    }
                    const delta = extractDelta(parsed, base);
                    if (delta.content) delta.content = content.append(delta.content, delta.snapshot) || undefined;
                    if (delta.thinking) delta.thinking = thinking.append(delta.thinking, delta.snapshot) || undefined;
                    if (delta.thinking || delta.content || delta.usage || delta.toolCalls || delta.finishReason) send(delta);
                  } catch {
                    /* skip */
                  }
                }
              }
              send({ done: true });
            } catch (err) {
              send({ error: err instanceof Error ? err.message : "流中断" });
            } finally {
              controller.close();
            }
          },
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
          },
        });
      },
    },
  },
});

