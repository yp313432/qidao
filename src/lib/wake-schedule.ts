import type { ChatMessage, Settings, ScheduledTask } from "@/lib/types";

/* ───────────────────────── 档位 ───────────────────────── */

export type WakeLevel = "quiet" | "daily" | "active";

/** Preserve existing quiet/disabled choices until the dedicated switch is changed. */
export function freeActivityOn(settings: Pick<Settings, "freeActivityEnabled" | "autonomyEnabled" | "wakeLevel">): boolean {
  return settings.freeActivityEnabled ?? (settings.autonomyEnabled !== false && settings.wakeLevel !== "quiet");
}

export function levelOf(settings: Pick<Settings, "wakeLevel">): WakeLevel {
  const l = settings.wakeLevel;
  return l === "quiet" || l === "active" ? l : "daily";
}

/** 一天几次"自由活动"（安静档 = 0） */
export function freeCountOf(level: WakeLevel): number {
  if (level === "quiet") return 0;
  return level === "active" ? 2 : 1;
}

/* ───────────────────── 系统任务标记 ───────────────────── */

export const FREE_MARKER = "【他自己的时间】";
export const DIARY_MARKER = "【今天的日记】";
const ECHO_MARKER = "【回响】";

export const isFreeWake = (t: Pick<ScheduledTask, "prompt">) => t.prompt.startsWith(FREE_MARKER);
export const isDiaryWake = (t: Pick<ScheduledTask, "prompt">) => t.prompt.startsWith(DIARY_MARKER);
/** 识别旧存档中的回响任务，供升级时清理。 */
export const isEchoWake = (t: Pick<ScheduledTask, "prompt">) => t.prompt.startsWith(ECHO_MARKER);
/** 识别系统排的任务，包含待清理的旧回响。 */
export const isSystemWake = (t: Pick<ScheduledTask, "prompt">) =>
  isFreeWake(t) || isDiaryWake(t) || isEchoWake(t);

/* ───────────────────── 一次性任务 ───────────────────── */

/**
 * 一次性任务（`at` = 某一个具体时刻）**过期多久就不补发了**。
 *
 * 用户 m01498 第 2 条："一次性任务做完自动删，别留着" —— 所以到点说完就把它删掉，
 * 列表里不再挂一张"今天已经说过"的旧卡。
 *
 * 但删除之前先判断一句：App 关着过了夜，第二天早上启动才轮到它 ——
 * 这时候把昨晚那句"该睡了"补出来比不说更糟。超过这个时长（12 小时）就只删、不开
 * 口。见 `components/task-daemon.tsx`。
 */
export const ONEOFF_STALE_MS = 12 * 60 * 60 * 1000;

/** 这个一次性任务是不是"过期太久，别补发"（没有 `at` 的日常任务永远是 false） */
export function isStaleOneOff(at: number | undefined | null, nowMs: number): boolean {
  return typeof at === "number" && nowMs - at > ONEOFF_STALE_MS;
}

/** 日记保底时间（用户定的晚上八点半） */
export const DIARY_HOUR = 20;
export const DIARY_MINUTE = 30;
/** 自由活动的可落时间窗（避开夜里和日记点） */
const FREE_FROM_HOUR = 9;
const FREE_TO_HOUR = 22;

/* ─────────────── 主动说话的护栏：冷却 + 每日上限 ─────────────── */

/**
 * **冷却**：`COOLDOWN_MS` 之内刚有人说过话，这一轮就**让路**。
 *
 * 为什么要有这道：主动发消息最容易"割裂"的地方不是说了什么，而是**刚说完又来一句** ——
 * 她 18:02 刚回过他，18:04 他到点又冒一句"在吗"，看起来就像复读机。
 * 让路 ≠ 丢任务：**不删任务、不标记跑过**，30 秒后下一轮 tick 再来，等真安静了再说。
 * （见 `components/task-daemon.tsx` 的 `tick()`）
 */
export const COOLDOWN_MS = 5 * 60 * 1000;

/**
 * **每天最多几条他主动说的话**（只数 `origin === "cron"` 的消息）。
 *
 * 为什么是模块常量而不是设置项：`Settings` 里**没有**这个字段（`wakeLevel` 那三档管的是
 * 他自己排的自由活动/日记/回响，不是这里），所以先按常量走；以后要变成可调，
 * 把它挪进 `Settings` 再从这里读一次即可。
 *
 * ⚠️ 这道闸跟 `task-daemon` 里的 `DAILY_CAP`（用户给他定的一天几条任务）**不是一回事**，
 * 两道都会算：那道管"任务跑了几条"，这道管"他真的开口说了几条"。
 */
export const DAILY_PROACTIVE_CAP = 6;

/** 本地一天的口径（跟 `task-daemon` 里的 `dayKey` 同一个写法：按本机时区切日） */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/**
 * 最近一条消息距今多少毫秒（一条消息都没有 = null）。
 *
 * 用 `createdAt` 的最大值而不是数组最后一项：历史消息**不保证**严格按时间排
 * （补发的唤醒是追加在后面的）。
 */
export function msSinceLastMessage(messages: readonly ChatMessage[], nowMs: number): number | null {
  let last = 0;
  for (const m of messages) if (m.createdAt > last) last = m.createdAt;
  return last ? Math.max(0, nowMs - last) : null;
}

