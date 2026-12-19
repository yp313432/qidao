import { historyVolatility, markHistoryVolatile } from "./prompt-cache.ts";
/** Serial queue for already-confirmed sends; there is no timed hold. */
type JobOptions = { cancel?: () => void; previewReply?: boolean };
type Job = JobOptions & { key: string; count: number; run: () => Promise<void>; done: (() => void)[]; replyId?: string };
export class ChatSendQueue {
  private onError: (error: unknown) => void;
  constructor(onError: (error: unknown) => void = () => {}) { this.onError = onError; }
  private pending: Job[] = [];
  private active: Job | null = null;
  private listeners = new Set<() => void>();
  private snapshot: { running: boolean; pending: number; replyId?: string; awaitingReply: readonly string[] } =
    { running: false, pending: 0, awaitingReply: [] };
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snapshot;
  setReplyId(replyId: string) {
    if (!this.active) return;
    this.active.replyId = replyId;
    this.publish();
  }
  enqueue(key: string, run: () => Promise<void>, options: JobOptions = {}): Promise<void> {
    return new Promise((resolve) => {
      const old = this.pending.find((j) => j.key === key);
      if (old) {
        old.count++;
        old.run = run;
        old.cancel = options.cancel;
        old.previewReply = options.previewReply;
        old.done.push(resolve);
      } else this.pending.push({ key, count: 1, run, done: [resolve], ...options });
      this.publish();
      void this.start();
    });
  }
  stop() {
    this.active?.cancel?.();
    for (const job of this.pending) job.done.forEach((done) => done());
    this.pending = [];
    this.publish();
  }
  private publish() {
    const active = this.active;
    const awaitingReply = this.pending
      .filter((job) => job.previewReply && !(active?.replyId && active.key === job.key))
      .map((job) => job.key);
    if (active?.previewReply && !active.replyId && !awaitingReply.includes(active.key)) awaitingReply.push(active.key);
    this.snapshot = { running: Boolean(active), pending: this.pending.reduce((n, j) => n + j.count, 0),
      replyId: active?.replyId, awaitingReply };
    this.listeners.forEach((fn) => fn());
  }
  private async start() {
    if (this.active || !this.pending.length) return;
    const job = this.pending.shift()!;
    this.active = job;
    this.publish();
    try { await job.run(); }
    catch (error) { this.onError(error); }
    finally {
      job.done.forEach((done) => done());
      this.active = null;
      this.publish();
      void this.start();
    }
  }
}

import type { ApiMessage, ContentPart } from "./chat-client";
/** UI keeps individual user bubbles; the model receives consecutive supplements as one turn. */
export function mergeUserMessages(messages: ApiMessage[]): ApiMessage[] {
  const out: ApiMessage[] = [];
  const parts = (content: ApiMessage["content"]): ContentPart[] => typeof content === "string" ? [{ type: "text", text: content }] : content;
  for (const message of messages) {
    const last = out.at(-1);
    if (last?.role === "user" && message.role === "user") {
      last.content = typeof last.content === "string" && typeof message.content === "string"
        ? `${last.content}\n\n${message.content}` : [...parts(last.content), { type: "text", text: "\n\n" }, ...parts(message.content)];
      const reason = historyVolatility(message);
      if (reason) markHistoryVolatile(last, reason);
    } else {
      const reason = historyVolatility(message);
      out.push(reason ? markHistoryVolatile({ ...message }, reason) : { ...message });
    }
  }
  return out;
}
