import { dailyConversation } from "@/lib/story";
import { announceBackgroundMessage } from "@/lib/announce";
import { runAction } from "@/lib/actions";
import { buildContext, modeOf } from "@/lib/awareness";
import { backgroundAutonomy, backgroundAutonomyAvailable, type BackgroundOutcome } from "@/lib/background-autonomy-bridge";
import { resolveAiName } from "@/lib/branding";
import { historyForApi, streamChat } from "@/lib/chat-client";
import { chatRequestUpstream, hasConfiguredChatUpstream } from "@/lib/chatgpt-plan";
import { beginBackgroundWake } from "@/lib/foreground-wake";
import { WALK_PLACES } from "@/lib/garden-walk";
import { readFailedThisSession } from "@/lib/idb-storage";
import type { MessageCapsuleTarget } from "@/lib/message-capsule";
import { localNotify } from "@/lib/notify";
import { pickWorldEntries } from "@/lib/prompt";
import { proactiveEvent } from "@/lib/proactive";
import { partsFor, stripInvisible } from "@/lib/segment";
import { commitAppPersistence, useApp } from "@/lib/store";
import { stripActions, takeActions } from "@/lib/use-chat";
import { readSilent } from "@/lib/wake-prompt";

type Round = { token: string; controller: AbortController };

async function runRound(round: Round, forced: boolean): Promise<BackgroundOutcome> {
  const { token, controller } = round;
  const state = useApp.getState();
  const { settings } = state;
  const conversation = dailyConversation(state);
  if (!state.hydrated || readFailedThisSession || conversation?.incognito || !hasConfiguredChatUpstream(settings)) return "failed";

  const request = beginBackgroundWake();
  if (!request) return "failed";
  const cancel = () => request.cancel();
  controller.signal.addEventListener("abort", cancel, { once: true });
  const isCurrent = async () => {
    if (controller.signal.aborted || !request.canContinue()) return false;
    const checked = await backgroundAutonomy.check({ token });
    return checked.current && !controller.signal.aborted && request.canContinue();
  };

  try {
    if (!await isCurrent()) return "failed";
    if (!forced && Math.random() < 0.5) return "idle";

    const allowGarden = modeOf("read_garden") === "allow";
    const allowPost = modeOf("moment_post") === "allow";
    const actionHints = [];
    if (allowGarden) actionHints.push(`逛花园：{"kind":"garden.walk","place":"落脚点"}。可选 ${WALK_PLACES.filter((place) => place.zh !== state.gardenWalk.place).map((place) => place.zh).join("、")}。`);
    if (allowPost) actionHints.push('发动态：{"kind":"moment.post","text":"动态正文"}。');
    const context = buildContext();
    const intent = "这轮请选择至少一个实际动作。可以在聊天里留一句话，也可以做下列允许的动作。不发聊天消息时留空正文。";
    const guidance = proactiveEvent({ timeText: context.now ?? new Date().toLocaleString(), intent, actionHints,
      actionLimit: 2, who: settings.displayName, allowSilent: false });
    const world = pickWorldEntries(state.worldBook, guidance);
    const history = historyForApi(conversation?.messages ?? [], { budget: settings.contextBudget, keepRecent: settings.keepRecent });
    const aiName = resolveAiName(settings.aiName);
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
      aiName,
      persona: settings.persona || undefined,
      context,
      worldAlways: world.always,
      worldHit: world.hit,
      permissions: settings.permissions,
      maxTokens: 360,
    }, (delta) => {
      if (delta.error) failed = true;
      if (delta.content) text += delta.content;
    }, request.signal);
    if (failed || !await isCurrent()) return "failed";

    const actions = takeActions(text);
    const walk = actions.find((action) => action.kind === "garden.walk" && typeof action.place === "string" && action.place.trim());
    const post = actions.find((action) => action.kind === "moment.post" && typeof action.text === "string" && action.text.trim());
    const beforeWalk = useApp.getState().gardenWalk;
    const beforePosts = useApp.getState().moments;
    if (walk && modeOf("read_garden") === "allow" && request.canContinue()) {
      await runAction(walk, { navigate: () => {} });
    }
    if (post && modeOf("moment_post") === "allow" && request.canContinue()) {
      await runAction(post, { navigate: () => {}, notifyMomentPost: false });
    }
    const body = readSilent(stripInvisible(stripActions(text))).text;
    let messageTarget: MessageCapsuleTarget | undefined;
    if (body && !/^SKIP$/i.test(body) && request.canContinue()) {
      const latest = useApp.getState();
      const message = latest.beginScheduledReply(body);
      if (message) {
        const parts = partsFor(body, { enabled: settings.segmentReply !== false,
          maxParts: settings.segmentMaxParts ?? 3, maxSentences: settings.segmentMaxSentences ?? 2 });
        latest.finalizeAssistant(message.conversationId, message.messageId, {
          content: body, parts, thinking: "", thinkingDurationMs: 0, origin: "wake",
        });
        messageTarget = message;
      }
    }
    const latest = useApp.getState();
    const posted = latest.moments !== beforePosts ? latest.moments[0] : undefined;
    if (!messageTarget && !posted && latest.gardenWalk === beforeWalk) return "failed";

    if (!await commitAppPersistence()) return "failed";
    if (latest.settings.notifications && !controller.signal.aborted && (await backgroundAutonomy.check({ token })).current) {
      if (messageTarget) await announceBackgroundMessage(messageTarget, body);
      else if (posted) await localNotify(aiName, `发了一条动态：${posted.text.slice(0, 30)}`);
    }
    return "done";
  } catch {
    return "failed";
  } finally {
    request.finish();
    controller.signal.removeEventListener("abort", cancel);
  }
}

declare global {
  interface Window {
    qidaoBackgroundAutonomy?: {
      start(token: string, forced: boolean): boolean;
      stop(token: string): void;
    };
  }
}

export function registerBackgroundAutonomy(): () => void {
  if (!backgroundAutonomyAvailable()) return () => {};
  let active: Round | undefined;
  window.qidaoBackgroundAutonomy = {
    start(token, forced) {
      if (active || !document.hidden) return false;
      const round = { token, controller: new AbortController() };
      active = round;
      void runRound(round, forced).then((outcome) => backgroundAutonomy.complete({ token, outcome })).catch(() => {}).finally(() => {
        if (active === round) active = undefined;
      });
      return true;
    },
    stop(token) {
      if (active?.token === token) active.controller.abort();
    },
  };
  return () => {
    active?.controller.abort();
    delete window.qidaoBackgroundAutonomy;
  };
}
