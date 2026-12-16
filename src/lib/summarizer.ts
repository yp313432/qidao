import { dailyRolloverView, rolloverSummaryIndices } from "./chat-rollover.ts";
import { experienceHint, experienceInstructions, experienceOptions } from "./experience";
import { historyMessageTokens } from "./history-fit.ts";
import {
  historyForApi,
  makeDirectRound,
  makeServerRound,
  type ApiMessage,
  type ChatDelta,
  type ChatRequest,
} from "@/lib/chat-client";
import { useApp } from "@/lib/store";
import {
  buildSummaryPrompt,
  DEFAULT_CHAT_BUDGET,
  planSummary,
  SUMMARY_SOURCE_TOKENS,
  summarySystemPrompt,
  summarySpeaker,
  parseSummaryOutput,
  SUMMARY_MAX_CHARS,
  type ConversationSummary,
  type SummaryMsg,
} from "@/lib/summary";
import { estimateTokens, shortHash } from "@/lib/tokens";
import { measureRequest, mergeReportedUsage } from "@/lib/request-accounting";
import { uid } from "@/lib/utils";
import type { Conversation } from "@/lib/types";
import { chatModeSettings } from "@/lib/chat-mode-settings";
import { chatRequestUpstream } from "@/lib/chatgpt-plan";
import { continuationText, storyCast, storyMessageText, storyPlayer } from "@/lib/story";

/** 回顾请求独立于聊天说明书；记录用量，失败不影响聊天，不推进原文水位线。 */

/** 库里那条消息之前已经被摘要吸收的位置（"水位线"）。没有摘要时是 0。 */
function watermark(conv: Conversation): number {
  return conv.summary?.upToIndex ?? 0;
}

/** 把库里的消息切成：已有的（被水位线盖住的）/ 新的 */
function sliceMessages(conv: Conversation, endExclusive: number) {
  return conv.messages.slice(watermark(conv), endExclusive);
}

function storySummaryIdentity(state: ReturnType<typeof useApp.getState>, conversation?: Conversation) {
  const story = state.stories.find((item) => item.id === conversation?.storyId);
  if (!story) return;
  const cast = storyCast(story, state.storyRoles, conversation?.storyWindow);
  return {
    title: story.title,
    aiName: cast.map((role) => role.name.trim()).filter(Boolean).join("、") || "剧中主角",
    userName: storyPlayer(story, state.storyRoles).name.trim() || "玩家角色",
  };
}

/** 总结使用独立指令，只携带本次原文、此前回顾和当前心态语境。 */
export async function summarizeBatch(opts: {
  prompt: string;
  conversationId?: string;
  replyId?: string;
  signal?: AbortSignal;
}): Promise<string | null> {
  const st = useApp.getState();
  const settings = st.settings;
  const conversation = st.conversations.find((chat) => chat.id === opts.conversationId);
  const plot = storySummaryIdentity(st, conversation);
  if (conversation?.storyId && !plot) return null;
  const system = plot
    ? `${summarySystemPrompt(plot.aiName, plot.userName)}\n本次回顾的是虚构剧本《${plot.title}》。每个场景要点写清实际参与者的角色名，包括玩家和单个角色的私下对话、角色自己的经历及多人共同经历。同一场景的关键经过放在一起。保留人物知道的事、关系变化、未解线索和信件日记里的关键内容。`
    : summarySystemPrompt() + experienceInstructions;
  const messages: ApiMessage[] = [{ role: "system", content: system }, { role: "user", content: opts.prompt }];
  const req: ChatRequest = {
    model: "haiku", messages, assembled: messages, assembledMessages: messages,
    name: plot?.userName ?? settings.displayName, tools: [], actionTools: undefined,
    ...chatRequestUpstream(settings),
    maxTokens: 4096,
  };
  const replyId = opts.replyId || uid("summaryrun");
  const requestIndex = Math.max(0, ...st.requestLog.filter((entry) => entry.replyId === replyId).map((entry) => entry.requestIndex ?? 0)) + 1;
  let upstream = "内置上游";
  try { if (settings.customBaseUrl) upstream = new URL(settings.customBaseUrl).host; } catch { upstream = "自定义上游"; }
  const entry = {
    at: Date.now(), requestId: uid("summaryrequest"), replyId, requestIndex,
    conversationId: opts.conversationId, purpose: "summary" as const,
    model: req.upstreamModel || req.model, upstream, promptHash: shortHash(system),
    systemTokens: estimateTokens(system), tools: 0,
    inputEstimate: measureRequest(messages, null, { sections: [{ id: "summary", title: "回忆总结指令", text: system }] }),
  };
  st.logRequest(entry);
  let streamed = "";
  let usage: ChatDelta["usage"];
  const receive = (delta: ChatDelta) => {
    if (delta.content) streamed += delta.content;
    if (delta.usage) {
      usage = mergeReportedUsage(usage, delta.usage);
      useApp.getState().logRequest({ ...entry, prompt: usage?.prompt, completion: usage?.completion, cached: usage?.cached });
    }
  };
  try {
    const send = req.chatGptPlanModel !== undefined || (req.customBaseUrl?.trim() && req.customApiKey?.trim())
      ? makeDirectRound(req) : makeServerRound(req);
    const timeout = AbortSignal.timeout(90_000);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    const round = await send({ messages, tools: null, onDelta: receive, signal });
    usage = mergeReportedUsage(usage, round.usage);
    useApp.getState().logRequest({ ...entry, prompt: usage?.prompt, completion: usage?.completion, cached: usage?.cached });
    if (round.error || round.stalled || signal.aborted) return null;
    /* 截断的不算完整记忆（调用方不推进水位线）；清洗/拆块交给 parseSummaryOutput */
    if (round.finishReason === "length") return null;
    return round.content || streamed || null;
  } catch {
    // 失败不覆盖旧回顾，也不把未总结的原文标成已覆盖。
    return null;
  }
}

