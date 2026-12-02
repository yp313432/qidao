import { runAction } from "@/lib/actions";
import { announceAssistantMessage } from "@/lib/announce";
import { buildContext, canRead, modeOf } from "@/lib/awareness";
import { resolveAiName } from "@/lib/branding";
import { chatRequestUpstream, hasConfiguredChatUpstream } from "@/lib/chatgpt-plan";
import { historyForApi, streamChat } from "@/lib/chat-client";
import { beginForegroundWake, recheckForegroundWake, subscribeWakeForeground } from "@/lib/foreground-wake";
import { foregroundResponseOn } from "@/lib/foreground-response-settings";
import { pickWorldEntries } from "@/lib/prompt";
import { proactiveEvent } from "@/lib/proactive";
import { partsFor, stripInvisible } from "@/lib/segment";
import { useApp } from "@/lib/store";
import { stripActions, takeActions } from "@/lib/use-chat";
import { readSilent } from "@/lib/wake-prompt";
import { COOLDOWN_MS, dayKey, msSinceLastMessage } from "@/lib/wake-schedule";

const IDLE_MS = 2 * 60_000;
const ACTIVITY_SETTLE_MS = 15_000;
const ACTIVITY_MAX_AGE_MS = 5 * 60_000;
const CHECK_MS = 15_000;
const REACTION_EXPIRY_MS = 2 * 60_000;
const REACTION_RECHECK_MS = 1500;

type ReactionEvent =
  | { kind: "post" | "like" | "diary"; id: string }
  | { kind: "comment"; id: string; commentId: string };

type Reaction = { event: ReactionEvent; due: number; expires: number };
const reactionPolicy = {
  post: { delay: 8000, priority: 3 },
  diary: { delay: 8000, priority: 3 },
  comment: { delay: 10_000, priority: 2 },
  like: { delay: 12_000, priority: 1 },
};
const reactions = new Map<string, Reaction>();
let reactionTimer: number | undefined;
let reacting = false;

let lastUserActivity = 0;
let handledActivity = "";

function noteUserActivity(): void {
  lastUserActivity = Date.now();
}

export function isAwake(now = Date.now()): boolean {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return false;
  return lastUserActivity > 0 && now - lastUserActivity <= IDLE_MS;
}

function syncAwakeState(): void {
  const state = useApp.getState();
  const next = isAwake() ? "awake" : "asleep";
  if (state.awakeState !== next) state.setAwakeState(next);
}

function wakeEnabled(now: number): boolean {
  const { hydrated, settings } = useApp.getState();
  if (!hydrated || !foregroundResponseOn(settings) || (settings.busyUntil ?? 0) > now ||
      !hasConfiguredChatUpstream(settings)) return false;
  const hour = new Date(now).getHours();
  const start = settings.wakeQuietStart ?? 1;
  const end = settings.wakeQuietEnd ?? 8;
  return !(start < end ? hour >= start && hour < end : start > end && (hour >= start || hour < end));
}

export async function awakeBeat(now = Date.now()): Promise<void> {
  if (!isAwake(now) || reactions.size > 0 || !wakeEnabled(now)) return;
  const state = useApp.getState();
  const activity = state.recentActivity[0];
  if (!activity || activity.id === handledActivity || now - activity.at < ACTIVITY_SETTLE_MS ||
      now - activity.at > ACTIVITY_MAX_AGE_MS || activity.path === "/") return;

  const conversation = state.conversations.find((entry) => entry.id === state.activeId) ?? state.conversations[0];
  if (conversation?.incognito) return;
  const messages = conversation?.messages.filter((message) => message.content.trim()) ?? [];
  const settings = state.settings;
  const recentGap = msSinceLastMessage(messages, now);
  if (recentGap !== null && recentGap < COOLDOWN_MS) return;

  const proactive = state.conversations.flatMap((entry) => entry.messages).filter((message) => message.origin === "wake");
  const lastGap = msSinceLastMessage(proactive, now);
  if (lastGap !== null && lastGap < (settings.wakeMinGapMin ?? 40) * 60_000) return;
  const today = dayKey(new Date(now));
  if (proactive.filter((message) => dayKey(new Date(message.createdAt)) === today).length >= (settings.wakeDailyMax ?? 8)) return;

  const intent = activity.detail ? `${activity.label}（${activity.detail}）` : activity.label;
  const handled = await respond(intent, () =>
    reactions.size === 0 && useApp.getState().recentActivity[0]?.id === activity.id,
  );
  if (handled) handledActivity = activity.id;
}

