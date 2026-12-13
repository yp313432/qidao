import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { AlarmClock, CalendarHeart, ChevronRight, ListChecks, RotateCcw, Timer, type LucideIcon } from "lucide-react";
import { GlassDirectoryEntry } from "@/components/play/glass-directory-entry";
import { SceneBackdrop } from "@/components/shell/background-layer";
import { PlayHeader } from "@/components/views/play-header";
import { countdown, sortDates } from "@/lib/days";
import { isSolid } from "@/lib/material";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";

type YearEntry = {
  to: "/play/days" | "/play/todo" | "/play/tools/alarms" | "/play/tools/tasks";
  title: string;
  desc: string;
  icon: LucideIcon;
};

export function ToolsView() {
  const [turn, setTurn] = useState(0);
  const settings = useApp((s) => s.settings);
  const dates = useApp((s) => s.dates);
  const todos = useApp((s) => s.todos);
  const reminders = useApp((s) => s.reminders);
  const tasks = useApp((s) => s.tasks);
  const solid = isSolid(settings);

  const openTodos = todos.filter((todo) => !todo.done).length;
  const next = sortDates(dates)[0];
  const date = next ? countdown(next.at, next.yearly) : null;
  const onReminders = reminders.filter((reminder) => !reminder.done).length;
  const onTasks = tasks.filter((task) => task.enabled).length;

  const calendar: YearEntry = {
    to: "/play/days",
    title: "重要日子",
    desc: next && date ? `${date.label} · ${next.title}` : "还没记日子",
    icon: CalendarHeart,
  };
  const entries: YearEntry[] = [
    {
      to: "/play/todo",
      title: "待办",
      desc: openTodos > 0 ? `${openTodos} 件没做` : todos.length > 0 ? "都做完了" : "还没有待办",
      icon: ListChecks,
    },
    {
      to: "/play/tools/alarms",
      title: "闹钟",
      desc: reminders.length > 0 ? `${onReminders} 个开着` : "还没设过",
      icon: AlarmClock,
    },
    {
      to: "/play/tools/tasks",
      title: "定时任务",
      desc: tasks.length > 0 ? `${onTasks} 个开着` : "还没设过",
      icon: Timer,
    },
  ];

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", solid && "paper-directory year-directory")}>
      {!solid && <SceneBackdrop image={settings.diaryImage} />}
      <PlayHeader
        title="岁序"
        extra={solid && settings.motion !== "off" ? (
          <button type="button" className="secondary-replay" onClick={() => setTurn((value) => value + 1)}>
            <RotateCcw size={15} aria-hidden="true" />
            重播翻页
          </button>
        ) : undefined}
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-above-nav">
        {!solid && (
          <>
            <p className="directory-caption text-center text-[10px] tracking-[0.28em] text-subtle uppercase">
              Our small days
            </p>
            <p className="mt-2 px-2 text-center text-[12px] leading-5 text-muted">
              在 Yisle 上，过我们的小日子。
            </p>
          </>
        )}

        {solid ? (
          <div className="year-open-book">
            <div className="year-book-pages">
              <Link to={calendar.to} className="year-book-date k-press">
                <span className="year-date-top">
                  <span>{calendar.title}</span>
                  {date && <time dateTime={new Date(date.nextAt).toISOString()}>{new Date(date.nextAt).toLocaleDateString("zh-CN")}</time>}
                </span>
                <span className="year-date-body">
                  <strong>{next?.title ?? calendar.desc}</strong>
                  {date && <span className="year-date-count">{date.label}</span>}
                </span>
              </Link>
              <ul className="year-rows">
                {entries.map((entry) => (
                  <li key={entry.to}><YearPaperLink entry={entry} /></li>
                ))}
              </ul>
            </div>
            <span className="year-book-binder" aria-hidden="true"><i /><i /><i /><i /><i /></span>
            <span key={turn} className="year-turn-leaf" aria-hidden="true" data-motion-replay={turn > 0 ? "" : undefined} />
          </div>
        ) : (
          <ul className="mt-4 space-y-2.5">
            {[calendar, ...entries].map(({ to, title, desc, icon }) => (
              <GlassDirectoryEntry key={to} to={to} title={title} hint={desc} icon={icon} />
            ))}
          </ul>
        )}

        {!solid && (
          <p className="directory-caption mt-10 text-center text-[10px] tracking-[0.28em] text-subtle uppercase">
            One thing at a time
          </p>
        )}
      </div>
    </div>
  );
}

function YearPaperLink({ entry }: { entry: YearEntry }) {
  const { icon: Icon, to, title, desc } = entry;
  return (
    <Link to={to} className="year-link k-press">
      <span className="year-link__icon">
        <Icon className="size-5" strokeWidth={1.6} aria-hidden="true" />
      </span>
      <span className="year-link__title">{title}</span>
      <span className="year-link__status" title={desc}>{desc}</span>
      <ChevronRight className="size-4" aria-hidden="true" />
    </Link>
  );
}
