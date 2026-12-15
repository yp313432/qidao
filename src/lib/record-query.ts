type RecordQuery = { id?: unknown; query?: unknown; from?: unknown; to?: unknown; limit?: unknown };
type SearchRecord = { id: string; text: string; at: number; title?: string; by?: string };
const clean = (value: unknown) => typeof value === "string" ? value.trim() : "";

function localBoundary(raw: unknown, to: boolean): number | null | undefined {
  const value = clean(raw);
  if (!value) return;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const y = +m[1], month = +m[2], d = +m[3];
  const date = new Date(y, month - 1, d);
  if (date.getFullYear() !== y || date.getMonth() + 1 !== month || date.getDate() !== d) return null;
  if (to) date.setDate(date.getDate() + 1);
  return +date;
}

export function queryRecordPreview(records: SearchRecord[], input: RecordQuery): string {
  const id = clean(input.id);
  if (id) {
    const record = records.find((r) => r.id === id);
    return JSON.stringify(record ? { ok: true, record } : { ok: false, error: "没有这个 ID" });
  }
  const start = localBoundary(input.from, false);
  const end = localBoundary(input.to, true);
  if (start === null || end === null || (start != null && end != null && start >= end))
    return JSON.stringify({ ok: false, error: "日期范围不合法，用 YYYY-MM-DD" });
  const query = clean(input.query).toLowerCase();
  const max = typeof input.limit === "number" && Number.isFinite(input.limit)
    ? Math.max(1, Math.min(20, Math.floor(input.limit))) : 5;
  const result = records.filter((r) => (start == null || r.at >= start) && (end == null || r.at < end) &&
    (!query || `${r.title ?? ""} ${r.text}`.toLowerCase().includes(query))).sort((l, r) => r.at - l.at);
  return JSON.stringify({ ok: true, matches: result.length, records: result.slice(0, max).map(({ text, ...r }) => {
    const at = text.toLowerCase().indexOf(query);
    const from = query && at > 30 ? at - 30 : 0;
    return { ...r, preview: (from ? "…" : "") + text.slice(from, from + 80) + (text.length > from + 80 ? "…" : "") };
  }) });
}
