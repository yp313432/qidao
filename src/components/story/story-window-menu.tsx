import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { useDismissable } from "@/lib/dismiss-stack";
import { latestStoryChapter } from "@/lib/story";
import { useApp } from "@/lib/store";
import type { Conversation, Story } from "@/lib/types";

export function StoryWindowMenu({ story, conversation, onSettings, onNew }: {
  story: Story;
  conversation: Conversation;
  onSettings: () => void;
  onNew: () => void;
}) {
  const conversations = useApp((state) => state.conversations);
  const setActive = useApp((state) => state.setActive);
  const [open, setOpen] = useState(false);
  const windows = new Map<string | undefined, Conversation[]>();
  for (const chat of conversations) {
    if (chat.storyId !== story.id || chat.incognito) continue;
    const id = chat.storyWindow?.id;
    const chapters = windows.get(id);
    if (chapters) chapters.push(chat);
    else windows.set(id, [chat]);
  }
  const rows = [...windows].sort(([left], [right]) => Number(left !== undefined) - Number(right !== undefined));
  useDismissable(open, () => setOpen(false));

  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger type="button" aria-label={`${story.title}，剧本窗口`}
      className="flex min-h-11 min-w-0 flex-1 items-center gap-1 text-left text-sm font-medium">
      <span className="min-w-0 truncate">{story.title}<span className="text-xs text-muted"> · {conversation.storyWindow?.title ?? "主线"}</span></span>
      <ChevronDown size={14} strokeWidth={1.8} className="shrink-0" />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content sideOffset={7} collisionPadding={12} align="start"
        className="story-window-menu z-[185] w-[min(19rem,calc(100vw-1.5rem))] rounded-2xl border border-line bg-elevated p-3 text-fg shadow-xl">
        <h2 className="px-1 pb-2 pt-0.5 text-sm font-semibold">剧本窗口</h2>
        <div className="max-h-[min(46dvh,23rem)] divide-y divide-line overflow-y-auto overscroll-contain border-y border-line">
          {rows.map(([windowId, chats]) => {
            const latest = latestStoryChapter(chats);
            if (!latest) return null;
            const selected = windowId === conversation.storyWindow?.id;
            return <button key={windowId ?? "main"} type="button"
              className="flex min-h-11 w-full items-center gap-2 px-1 text-left text-sm"
              onClick={() => { if (!selected) setActive(latest.id); setOpen(false); }}>
              <span className="min-w-0 flex-1 truncate">{latest.storyWindow?.title ?? "主线"}</span>
              {selected && <span className="shrink-0 text-xs text-accent">当前</span>}
              <ChevronRight size={15} strokeWidth={1.6} className="shrink-0 text-muted" />
            </button>;
          })}
        </div>
        <div className="mt-2 grid grid-cols-2 divide-x divide-line text-sm">
          <button type="button" className="flex min-h-10 items-center justify-center gap-1"
            onClick={() => { setOpen(false); onNew(); }}><Plus size={16} />新建窗口</button>
          <button type="button" className="min-h-10" onClick={() => { setOpen(false); onSettings(); }}>剧本设置</button>
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