async function respond(intent: string, stillRelevant: () => boolean, momentId?: string): Promise<boolean> {
  const state = useApp.getState();
  const conversation = state.conversations.find((entry) => entry.id === state.activeId) ?? state.conversations[0];
  if (conversation?.incognito || !wakeEnabled(Date.now()) || !stillRelevant()) return true;
  const settings = state.settings;
  const messages = conversation?.messages.filter((message) => message.content.trim()) ?? [];
  const request = beginForegroundWake(() => wakeEnabled(Date.now()) && stillRelevant());
  if (!request) return false;

  try {
    const context = buildContext();
    const guidance = proactiveEvent({
      timeText: context.now ?? new Date().toLocaleString(),
      intent,
      intentKeepFull: Boolean(momentId || intent.length > 120),
      actionHints: momentId && modeOf("moment_post") === "allow"
        ? [`要在原动态下回复，输出一个 moment.comment 动作（momentId 为 ${momentId}），正文留空。也可以只写一条聊天消息。`]
        : undefined,
      who: settings.displayName,
      own: messages.filter((message) => message.origin === "wake").slice(-3).map((message) => message.content),
    });
    const world = pickWorldEntries(state.worldBook, guidance);
    const history = historyForApi(messages, { budget: settings.contextBudget, keepRecent: settings.keepRecent });
    let text = "";
    let failed = false;
    await streamChat({
      ...chatRequestUpstream(settings),
      model: state.model,
      messages: [...history, { role: "user", content: guidance }],
      style: settings.replyStyle,
      segmentEnabled: settings.segmentReply !== false,
      emotionReporting: settings.emotionReporting,
      tools: [],
      name: settings.displayName,
      userGender: settings.userGender,
      aiName: resolveAiName(settings.aiName),
      persona: settings.persona || undefined,
      context,
      worldAlways: world.always,
      worldHit: world.hit,
      permissions: settings.permissions,
      maxTokens: 320,
    }, (delta) => {
      if (delta.error) failed = true;
      if (delta.content) text += delta.content;
    }, request.signal);

    if (failed || !request.canContinue()) return true;
    if (momentId && modeOf("moment_post") === "allow") {
      const comment = takeActions(text).find((action) =>
        action.kind === "moment.comment" && action.momentId === momentId && typeof action.text === "string" && action.text.trim(),
      );
      if (comment) {
        const count = useApp.getState().moments.find((moment) => moment.id === momentId)?.comments?.length ?? 0;
        await runAction(comment, { navigate: () => {} });
        const nextCount = useApp.getState().moments.find((moment) => moment.id === momentId)?.comments?.length ?? 0;
        if (nextCount > count || !request.canContinue()) return true;
      }
    }
    const body = readSilent(stripInvisible(stripActions(text))).text;
    if (!body || /^SKIP$/i.test(body)) return true;
    const parts = partsFor(body, {
      enabled: settings.segmentReply !== false,
      maxParts: settings.segmentMaxParts ?? 3,
      maxSentences: settings.segmentMaxSentences ?? 2,
    });
    const message = useApp.getState().beginScheduledReply(body);
    if (!message) return true;
    useApp.getState().finalizeAssistant(message.conversationId, message.messageId, {
      content: body,
      parts,
      thinking: "",
      thinkingDurationMs: 0,
      origin: "wake",
    });
    announceAssistantMessage({ conversationId: message.conversationId, body });
    return true;
  } catch {
    return true;
  } finally {
    request.finish();
  }
}

