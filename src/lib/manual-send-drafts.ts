import type { Attachment } from "./types";

export type OutgoingMessage = { text: string; attachments?: Attachment[] };
export type StagedMessage = OutgoingMessage & { id: string };
type DraftSnapshot = ReadonlyMap<string, readonly StagedMessage[]>;
const empty: readonly StagedMessage[] = [];

/** Unsent bubbles stay separate from chat history, summaries and model input. */
export class ManualSendDrafts {
  private snapshot: DraftSnapshot = new Map();
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snapshot;
  list = (key: string) => this.snapshot.get(key) ?? empty;

  stage(key: string, item: StagedMessage) {
    if (!item.text.trim() && !item.attachments?.length) return;
    this.replace(key, [...this.list(key), item]);
  }

  remove(key: string, id: string) {
    const list = this.list(key);
    const next = list.filter((item) => item.id !== id);
    if (next.length !== list.length) this.replace(key, next);
  }

  discard(key: string) {
    if (this.snapshot.has(key)) this.replace(key, empty);
  }

  prune(activeKeys: ReadonlySet<string>) {
    const next = new Map(this.snapshot);
    for (const key of next.keys()) if (!activeKeys.has(key)) next.delete(key);
    if (next.size !== this.snapshot.size) this.publish(next);
  }

  /** A blocked send leaves the drafts intact; an accepted batch is removed exactly once. */
  submit(key: string, accept: (items: readonly OutgoingMessage[]) => boolean): boolean {
    const staged = this.list(key);
    if (!staged.length || !accept(staged.map(({ text, attachments }) => ({ text, attachments })))) return false;
    this.discard(key);
    return true;
  }

  private replace(key: string, items: readonly StagedMessage[]) {
    const next = new Map(this.snapshot);
    if (items.length) next.set(key, items);
    else next.delete(key);
    this.publish(next);
  }

  private publish(next: DraftSnapshot) {
    this.snapshot = next;
    this.listeners.forEach((fn) => fn());
  }
}

export const manualSendDrafts = new ManualSendDrafts();


/** Metadata controls header/spacing only. Never infer a batch from timestamps. */
export function continuesSendBatch(
  message: { role: string; sendBatchId?: string },
  previous?: { role: string; sendBatchId?: string },
): boolean {
  return message.role === "user" && previous?.role === "user" &&
    Boolean(message.sendBatchId && message.sendBatchId === previous.sendBatchId);
}
