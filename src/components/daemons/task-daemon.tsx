import { useEffect, useRef } from "react";
import { announceAssistantMessage } from "@/lib/announce";
import { buildContext } from "@/lib/awareness";
import { resolveAiName } from "@/lib/branding";
import { isChatPageActive } from "@/lib/chat-presence";
import { chatRequestUpstream, hasConfiguredChatUpstream } from "@/lib/chatgpt-plan";
import { beginForegroundWake, subscribeWakeForeground } from "@/lib/foreground-wake";
import { historyForApi, streamChat, type ApiMessage } from "@/lib/chat-client";
import { localNotify } from "@/lib/notify";
import { runAction } from "@/lib/actions";
import { actionFeedback, pickWorldEntries, promptToolsFor } from "@/lib/prompt";
import { partsFor, stripInvisible } from "@/lib/segment";
import { stripActions } from "@/lib/use-chat";
import {
  buildFreeWakePrompt, dayKey, freeActivityOn, isDiaryWake, isEchoWake, isFreeWake,
  isStaleOneOff, isSystemWake, COOLDOWN_MS, DAILY_PROACTIVE_CAP, msSinceLastMessage, proactiveCountToday,
} from "@/lib/wake-schedule";
import { buildProactiveInstruction, readSilent } from "@/lib/wake-prompt";
import { useApp } from "@/lib/store";
import { syncTaskNotifications } from "@/lib/task-notify";
import type { ScheduledTask } from "@/lib/types";

const QUIET_FROM = 23;
const QUIET_TO = 7;
const DAILY_CAP = 3;
const RETRY_MS = 5 * 60_000;

const FREE_ACTIONS = new Set([
  "garden.walk", "garden.fish.cast", "garden.fish.reel",
  "garden.flower.plant", "garden.flower.water", "garden.flower.pick",
  "moment.post", "letter.write", "emotion.report",
]);

const DRAFT_ACTION_WHITELIST = new Set([
  "diary.add",
  "moment.post",
  "moment.comment",
  "moment.like",
  "letter.write",
  "emotion.report",
]);

function splitActions(text: string, allowed: (kind: string) => boolean): { actions: Record<string, unknown>[]; rest: string } {
  const s = String(text ?? "");
  const tried: string[] = [];
  const arr = /\[[\s\S]*\]/.exec(s);
  if (arr) tried.push(arr[0]);
  let depth = 0;
  let start = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && start >= 0) {
        tried.push(s.slice(start, i + 1));
        start = -1;
      }
    }
  }

  const actions: Record<string, unknown>[] = [];
  const spans: { at: number; len: number }[] = [];
  const seen = new Set<string>();
  const seenActions = new Set<string>();
  for (const raw of tried) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    let hit = false;
    for (const item of items) {
      const o = item as { kind?: unknown };
      if (o && typeof o.kind === "string" && allowed(o.kind)) {
        const id = JSON.stringify(o);
        if (!seenActions.has(id)) {
          actions.push(o as Record<string, unknown>);
          seenActions.add(id);
        }
        hit = true;
      }
    }
    if (!hit) continue;
    /**
     * 从正文里删掉这段 JSON。`seen` 挡住同一段被反复匹配
     * （数组那段会把它里面的对象也匹配一遍 —— 那一段只删一次）。
     */
    if (seen.has(raw)) continue;
    seen.add(raw);
    const at = s.indexOf(raw);
    if (at >= 0) spans.push({ at, len: raw.length });
  }

  if (spans.length === 0) return { actions, rest: s };
  spans.sort((a, b) => a.at - b.at);
  let rest = "";
  let cursor = 0;
  for (const sp of spans) {
    if (sp.at < cursor) continue; // 被更大的那段包住了
    rest += s.slice(cursor, sp.at);
    cursor = sp.at + sp.len;
  }
  rest += s.slice(cursor);
  return { actions, rest };
}
function taskAllowed(task: ScheduledTask): boolean {
  const { settings } = useApp.getState();
  if (isFreeWake(task)) return freeActivityOn(settings);
  if (isDiaryWake(task)) return settings.diaryReminders;
  if (isEchoWake(task)) return false;
  return true;
}

