import { keywords } from "./memory.ts";
import type { RecallableMemory } from "./recall";

// Keep these narrow. Broader associations (e.g. coffee and tea) belong
// in the reranker's candidate pool, never in an automatic direct match.
const concepts = [
  ["失眠", "睡不着", "难以入睡", "睡不进去", "无法入眠"],
  ["夜班", "通宵值班", "值大夜", "值夜", "大夜班", "上大夜"],
  ["疲惫", "好累", "累坏了", "累瘫", "精疲力尽", "筋疲力尽", "没力气", "精力耗尽"],
  ["焦虑", "心里发慌", "心里没底", "心里一紧", "忐忑不安"],
  ["想念", "好想你", "想你了", "挂念", "惦记", "思念"],
  ["参考文献", "引用资料", "文献引用", "参考资料", "参考书目"],
  ["开题报告", "开题材料", "开题书"],
  ["答辩", "论文口试", "毕业口试"],
  ["截止日期", "最后期限", "截止时间", "交稿日期", "ddl", "deadline"],
  ["图书馆", "借书的地方", "借书的那家馆"],
  ["不加糖", "不要放糖", "不要糖", "无糖", "去糖"],
  ["纪念日", "周年纪念", "在一起的日子"],
  ["生日", "出生日期", "破壳日"],
  ["壁纸", "背景图", "背景照片"],
  ["卡顿", "掉帧", "不流畅", "一卡一卡"],
  ["闪退", "应用崩溃", "突然退出"],
  ["安装包", "apk", "安装文件"],
  ["耳机", "耳麦"],
  ["小名", "昵称", "绰号"],
  ["称呼", "怎么叫我", "叫我什么", "怎么称呼"],
];
const noise = new Set(
  "今天 昨天 明天 那个 这个 怎么 什么 现在 还有 多少 之前 以前 事情 那次 当时 后来 感觉 我们 记得 还记 你说 说过 是不 不是 了吗 怎么样 喜欢 想要 问问 可以 一下 真的 一起 知道 你还 一直 有点 时候 一个".split(
    " ",
  ),
);
const normalize = (s: string) => s.normalize("NFKC").toLowerCase().trim();
const tokens = (s: string) =>
  keywords(s).filter((w) => w.length >= 2 && !noise.has(w) && !/^\d+$/.test(w));
function encode(s: string) {
  const v = new Map<string, number>();
  for (const w of tokens(s)) v.set(w, 1);
  for (const [name, ...forms] of concepts) {
    if ([name, ...forms].some((w) => (/^[a-z]+$/.test(w) ? v.has(w) : s.includes(w))))
      v.set("#" + name, 2.6);
  }
  return v;
}
type Vector = ReturnType<typeof encode>;
const saved = new WeakMap<RecallableMemory, { text: string; vector: Vector }>();
function document(m: RecallableMemory) {
  const text = normalize([m.content, m.arc, ...(m.tags ?? [])].join(" "));
  const previous = saved.get(m);
  if (previous?.text === text) return previous.vector;
  const vector = encode(text);
  saved.set(m, { text, vector });
  return vector;
}

// Sparse TF-IDF cosine, computed only inside the caller's eligible scope.
// Names in quotes and full English identifiers must match as a unit.
export function localRanking(list: readonly RecallableMemory[], query: string) {
  const q = normalize(query);
  const v = encode(q);
  const focus = q
    .replace(/^(?:你还记得|还记得|说说|上次的|那个|之前的|关于)/, "")
    .replace(/(?:怎么样|怎么办|吗|呢|呀|啊|了|[？?！!。])+$/u, "");
  const specific = focus.length >= 2 && !noise.has(focus) && !/^\d+$/.test(focus);
  const names = [...q.matchAll(/[「“《"]([^」”》"\n]{2,24})[」”》"]/g)].map((m) => m[1]);
  const weights = new Map<string, number>();
  const docs = list.map(document);
  for (const d of docs) for (const w of d.keys()) weights.set(w, (weights.get(w) ?? 0) + 1);
  for (const [w, n] of weights) weights.set(w, 1 + Math.log((list.length + 1) / (n + 1)));
  const weight = (w: string) => weights.get(w) ?? 1;
  const length = (a: Vector) =>
    Math.sqrt([...a].reduce((n, [w, f]) => n + (weight(w) * f) ** 2, 0)) || 1;
  const qLength = length(v);
  const out = new Map<string, { score: number; reason: string }>();
  for (const [i, d] of docs.entries()) {
    const m = list[i];
    const text = saved.get(m)!.text;
    const entity = names.find((n) => (/^[a-z0-9]+$/.test(n) ? d.has(n) : text.includes(n)));
    const phrase = specific && /[\u4e00-\u9fff]/.test(focus) && text.includes(focus);
    const common = [...v.keys()].filter((w) => d.has(w));
    if (!entity && !phrase && !common.length) continue;
    const concept = common.find((w) => w.startsWith("#"));
    const exact = common.find((w) => w === q || /^[a-z][a-z0-9]{2,}$/.test(w));
    const dot = common.reduce((n, w) => n + weight(w) ** 2 * v.get(w)! * d.get(w)!, 0);
    const similarity = dot / (qLength * length(d));
    const reason = entity
      ? "专名"
      : concept
        ? "近义表达"
        : exact || phrase
          ? "关键词"
          : common.length >= 2 && similarity >= 0.22
            ? "多个关键词"
            : "";
    out.set(m.id, {
      score: similarity * 5 + (entity ? 5 : 0) + (concept ? 2 : 0) + (exact || phrase ? 1.5 : 0),
      reason,
    });
  }
  return out;
}
