import { kvGetJSON, kvSetJSON } from "@/lib/data/local-kv";
import { cancelNative, scheduleNative } from "@/lib/notify";
import type { ScheduledTask } from "@/lib/types";

/**
 * Hand user-scheduled reminders to Android. Notification text contains no prompt
 * or model output. Tapping opens the App, where the task can then run.
 */
/** 字符串 id → 稳定正整数（原生通知只认数字），跟 `actions.ts` / `reminder-daemon` 同一套 */
function hashId(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) % 2147483000;
  return h || 1;
}

const MARK_KEY = "qidao:task-notified";
const QUIET_FROM = 23;
const QUIET_TO = 7;

function readMarked(): number[] {
  const ids = kvGetJSON<unknown>(MARK_KEY, []);
  return Array.isArray(ids) ? ids.filter((id): id is number => typeof id === "number") : [];
}

/**
 * 同步一次（幂等）：把"该响的任务"排进系统，把"不再需要的"撤掉。
 *
 * @returns 真的排上了几条（网页版恒为 0）
 */
export async function syncTaskNotifications(tasks: ScheduledTask[]): Promise<number> {
  const now = Date.now();
  const want: { id: number; task: ScheduledTask }[] = [];

  for (const t of tasks) {
    if (!t.enabled) continue;
    if (!t.time && !t.at) continue;
    if (t.at && t.at <= now) continue; // 一次性且已过期：不用排（补发由前台 tick 判断）
    if (t.time) {
      const [h, m] = t.time.split(":").map(Number);
      if (!Number.isFinite(h) || !Number.isFinite(m)) continue;
      if (h! >= QUIET_FROM || h! < QUIET_TO) continue;
    } else if (t.at) {
      const h = new Date(t.at).getHours();
      if (h >= QUIET_FROM || h < QUIET_TO) continue;
    }
    want.push({ id: hashId(t.id), task: t });
  }

  const wantIds = want.map((w) => w.id);
  const old = readMarked();
  for (const id of old) {
    if (!wantIds.includes(id)) await cancelNative(id);
  }

  let ok = 0;
  for (const w of want) {
    const t = w.task;
    /** 通知上**不摊任务原文**：锁屏上的字是给别人看的，只说到"有事"为止 */
    const body = "定时任务已到点，打开栖岛执行。";
    if (t.time) {
      const [h, m] = t.time.split(":").map(Number);
      const done = await scheduleNative({
        id: w.id,
        title: "Yisle",
        body,
        daily: { hour: h!, minute: m! },
        sound: true,
      });
      if (done) ok += 1;
    } else if (t.at) {
      const done = await scheduleNative({
        id: w.id,
        title: "Yisle",
        body,
        at: new Date(t.at),
        sound: true,
      });
      if (done) ok += 1;
    }
  }
  kvSetJSON(MARK_KEY, wantIds);
  return ok;
}
