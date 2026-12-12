import { Capacitor, registerPlugin } from "@capacitor/core";

export type MessageCapsuleTarget = {
  conversationId: string;
  messageId: string;
};

type OverlayStatus = { supported: boolean; granted: boolean };

const capsule = registerPlugin<{
  status(): Promise<OverlayStatus>;
  openSettings(): Promise<{ opened: boolean }>;
  show(input: MessageCapsuleTarget & { name: string; body: string; liquid: boolean }): Promise<{ shown: boolean }>;
}>("MessageCapsule");

export function capsuleOverlayAvailable(): boolean {
  return Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("MessageCapsule");
}

export async function readCapsuleOverlayStatus(): Promise<OverlayStatus> {
  return capsule.status().catch(() => ({ supported: false, granted: false }));
}

export async function openCapsuleOverlaySettings(): Promise<boolean> {
  return capsuleOverlayAvailable() && (await capsule.openSettings().catch(() => ({ opened: false }))).opened;
}

export async function showAndroidMessageCapsule(
  input: MessageCapsuleTarget & { name: string; body: string; liquid: boolean },
): Promise<boolean> {
  return capsuleOverlayAvailable() && (await capsule.show(input).catch(() => ({ shown: false }))).shown;
}

export function parseMessageCapsuleLink(raw: string): MessageCapsuleTarget | undefined {
  try {
    const url = new URL(raw);
    const [, conversation, message, ...rest] = url.pathname.split("/");
    if (url.protocol !== "qidao:" || url.host !== "notice" || !conversation || !message || rest.length) return;
    return { conversationId: decodeURIComponent(conversation), messageId: decodeURIComponent(message) };
  } catch {
    return;
  }
}
