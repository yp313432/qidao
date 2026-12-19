import type { UpstreamProtocol } from "./anthropic-messages.ts";

export type UpstreamSite = { name: string; address: string; protocol?: UpstreamProtocol; claudeCache?: boolean };
export type UpstreamKey = { id: number; value: string };
export type LocalUpstreamSite = UpstreamSite & {
  custom?: boolean;
  keys?: UpstreamKey[];
  model?: string;
  usedAt?: number;
};

function site(name: string, address: string): UpstreamSite {
  return { name, address: `https://${address}` };
}

export const upstreamDirectory = {
  official: [
    site("DeepSeek", "api.deepseek.com/v1"),
    site("智谱 GLM", "open.bigmodel.cn/api/paas/v4"),
    site("通义千问 · 中国内地", "dashscope.aliyuncs.com/compatible-mode/v1"),
    site("通义千问 · 国际", "dashscope-intl.aliyuncs.com/compatible-mode/v1"),
    site("火山方舟 · 豆包", "ark.cn-beijing.volces.com/api/v3"),
    site("Moonshot · Kimi", "api.moonshot.cn/v1"),
    site("MiniMax", "api.minimaxi.com/v1"),
    site("Google · Gemini", "generativelanguage.googleapis.com/v1beta/openai"),
    site("xAI · Grok", "api.x.ai/v1"),
    { ...site("Anthropic · Claude 原生", "api.anthropic.com/v1"), protocol: "anthropic" as const },
    site("OpenAI · GPT API", "api.openai.com/v1"),
    site("Mistral AI", "api.mistral.ai/v1"),
    site("GroqCloud", "api.groq.com/openai/v1"),
  ],
  relay: [
    site("硅基流动", "api.siliconflow.cn/v1"),
    site("OpenRouter", "openrouter.ai/api/v1"),
    site("302.AI", "api.302.ai/v1"),
    site("DMXAPI · CN", "www.dmxapi.cn/v1"),
    site("Requesty", "router.requesty.ai/v1"),
    site("OhMyGPT", "api.ohmygpt.com/v1"),
    site("API 易", "api.apiyi.com/v1"),
    site("LimAPI", "limapi.com/api/v1"),
    site("灵眸 LMU AI", "api.lmuai.ai/v1"),
  ],
};

export function normalizeUpstreamAddress(input: string): string {
  try {
    const url = new URL(input.trim());
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return "";
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

const storageKey = "qidao.upstream-directory.v1";

type DirectoryStorage = Pick<Storage, "getItem" | "setItem">;
type Directory = { sites: LocalUpstreamSite[]; removed: string[] };

// 聊天和诊断都会给根地址补 /v1，但同一域名下的其他路径各自独立。
export function upstreamAddressId(input: string): string {
  const address = normalizeUpstreamAddress(input);
  return address && new URL(address).pathname === "/" ? `${address}/v1` : address;
}

export function upstreamKeyLabel(value: string, keys: UpstreamKey[] = []): string {
  const clean = value.trim();
  if (!clean) return "未填写密钥";
  const saved = keys.find((row) => row.value === clean);
  const label = saved ? `密钥 ${saved.id}` : "未记住的密钥";
  return clean.length >= 8 ? `${label} · 尾号 ${clean.slice(-4)}` : label;
}

function retainKey(keys: UpstreamKey[], value: string, id?: number, prefer = false): UpstreamKey[] {
  const clean = value.trim();
  if (!clean) return keys;
  const existing = keys.find((row) => row.value === clean);
  if (existing) return prefer ? [existing, ...keys.filter((row) => row !== existing)] : keys;
  const number =
    id && !keys.some((row) => row.id === id) ? id : Math.max(0, ...keys.map((row) => row.id)) + 1;
  const row = { id: number, value: clean };
  return prefer ? [row, ...keys] : [...keys, row];
}

export function readUpstreamDirectory(storage?: DirectoryStorage): Directory {
  const sites = new Map<string, LocalUpstreamSite>();
  try {
    const saved: unknown = JSON.parse((storage ?? localStorage).getItem(storageKey) ?? "[]");
    const record = saved && typeof saved === "object" ? (saved as Partial<Directory>) : {};
    const rows = Array.isArray(saved) ? saved : record.sites;
    const removed = Array.isArray(record.removed)
      ? record.removed
          .filter((value) => typeof value === "string")
          .map(upstreamAddressId)
          .filter(Boolean)
          .filter((address) => !upstreamDirectory.official.some((site) => site.address === address))
      : [];
    for (const row of Array.isArray(rows) ? rows : []) {
      if (typeof row?.name !== "string" || typeof row.address !== "string") continue;
      const address = upstreamAddressId(row.address);
      if (!address || removed.includes(address)) continue;
      const existing = sites.get(address);
      let keys = existing?.keys ?? [];
      for (const savedKey of Array.isArray(row.keys) ? row.keys : []) {
        if (typeof savedKey?.value !== "string") continue;
        const id = Number.isSafeInteger(savedKey.id) && savedKey.id > 0 ? savedKey.id : undefined;
        keys = retainKey(keys, savedKey.value, id);
      }
      if (typeof row.key === "string") keys = retainKey(keys, row.key);
      sites.set(address, {
        name: existing?.name ?? row.name,
        address,
        custom: existing?.custom || row.custom === true,
        model: existing?.model ?? (typeof row.model === "string" ? row.model : undefined),
        usedAt: existing?.usedAt ?? (typeof row.usedAt === "number" ? row.usedAt : undefined),
        keys,
        ...(row.protocol === "anthropic" || row.protocol === "openai" ? { protocol: row.protocol } : {}),
        ...(typeof row.claudeCache === "boolean" ? { claudeCache: row.claudeCache } : {}),
      });
    }
    return { sites: [...sites.values()], removed: [...new Set(removed)] };
  } catch {
    return { sites: [], removed: [] };
  }
}

export function readLocalUpstreamSites(storage?: DirectoryStorage): LocalUpstreamSite[] {
  return readUpstreamDirectory(storage).sites;
}

// 单独存放，站点密钥不进入应用设置备份或同步。
export function writeLocalUpstreamSite(
  site: LocalUpstreamSite,
  credential?: { value: string; remember: boolean; prefer?: boolean },
  storage: DirectoryStorage = localStorage,
): void {
  const address = upstreamAddressId(site.address);
  if (!address) throw new Error("站点地址无效");
  const directory = readUpstreamDirectory(storage);
  const previous = directory.sites.find((row) => row.address === address);
  let keys = previous?.keys ?? [];
  if (credential) {
    keys = credential.remember
      ? retainKey(keys, credential.value, undefined, credential.prefer ?? true)
      : keys.filter((row) => row.value !== credential.value.trim());
  }
  const sites = [
    { ...previous, ...site, address, keys },
    ...directory.sites.filter((row) => row.address !== address),
  ];
  const removed = directory.removed.filter((row) => row !== address);
  storage.setItem(storageKey, JSON.stringify({ sites, removed }));
}

export function removeLocalUpstreamSite(
  input: string,
  storage: DirectoryStorage = localStorage,
): boolean {
  const address = upstreamAddressId(input);
  if (!address || upstreamDirectory.official.some((site) => site.address === address)) return false;
  const directory = readUpstreamDirectory(storage);
  const sites = directory.sites.filter((row) => row.address !== address);
  const removed = [...new Set([...directory.removed, address])];
  storage.setItem(storageKey, JSON.stringify({ sites, removed }));
  return true;
}
