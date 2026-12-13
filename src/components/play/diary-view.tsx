import { queueForegroundReaction } from "@/lib/awake";
import { useMemo, useState } from "react";
import { Check, ChevronDown, ChevronUp, Feather } from "lucide-react";
import { isSolid } from "@/lib/material";
import { useApp } from "@/lib/store";
import { MOOD_TERMS, moodDisplay } from "@/lib/emotion-lexicon";
import type { DiaryEntry } from "@/lib/types";
import { cn, formatClock, formatDay } from "@/lib/utils";

/**
 * 日记的心情也**跟星屿共用同一张新词表**（`lib/emotion-lexicon.ts`）。
 *
 * 旧的 11 维花瓣词表退休后（用户："就是那 11 个就不用了"），这里取的是新词表
 * **每组一个代表词**（13 个）—— 217 个词铺成按钮不是"换词表"，是重做界面，
 * 而用户明说不要新做界面。AI 上报侧不受影响（那是完整的 13 组 / 217 词）。
 */
const MOODS: { id: DiaryEntry["mood"]; label: string }[] = MOOD_TERMS.map((term) => ({
  id: term,
  label: term,
}));

/**
 * 每种心情一种纸色 —— 直接拿词表里的颜色调透明度，
 * 不再每种心情各写一套 Tailwind 渐变（改词表时不会漏）。
 */
function paperTint(id: string): string {
  const c = moodDisplay(id).color;
  const m = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(c);
  if (!m) return "transparent";
  return `linear-gradient(to bottom right, rgba(${m[1]},${m[2]},${m[3]},0.3), rgba(${m[1]},${m[2]},${m[3]},0.06))`;
}

const timelineDate = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "long",
  day: "numeric",
});

function clip(text: string, max: number): string {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/**
 * 日记按写下的时间倒序排列。
 *
 * **不限制一天一篇** —— 想写随时写，一条一个时间戳；上面显示连续天数，
 * 提醒「至少一天一篇」。纸上带日期和心情，点一张慢慢展开看全文。
 */
export function DiaryWall() {
  const solid = useApp((state) => isSolid(state.settings));
  const diary = useApp((s) => s.diary);
  const timeline = useMemo(() => [...diary].sort((a, b) => b.createdAt - a.createdAt), [diary]);
  const streak = useApp((s) => s.diaryStreak());
  const today = useApp((s) => s.todayDiary());
  // 默认心情取新词表里的「平静」（B 组的代表词）—— 不再是旧 id "reflect"
  const [mood, setMood] = useState<DiaryEntry["mood"]>(MOOD_TERMS[1] ?? "平静");
  const [body, setBody] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);

  function publish() {
    const t = body.trim();
    if (!t) return;
    const id = useApp.getState().addDiary(mood, t);
    queueForegroundReaction({ kind: "diary", id });
    setBody("");
    setWriting(false);
  }

  return (
    <div className={cn("space-y-3", solid && "pink-diary")}>
      {/* 连续天数：今天写了从今天算，没写就从昨天往回算 —— 所以今天没写也不立刻断 */}
      <div className={cn("flex items-center justify-between rounded-3xl border border-line bg-surface px-4 py-3", solid && "pink-diary-status")}>
        <div>
          <p className="text-[13px] font-medium">
            {today ? "今天写过了" : "今天还没写"}
            {streak > 1 ? ` · 连续 ${streak} 天` : ""}
          </p>
          <p className="mt-0.5 text-[11px] text-muted">
            想写随时写，一天可以写好几篇；至少给自己留一篇。
          </p>
        </div>
        <button
          type="button"
          onClick={() => setWriting((v) => !v)}
          aria-expanded={writing}
          className={solid ? "k-btn shrink-0" : "k-press shrink-0 rounded-full bg-chip px-3.5 py-2 text-xs font-medium text-accent"}
        >
          {solid && (writing ? <ChevronUp aria-hidden="true" /> : <Feather aria-hidden="true" />)}
          {writing ? "收起" : "写一张"}
        </button>
      </div>

      {/* 写一张：展开时才占地方 */}
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-500 ease-out",
          writing ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className={solid ? "pink-diary-collapse" : "overflow-hidden"} inert={solid && !writing}>
          <div className={solid ? "k-card pink-diary-writing" : "aster-card relative overflow-hidden rounded-3xl border border-line p-4"}>
            {!solid && <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-amber-100/40 via-transparent to-rose-100/20" />}
            <div className="relative">
              {solid && (
                <div className="pink-diary-write-head">
                  <div><h2>写一张</h2><time>{formatDay(Date.now())}</time></div>
                  <span className="k-tile"><Feather aria-hidden="true" /></span>
                </div>
              )}
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="心情">
                {MOODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMood(m.id)}
                    aria-pressed={mood === m.id}
                    className={solid ? "pink-diary-mood" : cn(
                      "rounded-full px-3 py-1.5 text-[12px] font-medium",
                      mood === m.id ? "bg-ink text-ink-fg" : "bg-chip",
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={3}
                placeholder="写给今天的纸页…"
                aria-label="日记正文"
                className={solid ? "pink-diary-lines" : "mt-3 w-full resize-none bg-transparent text-[15px] leading-6 outline-none placeholder:text-subtle"}
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={publish}
                  className={solid ? "k-btn k-btn--primary" : "rounded-full bg-ink px-4 py-2 text-sm text-ink-fg"}
                >
                  {solid && <Check aria-hidden="true" />}
                  贴上去
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {diary.length === 0 && !writing && (
        <p className="py-10 text-center text-sm text-muted">
          这一页还是空的 —— 他写过日记就会出现在这里；你也可以点右上角「写一张」自己贴一张。
        </p>
      )}

      {timeline.length > 0 && (
        <ol className="diary-timeline" aria-label="日记时间轴">
          {timeline.map((entry) => {
            const open = openId === entry.id;
            const contentId = `diary-content-${entry.id}`;
            const date = new Date(entry.createdAt);
            return (
              <li key={entry.id} className="diary-timeline__entry">
                <time className="diary-timeline__date" dateTime={date.toISOString()}>
                  {timelineDate.format(date)} · {formatClock(entry.createdAt)}
                </time>
                <article className="aster-card diary-timeline__card" data-open={open}>
                  <span className="diary-timeline__tint" style={{ backgroundImage: paperTint(entry.mood) }} />
                  <span className="diary-timeline__fold" aria-hidden="true" />
                  <button
                    type="button"
                    className="k-press diary-timeline__toggle"
                    aria-expanded={open}
                    aria-controls={contentId}
                    onClick={() => setOpenId(open ? null : entry.id)}
                  >
                    <span className="diary-timeline__header">
                      <span>{moodDisplay(entry.mood).label}</span>
                      <span className="diary-timeline__author">{entry.by === "ai" ? "他写的" : "我写的"}</span>
                      <ChevronDown size={16} className="diary-timeline__chevron" aria-hidden="true" />
                    </span>
                    <span className="diary-timeline__preview" aria-hidden={open}>
                      <span>{clip(entry.body, 90)}</span>
                    </span>
                  </button>
                  <div id={contentId} className="diary-timeline__body" inert={!open}>
                    <div>
                      <p>{entry.body}</p>
                      <button
                        type="button"
                        className="k-press diary-timeline__remove"
                        onClick={() => {
                          useApp.getState().deleteDiary(entry.id);
                          setOpenId(null);
                        }}
                      >
                        删除这张
                      </button>
                    </div>
                  </div>
                </article>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