export function TaskDaemon() {
  const hydrated = useApp((s) => s.hydrated);
  const retryAt = useRef(new Map<string, number>());

  useEffect(() => {
    if (!hydrated) return;
    let lastSignature = "";
    let syncing = Promise.resolve();
    let disposed = false;
    const sync = () => {
      const { tasks, settings } = useApp.getState();
      const reminders = settings.notifications
        ? tasks.filter((task) => task.notify && !task.cloudConversationId && !isSystemWake(task))
        : [];
      const signature = JSON.stringify(reminders.map(({ id, enabled, time, at }) => [id, enabled, time, at]));
      if (signature === lastSignature) return;
      lastSignature = signature;
      syncing = syncing.then(async () => {
        if (!disposed) await syncTaskNotifications(reminders);
      }).catch(() => {});
    };
    sync();
    const unsubscribe = useApp.subscribe(sync);
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated) return;

    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      const st = useApp.getState();
      const now = new Date();
      const nowMs = now.getTime();
      const today = dayKey(now);
      const hours = now.getHours();
      if (hours >= QUIET_FROM || hours < QUIET_TO) return;
      const minutes = hours * 60 + now.getMinutes();
      const ranToday = st.tasks.filter((task) => task.lastRunDay === today && !isSystemWake(task)).length;

      for (const task of st.tasks) {
        if (task.cloudConversationId) continue;
        if ((!task.lastRunDay && isStaleOneOff(task.at, nowMs)) ||
            isEchoWake(task) ||
            (isDiaryWake(task) && !task.lastRunDay && st.diary.some((entry) => entry.by === "ai" && dayKey(new Date(entry.createdAt)) === today))) {
          st.removeTask(task.id);
          retryAt.current.delete(task.id);
        }
      }
      if (!hasConfiguredChatUpstream(st.settings)) return;

      const conv = st.conversations.find((entry) => entry.id === st.activeId) ?? st.conversations[0];
      const messages = conv?.messages.filter((message) => message.content.trim()) ?? [];
      const sinceLast = msSinceLastMessage(messages, nowMs);
      const canSpeak = (sinceLast === null || sinceLast >= COOLDOWN_MS) &&
        proactiveCountToday(messages, now) < DAILY_PROACTIVE_CAP;

      const due = useApp.getState().tasks.find((task) => {
        if (task.cloudConversationId) return false;
        if (!task.enabled || task.lastRunDay === today || (retryAt.current.get(task.id) ?? 0) > nowMs) return false;
        if (isSystemWake(task)) {
          if (isChatPageActive() || conv?.incognito || !taskAllowed(task)) return false;
        } else if (ranToday >= DAILY_CAP) return false;
        if (!canSpeak && !isFreeWake(task) && !isDiaryWake(task)) return false;
        if (task.at) {
          if ((isFreeWake(task) || isDiaryWake(task)) && dayKey(new Date(task.at)) !== today) return false;
          return nowMs >= task.at;
        }
        if (!task.time) return false;
        const [hour, minute] = task.time.split(":").map(Number);
        return minutes >= (Number.isFinite(hour) ? hour! : 8) * 60 + (Number.isFinite(minute) ? minute! : 0);
      });
      if (!due) return;

      const automatic = isSystemWake(due);
      const actionOnly = isFreeWake(due) || isDiaryWake(due);
      const request = beginForegroundWake(() =>
        useApp.getState().tasks.some((task) => task === due) && taskAllowed(due),
      automatic);
      if (!request) return;

      try {
        const settings = st.settings;
        const intent = isFreeWake(due) ? buildFreeWakePrompt(settings.emotionReporting !== false) : due.prompt;
        const world = pickWorldEntries(st.worldBook, intent);
        const recentActions = actionFeedback(st.actionLog, st.pendingActions.length);
        const history = historyForApi(messages, { budget: settings.contextBudget, keepRecent: settings.keepRecent });
        const latestFirst = [...messages].reverse();
        const prompt: ApiMessage = {
          role: "user",
          content: buildProactiveInstruction({
            now,
            msSinceLast: sinceLast,
            lastUser: latestFirst.find((message) => message.role === "user")?.content,
            lastAssistant: latestFirst.find((message) => message.role === "assistant")?.content,
            actions: recentActions.join("；"),
            intent,
            intentKeepFull: automatic,
            displayName: settings.displayName,
          }),
        };

        let content = "";
        let thinking = "";
        let failed = false;
        const aiName = resolveAiName(settings.aiName);
        await streamChat({
          ...chatRequestUpstream(settings),
          model: st.model,
          messages: [...history, prompt],
          style: settings.replyStyle,
          segmentEnabled: settings.segmentReply !== false,
          emotionReporting: settings.emotionReporting,
          tools: promptToolsFor(st.enabledTools(), st.httpTools),
          name: settings.displayName,
          userGender: settings.userGender,
          aiName,
          persona: settings.persona || undefined,
          context: buildContext(),
          worldAlways: world.always,
          worldHit: world.hit,
          recentActions,
          permissions: settings.permissions,
        }, (delta) => {
          if (delta.error) failed = true;
          if (delta.content) content += delta.content;
          if (delta.thinking) thinking += delta.thinking;
        }, request.signal);
        if (!request.canContinue()) return;
        if (failed) {
          retryAt.current.set(due.id, nowMs + RETRY_MS);
          return;
        }

        const allowed = (kind: string) => {
          if (isFreeWake(due)) return FREE_ACTIONS.has(kind) && (kind !== "emotion.report" || settings.emotionReporting !== false);
          if (isDiaryWake(due)) return kind === "diary.add";
          return DRAFT_ACTION_WHITELIST.has(kind);
        };
        const { actions, rest } = splitActions(readSilent(content).text, allowed);
        if (isDiaryWake(due) && actions.length === 0) {
          retryAt.current.set(due.id, nowMs + RETRY_MS);
          return;
        }
        for (const action of actions) {
          if (!request.canContinue()) return;
          await runAction(action as never, { navigate: () => {} });
        }
        if (!request.canContinue()) return;

        const latest = useApp.getState();
        if (due.at && !automatic) latest.removeTask(due.id);
        else latest.markTaskRun(due.id);
        retryAt.current.delete(due.id);
        const body = actionOnly ? "" : stripInvisible(stripActions(rest)).trim();
        if (!body) return;
        const parts = partsFor(body, {
          enabled: settings.segmentReply !== false,
          maxParts: settings.segmentMaxParts ?? 3,
          maxSentences: settings.segmentMaxSentences ?? 2,
        });
        const started = latest.beginScheduledReply(body);
        if (!started) return;
        latest.finalizeAssistant(started.conversationId, started.messageId, {
          content: body, parts, thinking, thinkingDurationMs: 0, origin: "cron",
        });
        if (latest.settings.notifications && due.notify) void localNotify(aiName, body.slice(0, 60));
        announceAssistantMessage({ conversationId: started.conversationId, body });
      } catch {
        if (!request.signal.aborted) retryAt.current.set(due.id, nowMs + RETRY_MS);
      } finally {
        request.finish();
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), 30_000);
    const unsubscribe = subscribeWakeForeground(() => void tick());
    return () => {
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [hydrated]);

  return null;
}
