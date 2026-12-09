import { useState } from "react";
import { ArrowRight, BookOpen, GitBranch, Sparkles } from "lucide-react";
import { KButton } from "@/components/ui-kit";
import type { StoryRole } from "@/lib/types";
import { cn } from "@/lib/utils";

export type StoryStart = "continue" | "branch" | "fresh";

const choices = [
  { id: "continue", label: "续下一章", hint: "同一条剧情，带上前情摘要和最近原文。", Icon: BookOpen },
  { id: "branch", label: "从当前剧情分支", hint: "选角色带上相关前情，另起一条剧情。", Icon: GitBranch },
  { id: "fresh", label: "用新设定开场", hint: "选角色并沿用世界书，从空白剧情开始。", Icon: Sparkles },
] as const;

const field = "w-full rounded-xl border border-line bg-chip px-3 py-2 text-sm text-fg outline-none focus:border-accent";

export function StoryStartForm({ currentSource, latestSource, cast, initialRoleIds, onCreate }: {
  currentSource?: string;
  latestSource?: string;
  cast: StoryRole[];
  initialRoleIds: string[];
  onCreate: (start: StoryStart, title: string, opening: string, roleIds: string[]) => void;
}) {
  const [start, setStart] = useState<StoryStart>(latestSource ? "continue" : "fresh");
  const [title, setTitle] = useState("");
  const [openings, setOpenings] = useState({ branch: "", fresh: "" });
  const [selected, setSelected] = useState(initialRoleIds);
  const roleIds = cast.filter((role) => selected.includes(role.id)).map((role) => role.id);
  const source = start === "continue" ? latestSource : start === "branch" ? currentSource : undefined;
  const valid = start === "continue" ? Boolean(source) : Boolean(title.trim() && roleIds.length && (start === "fresh" || source));

  return <form className="space-y-3" onSubmit={(event) => {
    event.preventDefault();
    if (valid) onCreate(start, title.trim(), start === "continue" ? "" : openings[start].trim(), roleIds);
  }}>
    <fieldset className="space-y-1.5">
      <legend className="sr-only">从哪里开始</legend>
      {choices.map(({ id, label, hint, Icon }) => {
        const disabled = (id === "continue" && !latestSource) || (id === "branch" && !currentSource);
        return <label key={id} className={cn(
          "flex min-h-14 cursor-pointer items-center gap-2.5 rounded-xl border border-line px-3 py-2",
          start === id && "border-accent bg-chip", disabled && "cursor-default opacity-55",
        )}>
          <Icon size={17} strokeWidth={1.7} className="shrink-0 text-accent" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{label}</span>
            <span className="mt-0.5 block text-xs leading-4 text-muted" id={`story-start-${id}-hint`}>{hint}</span>
          </span>
          <input aria-label={label} aria-describedby={`story-start-${id}-hint`} type="radio" name="story-start"
            className="size-4 shrink-0 accent-accent" checked={start === id} onChange={() => setStart(id)} disabled={disabled} />
        </label>;
      })}
    </fieldset>
    {source && <p className="flex min-w-0 items-center gap-1.5 px-1 text-xs text-muted">
      <ArrowRight size={13} className="shrink-0" aria-hidden="true" />
      <span className="truncate">前情来自 {source}</span>
    </p>}
    {start !== "continue" && <label className="block space-y-1 text-xs text-muted">
      <span>窗口名称</span>
      <input className={cn(field, "min-h-10")} value={title} maxLength={40} onChange={(event) => setTitle(event.target.value)} />
    </label>}
    {start !== "continue" && <fieldset className="space-y-2">
      <legend className="pb-1 text-xs font-medium text-muted">本窗口出场角色</legend>
      <div className="flex flex-wrap gap-2">
        {cast.map((role) => <label key={role.id} className={cn(
          "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-line px-3 py-1.5 text-sm",
          roleIds.includes(role.id) && "border-accent bg-chip",
        )}>
          <input type="checkbox" className="size-4 shrink-0 accent-accent" checked={roleIds.includes(role.id)}
            onChange={(event) => {
              const checked = event.target.checked;
              setSelected((ids) => checked ? [...ids, role.id] : ids.filter((id) => id !== role.id));
            }} />
          <span className="break-words">{role.name}</span>
        </label>)}
      </div>
      {!roleIds.length && <p className="text-xs text-muted">至少选择一位主角。</p>}
    </fieldset>}
    {start !== "continue" && <label className="block space-y-1 text-xs text-muted">
      <span>{start === "branch" ? "分支走向（选填）" : "开场设定"}</span>
      <textarea className={cn(field, "min-h-16 resize-y")} value={openings[start]} maxLength={3000}
        onChange={(event) => setOpenings({ ...openings, [start]: event.target.value })}
        placeholder={start === "branch" ? "写下你想从哪里改变剧情" : "留空则用本剧本适用的开场设定"} />
    </label>}
    <KButton type="submit" variant="primary" disabled={!valid} className="w-full">
      {start === "continue" ? "续下一章" : "创建并进入"}
    </KButton>
  </form>;
}
