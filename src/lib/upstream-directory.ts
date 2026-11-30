export type UpstreamSite = { name: string; address: string };
export type LocalUpstreamSite = UpstreamSite & {
  custom?: boolean;
  key?: string;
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
    site("Anthropic · Claude 兼容接口", "api.anthropic.com/v1"),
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

export function readLocalUpstreamSites(storage?: DirectoryStorage): LocalUpstreamSite[] {
  try {
    const rows: unknown = JSON.parse((storage ?? localStorage).getItem(storageKey) ?? "[]");
    return Array.isArray(rows)
      ? rows.filter(
          (row) =>
            row &&
            typeof row.name === "string" &&
            typeof row.address === "string" &&
            normalizeUpstreamAddress(row.address) === row.address,
        )
      : [];
  } catch {
    return [];
  }
}

// 单独存放，站点密钥不进入应用设置备份或同步。
export function writeLocalUpstreamSite(
  site: LocalUpstreamSite,
  storage: DirectoryStorage = localStorage,
): void {
  const rows = readLocalUpstreamSites(storage).filter((row) => row.address !== site.address);
  storage.setItem(storageKey, JSON.stringify([site, ...rows]));
}
