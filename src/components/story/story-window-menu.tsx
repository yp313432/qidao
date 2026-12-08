import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, ChevronRight, Pencil, Plus } from "lucide-react";
import { useDismissable } from "@/lib/dismiss-stack";
import { materialOf } from "@/lib/material";
import { latestStoryChapter, storyWindowName } from "@/lib/story";
import { useApp } from "@/lib/store";
import type { Conversation, Story } from "@/lib/types";
import { cn } from "@/lib/utils";

export function StoryWindowMenu({ story, conversation, onSettings, onNew }: {
  story: Story;
  conversation: Conversation;
  onSettings: () => void;
  onNew: () => void;
}) {
  const conversations = useApp((state) => state.conversations);
  const setActive = useApp((state) => state.setActive);
  const liquid = useApp((state) => materialOf(state.settings) === "liquid");
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; title: string }>();
  const windows = new Map<string | undefined, Conversation[]>();
  for (const chat of conversations) {
    if (chat.storyId !== story.id || chat.incognito) continue;
    const id = chat.storyWindow?.id;
    const chapters = windows.get(id);
    if (chapters) chapters.push(chat);
    else windows.set(id, [chat]);
  }
  const rows = [...windows].sort(([left], [right]) => Number(left !== undefined) - Number(right !== undefined));
  const windowTitle = storyWindowName(windows.get(conversation.storyWindow?.id) ?? [conversation]);
  function changeOpen(next: boolean) {
    if (!next) setRenaming(undefined);
    setOpen(next);
  }
  useDismissable(open, () => renaming ? setRenaming(undefined) : changeOpen(false));

  return <Popover.Root open={open} onOpenChange={changeOpen}>
    <Popover.Trigger type="button" aria-label={`${story.title}，剧本窗口`}
      className="flex min-h-11 min-w-0 flex-1 items-center gap-1 text-left text-sm font-medium">
      <span className="min-w-0 truncate">{story.title}<span className="text-xs text-muted"> · {windowTitle}</span></span>
      <ChevronDown size={14} strokeWidth={1.8} className="shrink-0" />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content sideOffset={7} collisionPadding={12} align="start"
        className={cn("story-window-menu z-[185] w-[min(19rem,calc(100vw-1.5rem))] rounded-2xl border border-line p-3 text-fg shadow-xl",
          liquid ? "lq-dialog [--lq-dialog-radius:1rem]" : "bg-elevated")}>
        <h2 className="px-1 pb-2 pt-0.5 text-sm font-semibold">剧本窗口</h2>
        {renaming ? <form className="space-y-2 border-y border-line py-2" onSubmit={(event) => {
          event.preventDefault();
          if (!renaming.title.trim()) return;
          useApp.getState().renameChat(renaming.id, renaming.title);
          setRenaming(undefined);
        }}>
          <input aria-label="窗口名称" autoFocus maxLength={40} value={renaming.title}
            onChange={(event) => setRenaming({ ...renaming, title: event.target.value })}
            className="min-h-10 w-full rounded-xl border border-line bg-chip px-3 text-sm" />
          <div className="flex justify-end gap-2 text-sm">
            <button type="button" className="min-h-10 px-2" onClick={() => setRenaming(undefined)}>取消</button>
            <button type="submit" className="min-h-10 rounded-xl bg-chip px-3" disabled={!renaming.title.trim()}>保存</button>
          </div>
        </form> : <div className="max-h-[min(46dvh,23rem)] divide-y divide-line overflow-y-auto overscroll-contain border-y border-line">
          {rows.map(([windowId, chats]) => {
            const latest = latestStoryChapter(chats);
            if (!latest) return null;
            const title = storyWindowName(chats);
            const selected = windowId === conversation.storyWindow?.id;
            return <div key={windowId ?? "main"} className="flex min-h-11 items-center">
              <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-1 text-left text-sm"
                onClick={() => { if (!selected) setActive(latest.id); changeOpen(false); }}>
                <span className="min-w-0 flex-1 truncate">{title}</span>
                {selected && <span className="shrink-0 text-xs text-accent">当前</span>}
                <ChevronRight size={15} strokeWidth={1.6} className="shrink-0 text-muted" />
              </button>
              <button type="button" className="grid size-11 shrink-0 place-items-center text-muted"
                aria-label={`重命名窗口 ${title}`} onClick={() => setRenaming({ id: latest.id, title })}>
                <Pencil size={15} strokeWidth={1.6} />
              </button>
            </div>;
          })}
        </div>}
        <div className="mt-2 grid grid-cols-2 divide-x divide-line text-sm">
          <button type="button" className="flex min-h-10 items-center justify-center gap-1"
            onClick={() => { changeOpen(false); onNew(); }}><Plus size={16} />开启剧情</button>
          <button type="button" className="min-h-10" onClick={() => { changeOpen(false); onSettings(); }}>剧本设置</button>
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