function reactionIntent(event: ReactionEvent): { intent: string; momentId?: string } | undefined {
  const state = useApp.getState();
  if (event.kind === "diary") {
    if (!canRead("read_diary")) return;
    const diary = state.diary.find((entry) => entry.id === event.id && entry.by === "me");
    if (!diary) return;
    return { intent: `对方刚保存了一篇日记。可以在聊天里回应这篇日记，也可以保持安静。日记正文：「${diary.body.trim().slice(0, 600)}」` };
  }

  const moment = state.moments.find((entry) => entry.id === event.id);
  if (!moment || moment.by !== (event.kind === "post" ? "me" : "ai")) return;
  const original = moment.text.trim().slice(0, 400);
  if (event.kind === "post") {
    return { intent: `对方刚发布了一条动态：「${original}」。可以在原动态下回应，也可以发一条聊天消息。`, momentId: moment.id };
  }
  if (event.kind === "comment") {
    const comment = moment.comments?.find((item) => item.id === event.commentId && item.by === "me");
    if (!comment) return;
    return { intent: `对方在你发布的「${original}」下评论：「${comment.text.trim().slice(0, 400)}」。`, momentId: moment.id };
  }
  if (!moment.likes?.some((like) => like.by === "me")) return;
  return { intent: `对方给你发布的「${original}」点了赞。有话想说就回应，否则可以保持安静。`, momentId: moment.id };
}

function scheduleReactions(recheck = false): void {
  window.clearTimeout(reactionTimer);
  if (!reactions.size || document.visibilityState !== "visible") return;
  const next = Math.min(...[...reactions.values()].map((reaction) => reaction.due));
  const delay = Math.max(next - Date.now(), recheck ? REACTION_RECHECK_MS : 0);
  reactionTimer = window.setTimeout(() => void drainReactions(), delay);
}

async function drainReactions(): Promise<void> {
  if (reacting || document.visibilityState !== "visible") return;
  const now = Date.now();
  for (const [id, reaction] of reactions) if (reaction.expires <= now) reactions.delete(id);
  const next = [...reactions.entries()]
    .filter(([, reaction]) => reaction.due <= now)
    .sort(([, a], [, b]) => reactionPolicy[b.event.kind].priority - reactionPolicy[a.event.kind].priority)[0];
  if (!next) {
    scheduleReactions();
    return;
  }
  const [id, reaction] = next;
  const source = reactionIntent(reaction.event);
  const activityId = useApp.getState().recentActivity[0]?.id;
  let handled = !source;
  reacting = true;
  try {
    if (source) {
      handled = await respond(source.intent, () =>
        reactions.get(id) === reaction && reactionIntent(reaction.event)?.intent === source.intent,
      source.momentId);
    }
  } finally {
    reacting = false;
    if (handled && reactions.get(id) === reaction) {
      reactions.delete(id);
      if (source && activityId) handledActivity = activityId;
    }
    scheduleReactions(!handled);
  }
}

export function queueForegroundReaction(event: ReactionEvent): void {
  if (typeof window === "undefined" || !foregroundResponseOn(useApp.getState().settings)) return;
  if (!reactionIntent(event)) return;
  const now = Date.now();
  const id = event.kind === "diary" ? `diary:${event.id}` : `moment:${event.id}`;
  const pending = reactions.get(id);
  if (pending && reactionPolicy[pending.event.kind].priority > reactionPolicy[event.kind].priority) return;
  reactions.set(id, { event, due: now + reactionPolicy[event.kind].delay, expires: now + REACTION_EXPIRY_MS });
  recheckForegroundWake();
  scheduleReactions();
}

export function startAwakeLoop(): () => void {
  noteUserActivity();
  const events = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
  for (const event of events) window.addEventListener(event, noteUserActivity, { capture: true, passive: true });
  const timer = window.setInterval(() => {
    syncAwakeState();
    void awakeBeat().catch(() => {});
  }, CHECK_MS);
  const stopReactions = subscribeWakeForeground(() => scheduleReactions());
  syncAwakeState();
  return () => {
    stopReactions();
    window.clearTimeout(reactionTimer);
    reactions.clear();
    window.clearInterval(timer);
    for (const event of events) window.removeEventListener(event, noteUserActivity, true);
  };
}
