import type { MessageCapsuleTarget } from "@/lib/message-capsule";

export type ChatNotice = MessageCapsuleTarget & {
  id: number;
  name: string;
  avatar: string;
  body: string;
};

type Listener = (notice: ChatNotice) => void;

const listeners = new Set<Listener>();
let seq = 0;

export function pushChatNotice(input: Omit<ChatNotice, "id">): void {
  const body = input.body.trim();
  if (!body) return;
  const notice: ChatNotice = { ...input, body, id: ++seq };
  for (const listener of listeners) listener(notice);
}

export function subscribeChatNotice(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