const pendingSummaries = new Map<string, Promise<string | null>>();

function saveSummaryBatch(...args: Parameters<typeof runAndStore>): Promise<string | null> {
  const conversationId = args[0];
  const existing = pendingSummaries.get(conversationId);
  if (existing) return existing;
  const running = runAndStore(...args).finally(() => pendingSummaries.delete(conversationId));
  pendingSummaries.set(conversationId, running);
  return running;
}

/** 把一批消息压成摘要并落库。 */
async function runAndStore(
  conversationId: string,
  batch: SummaryMsg[],
  previous: ConversationSummary | undefined,
  /** 库里的下标：摘要覆盖到这儿（不含） */
  upToIndex: number,
  /** 这一批里有多少条是"有内容的"（界面上显示"吸收了 N 条"） */
  coveredAdd: number,
  replyId?: string,
): Promise<string | null> {
  const sourceTokens = batch.reduce((n, m) => n + estimateTokens(m.content), 0);
  const state = useApp.getState();
  const active = state.conversations.find((conversation) => conversation.id === conversationId);
  const source = active ? dailyRolloverView(active, state.conversations) : undefined;
  const participants = storySummaryIdentity(state, active);
  const mood = active?.storyId ? undefined : state.emotionEvents[0];
  const recent = active?.messages.filter((message) => message.content.trim()).slice(-4)
    .map((message) => `${summarySpeaker(message.role, participants)}：${message.content.trim().slice(0, 240)}`).join("\n");
  const choices = experienceOptions(active);
  const output = await summarizeBatch({ conversationId, replyId, prompt: experienceHint(choices) + buildSummaryPrompt(batch, active?.rollover ? source?.summary : undefined, {
    now: new Date().toLocaleString("zh-CN", { hour12: false }),
    mood: mood ? `${mood.primaryEmotion}（${new Date(mood.at).toLocaleString("zh-CN", { hour12: false })}记录）` : undefined,
    recent, participants,
  }) });
  if (!output) return null;
  const parsed = parseSummaryOutput(output, true, batch, active?.storyId ? undefined : choices);
  if (!parsed) return null;
  const { text, blocks } = parsed;
  const title = parsed.title?.match(/\p{Script=Han}{2,9}/u)?.[0] ?? "随手记";
  const latest = useApp.getState();
  const conv = latest.conversations.find((c) => c.id === conversationId);
  if (!active || !source || !conv || conv.incognito || conv.summary !== previous) return null;
  const check = dailyRolloverView(conv, latest.conversations);
  const from = source.summary?.upToIndex ?? 0;
  if (upToIndex > check.messages.length ||
      source.messages.slice(from, upToIndex).some((message, i) => check.messages[from + i] !== message)) return null;
  const boundary = rolloverSummaryIndices(conv, source.carried, upToIndex);
  useApp.getState().patchSummary(conversationId, {
    fromIndex: previous?.upToIndex ?? 0,
    rolloverCovered: boundary.rolloverCovered,
    title,
    text,
    blocks,
    /* 仅记录总结次数，不再机械压缩旧内容比例。 */
    passes: (previous?.passes ?? 0) + 1,
    upToIndex: boundary.upToIndex,
    covered: coveredAdd,
    tokens: estimateTokens(text),
    sourceTokens,
  }, true);
  return text;
}

