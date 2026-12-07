import { isSystemWake } from "@/lib/wake-schedule";
import { useState } from "react";
import { AlarmClock, Plus, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { PromptDialog } from "@/components/shared/prompt-dialog";
import { resolveAiName } from "@/lib/branding";
import { timedTaskSignature, useCloudAutonomy } from "@/lib/cloud-autonomy";
import { useApp } from "@/lib/store";
import { useActivity } from "@/lib/use-activity";
import { useScrollMemory } from "@/lib/ux";
import { cn } from "@/lib/utils";

export function TasksView() {
  useActivity("在看定时任务");
  const scrollRef = useScrollMemory("tasks");
  const tasks = useApp((s) => s.tasks).filter((task) => !isSystemWake(task));
  const addTask = useApp((s) => s.addTask);
  const removeTask = useApp((s) => s.removeTask);
  const toggleTask = useApp((s) => s.toggleTask);
  const updateTask = useApp((s) => s.updateTask);
  const aiName = useApp((s) => resolveAiName(s.settings.aiName));
  const target = useApp((s) => s.conversations.find((c) => c.id === s.activeId && !c.incognito && !c.storyId));
  const { connection, status, timed, error } = useCloudAutonomy();
  const cloudReady = Boolean(connection?.enabled && status?.timedTasks);

  const [adding, setAdding] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [time, setTime] = useState("08:00");
  const [onCloud, setOnCloud] = useState(false);
  const [once, setOnce] = useState(false);
  const [inputError, setInputError] = useState("");
  /** 改时间走 App 内弹层（用户 m11475："把 app 里所有的安卓原生弹层都找出来做好适配"） */
  const [timeEdit, setTimeEdit] = useState<null | { id: string; value: string }>(null);

  const today = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  })();

  function add() {
    if (!prompt.trim()) return;
    const parts = /^(\d{1,2}):([0-5]\d)$/.exec(time.trim());
    if (!parts || Number(parts[1]) > 23) {
      setInputError("时间请用 24 小时格式，例如 08:00。");
      return;
    }
    if (onCloud && (!cloudReady || !target || prompt.trim().length > 1200)) {
      setInputError("云端任务需要普通对话和已连通的 Worker，内容最多 1200 字。");
      return;
    }
    const normalized = `${parts[1].padStart(2, "0")}:${parts[2]}`;
    const next = new Date();
    next.setHours(Number(parts[1]), Number(parts[2]), 0, 0);
    if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
    const single = onCloud && once;
    addTask({ prompt, time: single ? undefined : normalized, at: single ? next.getTime() : undefined,
      notify: !onCloud, cloudConversationId: onCloud ? target?.id : undefined });
    setPrompt("");
    setInputError("");
    setOnce(false);
    setAdding(false);
  }

  return (
    <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-above-nav">
      <PageHeader
        title="定时任务"
        right={
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            aria-label="加一个"
            className="k-add-action"
          >
            <Plus className={cn("size-5 transition-transform", adding && "rotate-45")} strokeWidth={1.7} />
          </button>
        }
      />

      <section className="px-4">
        <div className="rounded-3xl border border-line bg-surface px-4 py-3.5">
          <p className="text-[13px] leading-5">
            到点让<span className="text-fg">{aiName}</span>自己开口说一句 —— 不是死板的提醒文案，
            是他按你的交代现想的话。
          </p>
          <p className="mt-2 text-[11px] leading-4 text-subtle">
            手机任务到点发提醒，打开 Yisle 后可补执行。
          </p>
          <p className="mt-2 text-[11px] leading-4 text-subtle">
            {cloudReady
              ? "云端任务到点生成消息，打开 Yisle 后同步到指定对话。"
              : "在「主动与通知」里连接并开启云端自主活动，即可设置云端任务。"}
          </p>
        </div>
      </section>

      {adding && (
        <section className="mt-3 px-4">
          <div className="rounded-3xl border border-line bg-surface px-4 py-3.5">
            <p className="mb-2 text-[12px] text-muted">让他做什么（自由描述）</p>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={2}
              placeholder="比如：跟我说句早安，顺便提一下今天该做的事"
              className="w-full resize-none rounded-2xl bg-chip px-3 py-2.5 text-[13px] leading-5 outline-none"
            />
            <div className="mt-2 flex items-center gap-2">
              <span className="text-[12px] text-muted">{onCloud && once ? "下次" : "每天"}</span>
              <input
                value={time}
                onChange={(e) => setTime(e.target.value)}
                placeholder="08:00"
                className="h-10 w-24 rounded-2xl bg-chip px-3 text-center text-[13px] outline-none"
              />
              <button
                type="button"
                onClick={add}
                disabled={!prompt.trim()}
                className="ml-auto h-10 shrink-0 rounded-2xl bg-ink px-4 text-[13px] font-medium text-ink-fg disabled:opacity-40"
              >
                设好
              </button>
            </div>
            {cloudReady && target && <label className="mt-3 flex items-center gap-2 text-[12px] text-muted">
              <input type="checkbox" checked={onCloud} onChange={(e) => setOnCloud(e.target.checked)} />
              云端按时发消息
            </label>}
            {onCloud && <label className="mt-2 flex items-center gap-2 text-[12px] text-muted">
              <input type="checkbox" checked={once} onChange={(e) => setOnce(e.target.checked)} />
              只执行一次
            </label>}
            {cloudReady && !target && <p className="mt-2 text-[12px] text-subtle">先打开一个普通对话，再设云端任务。</p>}
            {inputError && <p className="mt-2 text-[12px] text-subtle" role="status">{inputError}</p>}
          </div>
        </section>
      )}

      <section className="mt-4 space-y-2.5 px-4">
        {tasks.length === 0 ? (
          <p className="py-12 text-center text-[13px] leading-6 text-muted">
            还没有定时任务。
            {"\n"}你可以直接跟他说「每天早上八点跟我说句早安」，他会自己设好。
          </p>
        ) : (
          tasks.map((t) => {
            const info = timed[t.id];
            const cloudState = !t.enabled ? "已暂停" : !cloudReady ? "等待连接云端" :
              !status?.enabled || !status.configured ? "等待上游" :
              info?.signature !== timedTaskSignature(t) ? "待同步" :
              info.last?.result === "failed" ? "上次生成失败" :
              info.next === null ? (info.last?.result === "saved" ? "已生成" : "已过期") : "已同步";
            return (
            <article key={t.id} className="rounded-3xl border border-line bg-surface px-4 py-3.5">
              <div className="flex items-start gap-2.5">
                <AlarmClock
                  className={cn("mt-0.5 size-4 shrink-0", t.enabled ? "text-accent" : "text-subtle")}
                  strokeWidth={1.7}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] leading-6">{t.prompt}</p>
                  <p className="mt-1 text-[11px] text-subtle">
                    {t.at
                      ? `一次性 · ${new Date(t.at).toLocaleString("zh-CN", { hour12: false })}`
                      : `每天 ${t.time ?? "08:00"}`}
                    {t.lastRunDay === today && " · 今天已经说过"}
                    {t.cloudConversationId && ` · 云端${cloudState}`}
                  </p>
                  {t.cloudConversationId && t.enabled && cloudState === "待同步" && error &&
                    <p className="mt-1 text-[11px] text-subtle">{error}</p>}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleTask(t.id)}
                      className={cn(
                        "rounded-full px-2.5 py-1 text-[11px]",
                        t.enabled ? "bg-accent text-accent-fg" : "bg-chip text-muted",
                      )}
                    >
                      {t.enabled ? "开着" : "已关"}
                    </button>
                    {!t.cloudConversationId && cloudReady && target && t.prompt.trim() && t.prompt.trim().length <= 1200 && (
                      <button type="button" onClick={() => updateTask(t.id, { cloudConversationId: target.id })}
                        className="rounded-full bg-chip px-2.5 py-1 text-[11px] text-muted">
                        改为云端发消息
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setTimeEdit({ id: t.id, value: t.time ?? "08:00" })}
                      className="rounded-full bg-chip px-2.5 py-1 text-[11px] text-muted"
                    >
                      改时间
                    </button>
                    <button
                      type="button"
                      onClick={() => removeTask(t.id)}
                      aria-label="删掉"
                      className="flex items-center gap-1 rounded-full bg-chip px-2.5 py-1 text-[11px] text-muted"
                    >
                      <Trash2 className="size-3" />
                      删除
                    </button>
                  </div>
                </div>
              </div>
            </article>
            );
          })
        )}
      </section>

      <PromptDialog
        open={timeEdit !== null}
        title="改成每天几点"
        hint="24 小时制，比如 07:30"
        defaultValue={timeEdit?.value ?? "08:00"}
        placeholder="HH:MM"
        confirmText="保存"
        onCancel={() => setTimeEdit(null)}
        onConfirm={(next) => {
          const id = timeEdit?.id;
          setTimeEdit(null);
          if (!id) return;
          const v = next.trim();
          const parts = /^(\d{1,2}):([0-5]\d)$/.exec(v);
          if (parts && Number(parts[1]) <= 23) updateTask(id, { time: v, at: undefined });
        }}
      />
    </div>
  );
}
