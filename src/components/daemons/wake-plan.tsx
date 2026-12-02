import { useEffect } from "react";
import { hasConfiguredChatUpstream } from "@/lib/chatgpt-plan";
import { useApp } from "@/lib/store";
import {
  dayKey,
  freeActivityOn,
  freeCountOf,
  isDiaryWake,
  isEchoWake,
  isFreeWake,
  isSystemWake,
  levelOf,
  planDay,
} from "@/lib/wake-schedule";

export function WakePlan() {
  const hydrated = useApp((s) => s.hydrated);
  const diary = useApp((s) => s.diary);
  const settings = useApp((s) => s.settings);

  useEffect(() => {
    if (!hydrated) return;

    const plan = () => {
      if (document.visibilityState !== "visible") return;
      const st = useApp.getState();
      const today = dayKey(new Date());
      const upstreamReady = hasConfiguredChatUpstream(st.settings);
      const level = levelOf(st.settings);
      const freeOn = freeActivityOn(st.settings);
      const diaryOn = st.settings.diaryReminders;
      const wroteToday = st.diary.some((entry) => entry.by === "ai" && dayKey(new Date(entry.createdAt)) === today);

      for (const task of st.tasks) {
        if (!isSystemWake(task)) continue;
        const stale = isEchoWake(task) || (task.lastRunDay ? task.lastRunDay !== today
          : !task.at || dayKey(new Date(task.at)) !== today);
        const disabled = !task.lastRunDay && (
          !upstreamReady ||
          (isFreeWake(task) && !freeOn) ||
          (isDiaryWake(task) && (!diaryOn || wroteToday))
        );
        if (stale || disabled) st.removeTask(task.id);
      }
      if (!upstreamReady) return;

      const tasks = useApp.getState().tasks;
      const freeLimit = level === "active" ? freeCountOf(level) : freeCountOf("daily");
      planDay({
        freeRemaining: freeOn ? freeLimit - tasks.filter(isFreeWake).length : 0,
        diaryDue: diaryOn && !wroteToday && !tasks.some(isDiaryWake),
      }, st.addTask);
    };

    plan();
    const timer = window.setInterval(plan, 60_000);
    document.addEventListener("visibilitychange", plan);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", plan);
    };
  }, [hydrated, diary, settings]);

  return null;
}
