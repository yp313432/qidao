import { watchAppActivity } from "@/lib/app-activity";
import { isChatPageActive, subscribeChatPresence } from "@/lib/chat-presence";
import { chatRequestUpstream } from "@/lib/chatgpt-plan";
import { useApp } from "@/lib/store";
import { hasQueuedChatReply, subscribeChatQueue } from "@/lib/use-chat";

let current: { controller: AbortController; recheck: () => void } | null = null;
let appActive = false;
const foregroundListeners = new Set<() => void>();

export function watchWakeForeground(): () => void {
  const unwatch = watchAppActivity((active) => {
    if (active === appActive) return;
    appActive = active;
    current?.recheck();
    if (active) for (const listener of foregroundListeners) listener();
  });
  return () => {
    unwatch();
    appActive = false;
    current?.controller.abort();
  };
}

export function subscribeWakeForeground(listener: () => void): () => void {
  foregroundListeners.add(listener);
  return () => { foregroundListeners.delete(listener); };
}

export function recheckForegroundWake(): void {
  current?.recheck();
}

/** One automatic request at a time, tied to the visible page and the selected upstream. */
export function beginForegroundWake(allowed: () => boolean, yieldOnChat = true) {
  return beginWakeRequest(() => appActive && document.visibilityState === "visible" &&
    !(yieldOnChat && isChatPageActive()) && allowed());
}

export function beginBackgroundWake() {
  return beginWakeRequest(() => !appActive && document.visibilityState === "hidden");
}

function beginWakeRequest(allowed: () => boolean) {
  if (current || typeof document === "undefined") return null;

  const state = useApp.getState();
  const upstream = chatRequestUpstream(state.settings);
  const controller = new AbortController();
  const canContinue = () => {
    if (controller.signal.aborted || hasQueuedChatReply() || !allowed()) {
      return false;
    }
    const latest = useApp.getState();
    if (latest.activeId !== state.activeId || latest.model !== state.model) return false;
    const selected = chatRequestUpstream(latest.settings);
    return selected.chatGptPlanModel === upstream.chatGptPlanModel &&
      selected.upstreamModel === upstream.upstreamModel &&
      selected.customBaseUrl === upstream.customBaseUrl &&
      selected.upstreamProtocol === upstream.upstreamProtocol &&
      selected.customApiKey === upstream.customApiKey;
  };

  if (!canContinue()) return null;
  const cancelIfNeeded = () => {
    if (!canContinue()) controller.abort();
  };
  current = { controller, recheck: cancelIfNeeded };
  const unlistenPage = subscribeChatPresence(cancelIfNeeded);
  const unlistenQueue = subscribeChatQueue(cancelIfNeeded);
  const unlistenStore = useApp.subscribe((next, previous) => {
    if (next.settings !== previous.settings || next.activeId !== previous.activeId ||
        next.model !== previous.model || next.tasks !== previous.tasks || next.recentActivity !== previous.recentActivity ||
        next.moments !== previous.moments || next.diary !== previous.diary) cancelIfNeeded();
  });
  document.addEventListener("visibilitychange", cancelIfNeeded);
  return {
    signal: controller.signal,
    canContinue,
    cancel: () => controller.abort(),
    finish() {
      document.removeEventListener("visibilitychange", cancelIfNeeded);
      unlistenStore();
      unlistenQueue();
      unlistenPage();
      current = null;
    },
  };
}
