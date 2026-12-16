import { getNativeHttp } from "./native-http.ts";

export const providers = { local: "本地", custom: "自定义接口" };
export type Provider = keyof typeof providers;
export type Profile = {
  embedUrl: string;
  rankUrl: string;
  embed: string;
  rank: string;
  apiKey: string;
  rankKey: string;
  threshold: number;
  limit: number;
};
export type RemoteSettings = {
  provider: Provider;
  enabled: boolean;
  summaries: boolean;
  profiles: Record<Provider, Profile>;
};
export function defaults(): RemoteSettings {
  const empty = {
    embedUrl: "",
    rankUrl: "",
    embed: "",
    rank: "",
    apiKey: "",
    rankKey: "",
    threshold: 50,
    limit: 3,
  };
  return {
    provider: "local",
    enabled: false,
    summaries: false,
    profiles: {
      local: { ...empty, embed: "bge-small-zh-v1.5@75c43b0", threshold: 40 },
      custom: { ...empty },
    },
  };
}
const storageKey = "yisle-recall-profiles-v2";
const active = new Set<AbortController>();
export function loadRemote(): RemoteSettings {
  const next = defaults();
  try {
    const s = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (s && Object.hasOwn(providers, s.provider) && s.profiles?.local && s.profiles.custom)
      return s;
    const old = JSON.parse(localStorage.getItem("yisle-recall-profiles-v1") ?? "null");
    if (old?.profiles) {
      const selected = old.profiles[old.provider];
      const custom = old.profiles.custom;
      if (custom?.apiKey || old.provider === "custom")
        next.profiles.custom = { ...next.profiles.custom, ...custom };
      else if (selected?.apiKey) {
        const base =
          old.provider === "silicon"
            ? "https://api.siliconflow.cn"
            : "https://" + selected.workspace + ".cn-beijing.maas.aliyuncs.com";
        if (old.provider === "silicon" || /^[a-z0-9-]{1,63}$/i.test(selected.workspace)) {
          next.profiles.custom = {
            ...selected,
            embedUrl:
              base +
              (old.provider === "silicon" ? "/v1/embeddings" : "/compatible-mode/v1/embeddings"),
            rankUrl:
              base + (old.provider === "silicon" ? "/v1/rerank" : "/compatible-api/v1/reranks"),
          };
        }
      }
    }
  } catch {}
  return next;
}
export function saveRemote(s: RemoteSettings) {
  for (const ac of active) ac.abort();
  localStorage.setItem(storageKey, JSON.stringify(s));
}
export function resolveProfile(s: RemoteSettings) {
  const p = { ...s.profiles[s.provider] };
  if (s.provider === "local")
    return { ...defaults().profiles.local, threshold: p.threshold, limit: p.limit };
  if (!!p.rankUrl.trim() !== !!p.rank.trim()) throw Error("重排地址和模型需同时填写或同时留空");
  for (const url of p.rankUrl ? [p.embedUrl, p.rankUrl] : [p.embedUrl]) {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw Error("请填写完整接口地址");
    }
    if (u.protocol !== "https:" || u.username || u.password || u.hash || u.search)
      throw Error("接口须使用 HTTPS，地址中不要附密钥或参数");
  }
  if (!p.embed.trim() || !p.apiKey.trim()) throw Error("请补齐模型名和 API 密钥");
  if (p.rankUrl && new URL(p.embedUrl).origin !== new URL(p.rankUrl).origin && !p.rankKey.trim())
    throw Error("跨站重排需要单独填写密钥");
  return p;
}
export async function bounded<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  ms: number,
  parent?: AbortSignal,
) {
  const ac = new AbortController();
  active.add(ac);
  const stop = () => ac.abort();
  const timer = setTimeout(stop, ms);
  parent?.addEventListener("abort", stop, { once: true });
  try {
    parent?.throwIfAborted();
    return await Promise.race([
      fn(ac.signal),
      new Promise<never>((_, reject) =>
        ac.signal.addEventListener("abort", () => reject(Error("已取消或请求超时")), {
          once: true,
        }),
      ),
    ]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", stop);
    active.delete(ac);
  }
}
async function post(url: string, key: string, data: object, signal: AbortSignal) {
  signal.throwIfAborted();
  const headers = { "Content-Type": "application/json", Authorization: "Bearer " + key.trim() };
  const native = getNativeHttp();
  let status: number, body: unknown;
  try {
    if (native) {
      const res = await native.request({
        url,
        method: "POST",
        headers,
        data,
        connectTimeout: 8000,
        readTimeout: 15000,
        disableRedirects: true,
      });
      status = res.status;
      body = res.data;
    } else {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(data),
        signal,
        redirect: "error",
        credentials: "omit",
      });
      status = res.status;
      body = await res.text();
    }
  } catch {
    throw Error("连接失败，请检查地址、网络或跨域限制");
  }
  signal.throwIfAborted();
  if (status < 200 || status >= 300) throw Error("接口返回 HTTP " + status);
  try {
    return typeof body === "string" ? JSON.parse(body) : body;
  } catch {
    throw Error("接口未返回 JSON");
  }
}
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>) {
  if (!a.length || a.length !== b.length) throw Error("向量维度不一致，请清除索引后重建");
  let dot = 0,
    aa = 0,
    bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  const value = dot / Math.sqrt(aa * bb);
  if (!Number.isFinite(value)) throw Error("无效向量");
  return value;
}
export async function embed(p: Profile, input: string[], signal: AbortSignal): Promise<number[][]> {
  const res = await post(p.embedUrl, p.apiKey, { model: p.embed.trim(), input }, signal);
  if (!Array.isArray(res?.data) || res.data.length !== input.length) throw Error("向量条数不符");
  const vectors: number[][] = [];
  for (const [i, row] of res.data.entries()) {
    const j = row?.index ?? i,
      v = row?.embedding;
    if (
      !Number.isInteger(j) ||
      j < 0 ||
      j >= input.length ||
      vectors[j] ||
      !Array.isArray(v) ||
      !v.length ||
      v.length > 16384 ||
      !v.every(Number.isFinite)
    )
      throw Error("向量格式不正确");
    cosine(v, v);
    vectors[j] = v;
  }
  if (vectors.some((v) => v.length !== vectors[0].length)) throw Error("向量维度不一致");
  return vectors;
}
export async function rank(p: Profile, query: string, documents: string[], signal: AbortSignal) {
  const res = await post(
    p.rankUrl,
    p.rankKey.trim() || p.apiKey,
    { model: p.rank.trim(), query, documents, top_n: documents.length, return_documents: false },
    signal,
  );
  const rows = res?.results ?? res?.output?.results;
  if (!Array.isArray(rows)) throw Error("重排接口缺少 results");
  const seen = new Set<number>();
  return rows
    .map((row) => {
      const index: number = row?.index,
        score: number = row?.relevance_score ?? row?.score;
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= documents.length ||
        seen.has(index) ||
        !Number.isFinite(score)
      )
        throw Error("重排结果无效");
      seen.add(index);
      return { index, score };
    })
    .sort((a, b) => b.score - a.score);
}
