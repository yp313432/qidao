import { resolveAiName } from "@/lib/branding";
import { isChatPageActive } from "@/lib/chat-presence";
import { pushChatNotice } from "@/lib/inapp-notice";
import { materialOf } from "@/lib/material";
import { capsuleOverlayAvailable, showAndroidMessageCapsule, type MessageCapsuleTarget } from "@/lib/message-capsule";
import { localNotify } from "@/lib/notify";
import { SEGMENT_SEP } from "@/lib/segment";
import { useApp } from "@/lib/store";

export async function announceBackgroundMessage(input: MessageCapsuleTarget, body: string): Promise<void> {
  const { conversations, settings } = useApp.getState();
  const conversation = conversations.find((item) => item.id === input.conversationId);
  if (!settings.notifications || !conversation || conversation.incognito) return;
  const name = resolveAiName(settings.aiName);
  const preview = body.replaceAll(SEGMENT_SEP, " ").replace(/\s+/g, " ").trim();
  if (!preview) return;
  const shown = settings.capsuleOverlayEnabled === true && await showAndroidMessageCapsule({
    ...input,
    body: preview.slice(0, 160),
    name,
    liquid: materialOf(settings) === "liquid",
    motion: settings.motion !== "off" && (settings.motion === "on" || !window.matchMedia("(prefers-reduced-motion: reduce)").matches),
  });
  await localNotify(name, preview.slice(0, 60), { headsUp: !shown, requestPermission: false });
}

export function announceAssistantMessage(input: MessageCapsuleTarget & {
  body: string | undefined;
  systemNotification?: boolean;
}): void {
  if (typeof document === "undefined") return;
  const { activeId, settings } = useApp.getState();
  if (!settings.notifications) return;
  const body = (input.body ?? "").replaceAll(SEGMENT_SEP, " ").replace(/\s+/g, " ").trim();
  if (!body) return;
  const { conversationId, messageId } = input;
  if (document.hidden) {
    if (input.systemNotification || (settings.capsuleOverlayEnabled && capsuleOverlayAvailable())) {
      void announceBackgroundMessage({ conversationId, messageId }, body);
    }
    return;
  }

  const name = resolveAiName(settings.aiName);
  const showInApp = !isChatPageActive() || activeId !== conversationId;
  if (showInApp) {
    pushChatNotice({
      name,
      avatar: settings.aiAvatar || "",
      body: body.slice(0, 160),
      conversationId,
      messageId,
    });
  }
  if (input.systemNotification) {
    void localNotify(name, body.slice(0, 60), { headsUp: !showInApp, requestPermission: false });
  }
}