/** 每轮结束后用本地原文判定。日常和剧本使用同一触发规则，各自落库。 */
export async function maybeSummarize(opts: {
  conversationId: string;
  replyId?: string;
  systemTokens: number;
  toolTokens: number;
}): Promise<void> {
  const state = useApp.getState();
  if (pendingSummaries.has(opts.conversationId)) return;
  const conv = state.conversations.find((item) => item.id === opts.conversationId);
  if (!conv || conv.incognito) return;
  const settings = chatModeSettings(state.settings, Boolean(conv.storyId));
  if (settings.autoCompact === false) return;
  const budget = settings.contextBudget || DEFAULT_CHAT_BUDGET;
  const view = dailyRolloverView(conv, state.conversations);
  const plan = planSummary({
    messages: view.messages.map((message, index) => {
      if (index < (view.summary?.upToIndex ?? 0) || message.requestError) return { role: message.role, content: "" };
      const [wireMessage] = historyForApi([message], { deferFit: true });
      const content = wireMessage?.content;
      return {
        id: message.id,
        role: message.role,
        content: typeof content === "string" ? content : content?.map((part) => part.type === "text" ? part.text : "").join("") ?? storyMessageText(message),
        historyTokens: wireMessage ? historyMessageTokens(wireMessage) : undefined,
      };
    }),
    summary: view.summary,
    historyRoom: Math.max(1, budget - opts.systemTokens - opts.toolTokens),
    keepRecent: Math.max(2, settings.keepRecent ?? 16),
    earlyTokens: settings.summaryEarlyTokens,
  });

  if (plan.should) await saveSummaryBatch(conv.id, plan.batch, conv.summary, plan.upToIndex, plan.batch.length, opts.replyId);
}

/** 界面上「重新生成摘要」用：立刻重摘一次（不看触发线） */
export async function summarizeNow(conversationId: string, reportFailure = false): Promise<string | null> {
  const st = useApp.getState();
  const conv = st.conversations.find((c) => c.id === conversationId);
  if (!conv || conv.incognito) return null;
  const view = dailyRolloverView(conv, st.conversations);
  const lastMessage = view.messages.at(-1);
  const batchEnd = lastMessage?.role === "assistant" && !storyMessageText(lastMessage).trim()
    ? view.messages.length - 1
    : view.messages.length;
  const batchSrc = view.messages.slice(view.summary?.upToIndex ?? 0, batchEnd).filter((m) => !m.requestError && storyMessageText(m).trim());
  if (batchSrc.length === 0) return null;

  /**
   * 手动「重新总结」一次可能面对 400+ 条未摘消息（真机就出现过 434 条）。
   * 一次性全塞给上游有爆上下文的风险，所以这里按 token 从最早未总结的消息依次收取：
   * 超了就只总结连续的前一段，水位线停在真正压到的那一条，剩下的下次再压。
   */
  let src = batchSrc;
  const allTokens = batchSrc.reduce((n, m) => n + estimateTokens(storyMessageText(m)), 0);
  if (allTokens > SUMMARY_SOURCE_TOKENS) {
    const kept: typeof batchSrc = [];
    let used = 0;
    for (const item of batchSrc) {
      const tokens = estimateTokens(storyMessageText(item));
      if (kept.length && used + tokens > SUMMARY_SOURCE_TOKENS) break;
      kept.push(item); used += tokens;
    }
    if (!kept.length) return null;
    src = kept;
  }

  const batch: SummaryMsg[] = src.map((m) => ({ id: m.id, role: m.role, content: storyMessageText(m) }));
  /* 水位线：这一批最后一条在**库里的下标 +1**（batchSrc 已过滤空消息，不能直接拿长度当下标） */
  const last = src[src.length - 1];
  let upTo = batchEnd;
  if (last) {
    const idx = view.messages.lastIndexOf(last);
    if (idx >= 0) upTo = idx + 1;
  }
  const saved = await saveSummaryBatch(conversationId, batch, conv.summary, upTo, src.length);
  if (!saved && reportFailure) throw new Error("摘要未生成");
  return saved;
}

export async function prepareContinuation(conversationId: string, signal: AbortSignal): Promise<string> {
  const conversation = useApp.getState().conversations.find((chat) => chat.id === conversationId);
  let current = conversation?.continuation;
  if (!current || !conversation) return "";
  while ((current.uncovered.length || current.summary.length > 2 * SUMMARY_MAX_CHARS) && !signal.aborted) {
    let count = 0;
    let tokens = 0;
    for (const line of current.uncovered) {
      tokens += estimateTokens(line);
      if (count > 0 && tokens > 12000) break;
      count++;
    }
    const batch = current.uncovered.slice(0, count);
    const output = await summarizeBatch({
      conversationId, signal,
      prompt: `将已有摘要和上个窗口中还没总结过的消息整合为一份续接回顾。保留约定、语气、场景和未完成的事。\n\n已有摘要：\n${current.summary}\n\n未总结原文：\n${batch.join("\n")}`,
    });
    const parsed = output && parseSummaryOutput(output, true);
    if (!parsed || signal.aborted) break;
    const previous: NonNullable<Conversation["continuation"]> = current;
    current = { ...previous, summary: parsed.text, uncovered: previous.uncovered.slice(count) };
    const next = current;
    useApp.setState((state) => ({ conversations: state.conversations.map((chat) =>
      chat.id === conversationId && chat.continuation === previous ? { ...chat, continuation: next } : chat) }));
  }
  return continuationText(current);
}

export { historyForApi };

