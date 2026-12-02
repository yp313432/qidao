let chatPageActive = false;
const listeners = new Set<() => void>();

export function setChatPageActive(active: boolean): void {
  if (chatPageActive === active) return;
  chatPageActive = active;
  for (const listener of listeners) listener();
}

export function isChatPageActive(): boolean {
  return chatPageActive;
}

export function subscribeChatPresence(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
