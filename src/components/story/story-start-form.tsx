import { useState } from "react";
import { ArrowRight, BookOpen, GitBranch, Sparkles } from "lucide-react";
import { KButton } from "@/components/ui-kit";
import { cn } from "@/lib/utils";

export type StoryStart = "continue" | "branch" | "fresh";

const choices = [
  { id: "continue", label: "续下一章", hint: "同一条剧情，带上前情摘要和最近原文。", Icon: BookOpen },
  { id: "branch", label: "从当前剧情分支", hint: "带上当前前情，往后各自发展。", Icon: GitBranch },
  { id: "fresh", label: "用新设定开场", hint: "沿用人物和世界书，从空白剧情开始。", Icon: Sparkles },
] as const;

const field = "w-full rounded-xl border border-line bg-chip px-3 py-2 text-sm text-fg outline-none focus:border-accent";

export function StoryStartForm({ currentSource, latestSource, onCreate }: {
  currentSource?: string;
  latestSource?: string;
  onCreate: (start: StoryStart, title: string, opening: string) => void;
}) {
  const [start, setStart] = useState<StoryStart>(latestSource ? "continue" : "fresh");
  const [title, setTitle] = useState("");
  const [opening, setOpening] = useState("");
  const source = start === "continue" ? latestSource : start === "branch" ? currentSource : undefined;
  const valid = start === "continue" ? Boolean(source) : Boolean(title.trim() && (start === "fresh" || source));

  return <form className="space-y-3" onSubmit={(event) => {
    event.preventDefault();
    if (valid) onCreate(start, title.trim(), opening.trim());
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
    {start === "fresh" && <label className="block space-y-1 text-xs text-muted">
      <span>开场设定</span>
      <textarea className={cn(field, "min-h-16 resize-y")} value={opening} maxLength={3000}
        onChange={(event) => setOpening(event.target.value)} placeholder="留空则用剧本的开场设定" />
    </label>}
    <KButton type="submit" variant="primary" disabled={!valid} className="w-full">
      {start === "continue" ? "续下一章" : "创建并进入"}
    </KButton>
  </form>;
}
