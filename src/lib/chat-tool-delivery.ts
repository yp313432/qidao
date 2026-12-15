import type { ActionOrigin, Attachment } from "./types";
import { useApp } from "./store";
import { buildVoiceAttachment } from "./voice-bubble";
import { exportDocument, exportFilename } from "./document-export";
import { uid } from "./utils";
import { earlierUserSpeechQuotes, replySpeechText } from "./reply-speech";

export function deliverToOrigin(origin: ActionOrigin, attachment: Attachment): boolean {
  const state = useApp.getState();
  const message = state.conversations.find((c) => c.id === origin.conversationId)?.messages.find((m) => m.id === origin.replyId);
  if (!message || message.role !== "assistant") return false;
  state.patchMessage(origin.conversationId, origin.replyId, { attachments: [...(message.attachments ?? []), attachment] });
  return true;
}

function fileDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("没有生成文档数据"));
    reader.onerror = () => reject(reader.error ?? new Error("无法读取生成的文档"));
    reader.readAsDataURL(file);
  });
}

export async function deliverVoiceMessage(origin: ActionOrigin, text: string): Promise<boolean> {
  const messages = useApp.getState().conversations.find((c) => c.id === origin.conversationId)?.messages ?? [];
  const spoken = replySpeechText(text, earlierUserSpeechQuotes(messages, origin.replyId)).trim();
  if (!spoken) return false;
  const attachment = await buildVoiceAttachment(spoken);
  return Boolean(attachment && deliverToOrigin(origin, attachment));
}
export async function deliverDocument(origin: ActionOrigin, title: string, body: string, format: "docx" | "pdf"): Promise<string | null> {
  const blob = await exportDocument(title, body, format);
  const name = exportFilename(title, format);
  return deliverToOrigin(origin, { kind: "file", id: uid("generated-document"), name, size: blob.size,
    mime: blob.type, dataUrl: await fileDataUrl(blob), generatedFile: true }) ? name : null;
}

export type InAppCall = { conversationId: string; expires: number };
let invitation: InAppCall | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
export const subscribeInAppCall = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const inAppCallSnapshot = () => invitation;
export function dismissInAppCall() {
  clearTimeout(timer);
  invitation = undefined;
  listeners.forEach((fn) => fn());
}
export function requestInAppCall(origin: ActionOrigin): boolean {
  if (typeof document === "undefined" || document.hidden || invitation || location.pathname === "/voice" ||
      !useApp.getState().conversations.some((chat) => chat.id === origin.conversationId && !chat.storyId)) return false;
  invitation = { conversationId: origin.conversationId, expires: Date.now() + 30000 };
  timer = setTimeout(dismissInAppCall, 30000);
  listeners.forEach((fn) => fn());
  if (typeof navigator.vibrate === "function") navigator.vibrate([80, 120, 80]);
  return true;
}
