import type { AppAction } from "./types.ts";

// The package resolved by Android stays attached to this live action only.
export const phoneActionPackages = new WeakMap<AppAction, string>();

// Page text belongs to the live tool turn, not the persisted action log.
const pending = new Map<string, string>();

export function holdScreenResult(id: string, message: string): string {
  if (!message.includes('"pageText":')) return message;
  pending.set(id, message);
  setTimeout(() => pending.delete(id), 120_000);
  return "已读取当前页";
}

export function takeScreenResult(id?: string): string | undefined {
  if (!id) return;
  const message = pending.get(id);
  pending.delete(id);
  return message;
}
