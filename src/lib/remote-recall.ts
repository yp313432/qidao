import { localEmbed } from "./local-bge.ts";
import {
  bounded,
  loadRemote,
  cosine,
  embed,
  rank,
  resolveProfile,
  type RemoteSettings,
} from "./recall-provider.ts";
import { recallMemories, type RecallableMemory } from "./recall.ts";

type Item = RecallableMemory;
type Cache = Record<string, Float32Array>;
const dbName = "yisle-semantic-v1";
async function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("vectors");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(Error("向量缓存无法打开"));
  });
}
async function access(key: string, value?: Cache | null): Promise<Cache> {
  const db = await database();
  try {
    return await new Promise<Cache>((resolve, reject) => {
      const tx = db.transaction("vectors", value === undefined ? "readonly" : "readwrite");
      const table = tx.objectStore("vectors");
      const req =
        value === undefined
          ? table.get(key)
          : value === null
            ? table.clear()
            : table.put(value, key);
      tx.oncomplete = () => resolve(value === undefined ? (req.result ?? {}) : {});
      tx.onabort = () => reject(Error("索引存取失败，请检查设备空间"));
    });
  } finally {
    db.close();
  }
}
export const clearVectors = () => access("", null);
async function digest(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
const excerpt = (m: Item) => m.content.trim().slice(0, 600);
async function indexKey(s: RemoteSettings) {
  const p = resolveProfile(s);
  return digest(JSON.stringify([s.provider, p.embedUrl, p.embed]));
}
export async function indexedCount(s: RemoteSettings, list: Item[]) {
  const cache = await access(await indexKey(s));
  const ids = await Promise.all(list.map(m => digest(excerpt(m))));
  return ids.filter(id => cache[id]).length;
}
export async function vectorIndex(
  s: RemoteSettings,
  list: Item[],
  signal: AbortSignal,
  progress?: (done: number, total: number) => void,
) {
  if (!s.enabled) throw Error("请先开启语义检索");
  const p = resolveProfile(s);
  const key = await indexKey(s);
  const cache = await access(key);
  const ids = await Promise.all(list.map((m) => digest(excerpt(m))));
  const missing = new Map<string, string>();
  ids.forEach((id, i) => {
    if (!cache[id]) missing.set(id, excerpt(list[i]));
  });
  const todo = [...missing];
  // Explicit rebuild sees all eligible documents. Live requests only see a subset.
  if (progress) {
    const keep = new Set(ids);
    for (const id of Object.keys(cache)) if (!keep.has(id)) delete cache[id];
    progress(ids.length - todo.length, ids.length);
  }
  const count = progress ? todo.length : Math.min(6, todo.length);
  for (let i = 0; i < count; i += 6) {
    signal.throwIfAborted();
    const batch = todo.slice(i, i + 6);
    const vectors =
      s.provider === "local"
        ? await localEmbed(
            batch.map((b) => b[1]),
            false,
            signal,
          )
        : await embed(
            p,
            batch.map((b) => b[1]),
            signal,
          );
    signal.throwIfAborted();
    batch.forEach(([id], j) => (cache[id] = Float32Array.from(vectors[j])));
    if (progress && (i % 60 === 54 || i + 6 >= count)) await access(key, cache);
    progress?.(ids.length - todo.length + i + batch.length, ids.length);
  }
  signal.throwIfAborted();
  if ((!progress && count) || (progress && !count)) await access(key, cache);
  return ids.map((id) => cache[id]);
}

export async function probeModels(s: RemoteSettings, parent?: AbortSignal) {
  const p = resolveProfile(s);
  return bounded(
    async (signal) => {
      const examples = ["昨天在书店看书", "花园里的花开了"];
      if (s.provider === "local") {
        const start = performance.now();
        const docs = await localEmbed(examples, false, signal);
        const [q] = await localEmbed(["哪里有书可以读"], true, signal);
        return (
          "本地测试 · " +
          Math.round(performance.now() - start) +
          " ms（两条记忆和一个问题） · 书店 " +
          cosine(q, docs[0]).toFixed(2) +
          " / 花园 " +
          cosine(q, docs[1]).toFixed(2)
        );
      }
      const vectors = await embed(p, examples, signal);
      if (!p.rankUrl) return "向量接口已连接 · " + vectors[0].length + " 维";
      const scores = await rank(p, "在哪里看书", examples, signal);
      if (!scores.length) throw Error("重排未返回测试结果");
      return "两个接口均已连接 · " + vectors[0].length + " 维";
    },
    20000,
    parent,
  );
}

export async function remoteSearch(
  s: RemoteSettings,
  list: Item[],
  query: string,
  parent?: AbortSignal,
  timeout = 4500,
) {
  if (!s.enabled) throw Error("请先开启语义检索");
  const p = resolveProfile(s);
  const pool = list.filter((m) => s.provider === "local" || s.summaries || m.kind !== "summary");
  if (!pool.length || !query.trim()) return { items: [] };
  return bounded(
    async (signal) => {
      const vectors = await vectorIndex(s, pool, signal);
      const [q] =
        s.provider === "local"
          ? await localEmbed([query.slice(0, 800)], true, signal)
          : await embed(p, [query.slice(0, 800)], signal);
      const local = await recallMemories(query, {
        list: pool,
        hybrid: true,
        semantic: false,
        limit: 6,
      });
      if (!p.rankUrl) {
        const matches = hybridResults(pool, vectors, q, local.items, p.threshold / 100, p.limit);
        return {
          items: matches.map((t) => ({
            ...t,
            why: t.why === "向量" ? (s.provider === "local" ? "本地向量" : "接口向量") : t.why,
          })),
        };
      }
      const dense = pool
        .flatMap((m, i) => (vectors[i] ? [{ m, value: cosine(q, vectors[i]) }] : []))
        .sort((a, b) => b.value - a.value)
        .filter((x, i) => i < 6 || x.value >= 0.5)
        .slice(0, 14);
      const candidates = [
        ...new Map(
          [...local.items.map((i) => i.memory), ...dense.map((d) => d.m)].map((m) => [m.id, m]),
        ).values(),
      ];
      if (!candidates.length) return { items: [] };
      const results = await rank(p, query.slice(0, 800), candidates.map(excerpt), signal);
      return {
        items: results
          .filter((r) => r.score >= p.threshold / 100)
          .slice(0, p.limit)
          .map((r) => ({
            memory: candidates[r.index],
            matchedBy: "semantic",
            why: "远程重排",
            score: r.score,
          })),
      };
    },
    timeout,
    parent,
  );
}

export async function dailySearch(query: string, list: Item[], signal: AbortSignal) {
  const s = loadRemote();
  const local = async (pool: Item[]) =>
    (await recallMemories(query, { list: pool, hybrid: true, semantic: false, limit: 4, signal }))
      .items;
  if (s.enabled && list.length) {
    try {
      const result = await remoteSearch(s, list, query, signal);
      signal.throwIfAborted();
      const summaries =
        s.provider === "local" || s.summaries
          ? []
          : await local(list.filter((m) => m.kind === "summary"));
      return {
        items: [...result.items, ...summaries].slice(0, 6),
        rankedSummaries: s.provider === "custom" && s.summaries,
      };
    } catch {
      signal.throwIfAborted();
    }
  }
  return { items: await local(list), rankedSummaries: false };
}

// Keep strong lexical evidence even when the index is still being populated.
export function hybridResults(
  pool: Item[],
  vectors: (ArrayLike<number> | undefined)[],
  q: ArrayLike<number>,
  local: { memory: Item; why: string }[],
  threshold: number,
  limit: number,
) {
  const exact = new Map(local.map((t, i) => [t.memory.id, { why: t.why, boost: 0.09 / (i + 1) }]));
  const ordered = pool
    .flatMap((memory, i) => {
      const v = vectors[i],
        hit = exact.get(memory.id);
      const score = v ? cosine(q, v) : 0;
      if (!hit && (!v || score < threshold)) return [];
      return [
        {
          memory,
          score,
          order: Math.max(score, hit ? threshold : 0) + (hit?.boost ?? 0),
          why: hit?.why ?? "向量",
          matchedBy: hit ? "tag" : "semantic",
        },
      ];
    })
    .sort((a, b) => b.order - a.order);
  // Avoid filling the remaining slots with weak neighbours.
  return ordered
    .filter(
      (t, i) =>
        i === 0 ||
        t.matchedBy === "tag" ||
        t.score >= Math.max(threshold + 0.06, ordered[0].score - 0.045),
    )
    .slice(0, limit);
}
