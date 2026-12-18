const record = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
const integer = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
const clip = (s: string, n: number) => Array.from(s).slice(0, n).join("").replace(/[\u0000-\u001f\u007f]/g, " ");

const MAX_HITS = 5;
const PREVIEW_CHARS = 280;

/** Limit compatible read-only search tools only. Never invent parameters for other MCP schemas. */
export function memorySearchArgs(name: string, schema: unknown, args: Record<string, unknown>) {
  if (name.toLowerCase() !== "memory_search") return;
  const fields = record(record(schema)?.properties);
  const limit = record(fields?.limit);
  if (record(fields?.query)?.type !== "string" || !["integer", "number"].includes(String(limit?.type))) return;
  const low = integer(limit?.minimum) ? Math.max(1, limit.minimum) : 1;
  const high = integer(limit?.maximum) ? Math.min(MAX_HITS, limit.maximum) : MAX_HITS;
  if (low > high) return;
  const next = { ...args };
  if (next.limit === undefined) next.limit = high;
  else if (integer(next.limit) && next.limit >= low) next.limit = Math.min(high, next.limit);
  const size = record(fields?.maxChars);
  if (["integer", "number"].includes(String(size?.type))) {
    const min = integer(size?.minimum) ? Math.max(1, size.minimum) : 1;
    const max = integer(size?.maximum) ? Math.min(PREVIEW_CHARS, size.maximum) : PREVIEW_CHARS;
    if (min <= max) {
      if (next.maxChars === undefined) next.maxChars = max;
      else if (integer(next.maxChars) && next.maxChars >= min) next.maxChars = Math.min(max, next.maxChars);
    }
  }
  return next;
}

/** Known memory page shape: keep complete JSON items and IDs; don't cut raw JSON mid-entry. */
export function memorySearchPreview(data: unknown): string | undefined {
  const page = record(data);
  if (!page || !Array.isArray(page.memories)) return;
  const raw = page.memories;
  const items = raw.slice(0, MAX_HITS).map(record);
  if (items.some((item) => !item || typeof item.id !== "string" || !item.id || item.id.length > 180 || /[\u0000-\u001f\u007f]/.test(item.id) ||
      typeof item.content !== "string")) return;

  const memories = items.map((item) => {
    const m = item!;
    const content = m.content as string;
    const preview = clip(content, PREVIEW_CHARS);
    const compact = (v: unknown, n: number) => typeof v === "string" ? clip(v, n) : integer(v) ? v : undefined;
    return {
      id: m.id,
      type: compact(m.type, 25),
      content: preview === content ? content : preview + "…",
      createdAt: compact(m.createdAt, 40),
      source: compact(m.source, 100),
      truncated: m.truncated === true || preview !== content,
    };
  });
  const total = integer(page.total) && page.total >= 0 ? page.total : undefined;
  const offset = integer(page.offset) && page.offset >= 0 ? page.offset : undefined;
  const next = (offset ?? 0) + memories.length;
  const more = raw.length > memories.length || (offset !== undefined && total !== undefined && total > next);
  return JSON.stringify({
    total, offset, received: raw.length, count: memories.length,
    nextOffset: more && offset !== undefined && memories.length > 0 ? next : undefined,
    memories,
    hint: "这是当前检索页，不代表整个记忆库。够回答就停止；需要某条全文时有按 ID 读单条工具则只读该条。",
  });
}