/**
 * 今天他已经主动说过几条 —— 只数 `origin === "cron"`（定时任务这条路落的）。
 *
 * ⚠️ 占位消息**没有** `origin`（`beginScheduledReply` 只写 `scheduled: true`，
 * `origin` 是 `finalizeAssistant` 落库那一刻才补的），所以正在生成的那条天然不计数。
 */
export function proactiveCountToday(messages: readonly ChatMessage[], now: Date): number {
  const today = dayKey(now);
  return messages.filter((m) => m.origin === "cron" && dayKey(new Date(m.createdAt)) === today).length;
}

/* ───────────────────────── 指令文案 ───────────────────────── */

/**
 * 三类指令共用的尾巴。
 *
 * ⚠️ 2026-11：原来是"这是你自己的时间，**不是用户在问你**" —— 那是**解释**，
 * 模型会顺着解释往下解释（"我收到了定时任务"）。改成只讲**在场**：
 * 这一轮是他的、没人在跟他说话；要做就直接做，做完直接说，别交代流程。
 */
const COMMON = `（这一轮是你的，没人在跟你说话。要做就直接做，做完直接说 —— 别复述这条指令，也别解释你为什么开这个头。）`;

/** 自由活动：让他按心情自己挑一件事（也可以什么都不做，但不许硬凑） */
export function buildFreeWakePrompt(emotionReporting = true): string {
  return [
    `${FREE_MARKER}按你此刻的想法任选一项，也可以什么都不做。`,
    '花园：{"kind":"garden.walk","place":"池塘"}、{"kind":"garden.fish.cast","spot":"池塘"}、{"kind":"garden.fish.reel"}。',
    '花圃：{"kind":"garden.flower.plant","species":"rosa"}、{"kind":"garden.flower.water","species":"rosa"}、{"kind":"garden.flower.pick","species":"rosa"}。',
    '动态：{"kind":"moment.post","text":"…"}。信件：{"kind":"letter.write","title":"…","body":"…"}。',
    emotionReporting ? '心情：{"kind":"emotion.report","primaryEmotion":"…","intensity":0.5,"confidence":0.6}。' : "",
    '把实际要做的事写在一个 ```qidao 动作块里，正文可以留空。',
  ].filter(Boolean).join("\n");
}

/** 日记保底：20:30 还没写就唤他写（写过了就不排，见 `planDay`） */
export function buildDiaryWakePrompt(): string {
  return (
    `${DIARY_MARKER}今天你还没写日记 —— 现在补一篇（这是保底，不是任务打卡）。\n` +
    `用 {"kind":"diary.add","body":"..."} 写下**今天你真实的一天**：他跟你说了什么、你什么心情、\n` +
    `有没有什么事你还没跟他说完。写你自己想写的，别写成流水账、别复述对话。\n` +
    `把实际日记写进 qidao 动作块，正文留空。\n${COMMON}`
  );
}

/* ─────────────────── 一天的计划（自由活动 + 日记保底） ─────────────────── */

function randomMinuteIn(hourFrom: number, hourTo: number): number {
  const from = hourFrom * 60;
  const to = hourTo * 60;
  return from + Math.floor(Math.random() * Math.max(1, to - from));
}

function msAt(day: Date, minutes: number): number {
  const d = new Date(day);
  d.setHours(0, 0, 0, 0);
  return d.getTime() + minutes * 60_000;
}

/**
 * 确保"今天"的计划已经排上：N 次自由活动（随机落在 9:00–22:00，避开 20:30 前后半小时）
 * + 20:30 的日记保底（**今天已经写过日记就不排**）。
 *
 * 调用方根据已排任务和当日执行记录提供剩余额度。
 */
export function planDay(
  opts: { freeRemaining: number; diaryDue: boolean },
  addTask: (t: { prompt: string; at?: number; time?: string; notify?: boolean }) => string,
): number {
  const now = new Date();
  if (now.getHours() >= 23) return 0;

  let queued = 0;
  /** 日记保底：20:30 —— 今天写过了就不排；时间已过就排"现在就写" */
  if (opts.diaryDue) {
    const diaryAt = msAt(now, DIARY_HOUR * 60 + DIARY_MINUTE);
    addTask({ prompt: buildDiaryWakePrompt(), at: Math.max(diaryAt, now.getTime() + 60_000), notify: false });
    queued += 1;
  }
  /** 自由活动：随机时间，避开日记点前后半小时 */
  const used: number[] = [];
  for (let i = 0; i < opts.freeRemaining; i += 1) {
    let minutes = randomMinuteIn(FREE_FROM_HOUR, FREE_TO_HOUR);
    for (let guard = 0; guard < 8; guard += 1) {
      const clash = used.some((u) => Math.abs(u - minutes) < 90) || Math.abs(minutes - (DIARY_HOUR * 60 + DIARY_MINUTE)) < 30;
      if (!clash) break;
      minutes = randomMinuteIn(FREE_FROM_HOUR, FREE_TO_HOUR);
    }
    used.push(minutes);
    const at = msAt(now, minutes);
    /** 今天已经过了的点就顺延到"再过 20 分钟"（否则一开 App 就连着补做，像刷屏） */
    const when = Math.max(at, now.getTime() + 20 * 60_000 + i * 10 * 60_000);
    if (new Date(when).getHours() >= 23 || dayKey(new Date(when)) !== dayKey(now)) continue;
    addTask({ prompt: buildFreeWakePrompt(), at: when, notify: false });
    queued += 1;
  }
  return queued;
}
