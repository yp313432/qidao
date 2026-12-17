const REFUSED_HINT =
  /(没找到|没有|没说|没内容|没什么|没给|不能空着|得有|都得有|还是空的|是空的|读不出来|只能在浏览器|不会交给模型|^需要一个|失败)/;

function jsonOutcome(text: string): { ok?: unknown; summary?: unknown } | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const data = JSON.parse(text.slice(start, end + 1)) as unknown;
    if (!data || typeof data !== "object") return null;
    return data as { ok?: unknown; summary?: unknown };
  } catch {
    return null;
  }
}

function saysFailed(text: string): boolean {
  return jsonOutcome(text)?.ok === false;
}

/** 那一行回话给人看的部分：JSON 回执取 `summary`（人话），别把整串字段甩到界面上 */
export function refusalDetail(text: string): string {
  const data = jsonOutcome(text);
  const summary = typeof data?.summary === "string" ? data.summary.trim() : "";
  if (!summary) return text;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  /** 前缀（"按你的授权直接执行："之类）留着 —— 它解释了这一步是怎么跑起来的 */
  return `${text.slice(0, start)}${summary}${text.slice(end + 1)}`;
}

export function looksRefused(message: string): boolean {
  const text = (message ?? "").trim();
  if (!text) return false;
  /** ① 结构化：结果自己是 `ok:false`（感知那类 JSON 回执）—— 跟长度无关 */
  if (saysFailed(text) || /^(?:按你的授权直接执行：|这个动作不用授权，直接执行：)?未执行：/.test(text)) return true;
  /**
   * ② **闸门自己报的失败/超时**（`lib/gate-run.ts` 那两句）—— 也跟长度无关。
   *
   * 为什么单列这一条：那两句可能**长于 48 字**（里面接着原生报错原文），
   * 只靠下面"短句才查措辞"那条会漏判 —— 漏了界面上就是
   * `✅ 执行时报错了（这次失败）：…`（图标和内容自相矛盾）。
   * 真机踩过"动作全挂着"之后补的（见 `verify-gate-stuck.mjs`）。
   */
  if (/(执行时报错了|秒没有结果)/.test(text)) return true;
  /** ③ 原来那条：只在**短句**上按措辞判（长报告里出现"没"字很正常，别误伤） */
  if (text.length > 48) return false;
  return REFUSED_HINT.test(text);
}

