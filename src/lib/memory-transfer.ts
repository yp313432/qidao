import { ALL_KINDS, factKey, guessKind, isLive, preference } from "./memory.ts";
import { autoTag } from "./synonyms.ts";
import type { Memory } from "./types";

const strings = (v: unknown): string[] =>
  Array.isArray(v)
    ? [...new Set(v.filter((s): s is string => typeof s === "string" && !!s.trim()))]
    : [];
function date(v: unknown) {
  const n =
    typeof v === "number" ? (v < 1e11 ? v * 1000 : v) : typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(new Date(n).getTime()) ? n : undefined;
}
export function planImport(
  text: string,
  name: string,
  existing: Memory[],
  newId: () => string,
  now = Date.now(),
) {
  const input = text.trim();
  let rows: unknown[];
  if (/\.json$/i.test(name) || (!/\.(txt|md|markdown)$/i.test(name) && /^[{\[]/.test(input))) {
    let data;
    try {
      data = JSON.parse(input);
    } catch {
      throw Error("JSON 格式有误，请检查文件");
    }
    rows = Array.isArray(data) ? data : data?.memories;
    if (!Array.isArray(rows)) throw Error("请选择记忆数组或含 memories 数组的 JSON 文件");
  } else if (/\.(txt|md|markdown)$/i.test(name)) {
    rows = input
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/^[-*+]\s+/, ""))
      .filter((s) => s && !/^#+\s/.test(s));
  } else throw Error("支持 JSON、TXT 或 Markdown 文件");
  const keys = new Map<string, string>(),
    preferences = new Map<string, boolean>();
  const key = (m: Memory) => JSON.stringify([m.perspective ?? "fact", m.arc, factKey(m.content)]);
  function opinion(m: Memory) {
    const p = m.perspective !== "scene" && preference(m.content);
    return p ? { key: JSON.stringify([m.arc, p.subject, p.object]), negative: p.negative } : null;
  }
  function remember(m: Memory) {
    keys.set(key(m), m.id);
    const p = opinion(m);
    if (p) preferences.set(p.key, p.negative);
  }
  existing.filter((m) => isLive(m, now)).forEach(remember);
  const items: Memory[] = [],
    conflicts: string[] = [];
  const ids = new Map<string, string>();
  let duplicates = 0,
    skipped = 0;
  for (const raw of rows) {
    const r = typeof raw === "string" ? { content: raw } : raw;
    if (!r || typeof r !== "object") {
      skipped++;
      continue;
    }
    const x = r as Record<string, unknown>;
    const v = x.content ?? x.text ?? x.memory;
    if (
      typeof v !== "string" ||
      !v.trim() ||
      x.role ||
      x.storyId ||
      x.incognito ||
      x.deleted ||
      x.archived ||
      (x.status && x.status !== "active")
    ) {
      skipped++;
      continue;
    }
    const content = v.trim();
    const m: Memory = {
      id: newId(),
      content,
      source: "导入",
      status: "active",
      recallCount: 0,
      kind: ALL_KINDS.find((k) => k === x.kind) ?? guessKind(content),
      perspective: x.perspective === "scene" ? "scene" : "fact",
      arc: typeof x.arc === "string" ? x.arc : undefined,
      at: typeof x.at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.at) ? x.at : undefined,
      validFrom: date(x.validFrom),
      validUntil: date(x.validUntil),
      createdAt: date(x.createdAt ?? x.created_at ?? x.date) ?? now,
      updatedAt: now,
      confidence: typeof x.confidence === "number" ? Math.min(1, Math.max(0, x.confidence)) : 0.9,
      strength: 1,
      tags: Array.isArray(x.tags) ? strings(x.tags) : autoTag(content),
      links: strings(x.links),
    };
    if (!isLive(m, now)) {
      skipped++;
      continue;
    }
    const duplicate = keys.get(key(m));
    const p = opinion(m);
    if (!duplicate && p && preferences.has(p.key) && preferences.get(p.key) !== p.negative) {
      conflicts.push(content);
      continue;
    }
    if (typeof x.id === "string" && !ids.has(x.id)) ids.set(x.id, duplicate ?? m.id);
    if (duplicate) {
      duplicates++;
      continue;
    }
    remember(m);
    items.push(m);
  }
  for (const m of items)
    m.links = [
      ...new Set(
        m.links.map((id) => ids.get(id)).filter((id): id is string => !!id && id !== m.id),
      ),
    ];
  return { items, duplicates, conflicts, skipped };
}
export function exportRecords(list: Memory[]) {
  const ids = new Set(list.map((m) => m.id));
  return JSON.stringify(
    {
      memories: list.map(
        ({
          id,
          content,
          kind,
          createdAt,
          at,
          tags,
          arc,
          perspective,
          links,
          confidence,
          validFrom,
          validUntil,
        }) => ({
          id,
          content,
          kind,
          createdAt,
          at,
          tags,
          arc,
          perspective,
          links: links.filter((i) => ids.has(i)),
          confidence,
          validFrom,
          validUntil,
        }),
      ),
    },
    null,
    2,
  );
}
