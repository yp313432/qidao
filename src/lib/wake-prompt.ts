import { proactiveEvent } from "@/lib/proactive";

/**
 * 三种写法都算"沉默"（模型偶尔会自己换花样：自闭合、方括号、带空格）。
 * `/i` 是因为它有时写成 `<Silent>`；`g` 让同一句里出现两次也能洗净。
 */
const SILENT_RE = /<\s*silent\s*\/?\s*>|\[\s*silent\s*\]/gi;

/**
 * 读正文里的"沉默"。
 *
 * 返回的 `text` **已经把标记洗掉**（标记永远不该显示给用户）：
 *   · 只剩标记 / 本来就是空 → `silent: true` —— 这一轮不说，占位消息撤掉
 *   · 标记之外还有正文（他先说了一句、又顺手补个标记）→ `silent: false`，正文照发
 */
export function readSilent(raw: string): { silent: boolean; text: string } {
  const text = String(raw ?? "").replace(SILENT_RE, "").trim();
  return { silent: !text, text };
}

/** 「42 分钟」这种给人看的时间差（不把毫秒数丢给模型） */
function gapText(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} 小时`;
  return `${Math.round(hours / 24)} 天`;
}

/**
 * 「这次醒来的由头」写得很轻 —— 一句"你本来想…"，不是一条命令。
 *
 * 自由活动与每日日记的触发原因含动作 JSON 示例，需要保留全文。
 * 用户自己定的提醒（"问问她吃饭了没"）本来就很短，太长反而像任务书，取前 120 字。
 */

export type ProactiveEnv = {
  /** 此刻（环境事实里的"现在 18:04"） */
  now: Date;
  /** 上一条消息距今多少毫秒（一个消息都没有 = null，那就不写这一句） */
  msSinceLast: number | null;
  /** 她最后说的那句（调用方不要把占位消息算进来） */
  lastUser?: string;
  /** 他最后说的那句 —— 用来提醒"这句她还没接" */
  lastAssistant?: string;
  /** 他最近动过手的回执（`actionFeedback` 的产物），可能为空 */
  actions?: string;
  /** 这次醒来的由头（`due.prompt`） */
  intent?: string;
  /** 触发原因是否需要保留动作说明 */
  intentKeepFull?: boolean;
  /** 她的名字（取不到就叫"她"） */
  displayName?: string;
};

/**
 * **这一轮的注入内容**：只讲事实 + 允许沉默，不下命令。
 *
 * 跟以前那条指令的区别（用户原话："模型进执行任务模式，很割裂"）：
 *   · 以前："【定时任务 · 用户此刻不在场】…请你主动说一句话：…（这是你自己按时醒来的）"
 *     → 这是在**交代一个任务**，他于是回"我收到了定时任务"
 *   · 现在：几点、隔了多久、上一句谁说的、"这一轮是你的" —— 这是**在场**，
 *     他接的是话，不是指令
 *
 * ⚠️ 末尾那两句禁词/禁时间是给**输出**定的：不许把机制（定时/唤醒/系统）和钟点
 * 讲给她听 —— 那是上一版最刺眼的地方。
 */
export function buildProactiveInstruction(env: ProactiveEnv): string {
  const hh = String(env.now.getHours()).padStart(2, "0");
  const mm = String(env.now.getMinutes()).padStart(2, "0");
  return proactiveEvent({
    timeText: `${hh}:${mm}`,
    elapsedText: env.msSinceLast == null ? undefined : gapText(env.msSinceLast),
    who: env.displayName,
    lastUser: env.lastUser,
    lastAssistant: env.lastAssistant,
    actions: env.actions,
    intent: env.intent,
    intentKeepFull: env.intentKeepFull,
  });
}
