export type TraceRow = { id: string; at: number; stage: string };

export const issued: TraceRow[] = [];

export function traceRequest(id: string, stage: string) {
  issued.push({ id, at: Date.now(), stage });
  if (issued.length > 100) issued.shift();
}
