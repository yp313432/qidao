import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useApp } from "@/lib/store";
import type { Story } from "@/lib/types";

export function StoryMemoryLibrary({ story, windowId }: { story: Story; windowId?: string }) {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ id?: string; content: string }>();
  const [removing, setRemoving] = useState<string>();
  const available = story.memories.filter((memory) => memory.storyWindowId === windowId && memory.status === "active"
    && memory.content.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="space-y-3">
    <div className="flex items-center gap-2">
      <input aria-label="搜索剧情记忆" placeholder="搜索剧情记忆" value={query} onChange={(event) => setQuery(event.target.value)}
        className="min-h-10 min-w-0 flex-1 rounded-xl border border-line bg-chip px-3 text-sm outline-none" />
      <button type="button" aria-label="添加剧情记忆" className="k-add-action" onClick={() => setEditing({ content: "" })}><Plus size={18} /></button>
    </div>
    {editing && <form className="space-y-2 rounded-2xl border border-line p-3" onSubmit={(event) => {
      event.preventDefault();
      const text = editing.content.trim();
      if (!text) return;
      if (editing.id) useApp.setState((state) => ({ stories: state.stories.map((item) => item.id === story.id
        ? { ...item, memories: item.memories.map((record) => record.id === editing.id
          ? { ...record, content: text, updatedAt: Date.now(), source: undefined } : record) } : item) }));
      else useApp.getState().addStoryMemory(story.id, text, undefined, windowId);
      setEditing(undefined);
    }}>
      <textarea aria-label={editing.id ? "编辑剧情记忆" : "剧情记忆内容"} className="min-h-20 w-full rounded-xl bg-chip p-2 text-sm"
        value={editing.content} maxLength={500} placeholder="需要记住的情节、约定或线索"
        onChange={(event) => setEditing({ ...editing, content: event.target.value })} />
      <div className="flex justify-end gap-3 text-sm">
        <button type="button" className="min-h-9 text-muted" onClick={() => setEditing(undefined)}>取消</button>
        <button type="submit" className="min-h-9 rounded-xl bg-chip px-3" disabled={!editing.content.trim()}>保存记忆</button>
      </div>
    </form>}
    {!available.length && <p className="py-8 text-center text-sm text-muted">{query ? "没有匹配的记忆" : "这个窗口还没有记忆。"}</p>}
    {available.map((memory) => <article key={memory.id} className="rounded-2xl border border-line bg-[var(--k-surface)] p-3 text-sm">
      <p className="whitespace-pre-wrap break-words leading-6">{memory.content}</p>
      <div className="mt-1 flex gap-3 text-xs text-muted">
        <button type="button" className="inline-flex min-h-9 items-center gap-1"
          onClick={() => setEditing({ id: memory.id, content: memory.content })}><Pencil size={13} />编辑</button>
        <button type="button" className="inline-flex min-h-9 items-center gap-1" onClick={() => {
          if (removing !== memory.id) { setRemoving(memory.id); return; }
          useApp.setState((state) => ({ stories: state.stories.map((item) => item.id === story.id
            ? { ...item, memories: item.memories.filter((record) => record.id !== memory.id) } : item) }));
          setRemoving(undefined);
        }}><Trash2 size={13} />{removing === memory.id ? "确认删除" : "删除"}</button>
      </div>
    </article>)}
  </section>;
}
