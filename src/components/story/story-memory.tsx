import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { PromptDialog } from "@/components/shared/prompt-dialog";
import { useApp } from "@/lib/store";
import type { Story } from "@/lib/types";

export function StoryMemoryLibrary({ story }: { story: Story }) {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ id?: string; content: string }>();
  const [removing, setRemoving] = useState<string>();
  const available = story.memories.filter((memory) => memory.status === "active" && memory.content.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-above-nav">
    <PageHeader title={`${story.title} · 记忆库`} right={<button type="button" aria-label="添加剧情记忆"
      className="k-add-action" onClick={() => setEditing({ content: "" })}><Plus size={18} /></button>} />
    <div className="space-y-2 px-4 pt-2">
      <input aria-label="搜索剧情记忆" placeholder="搜索剧情记忆" value={query} onChange={(event) => setQuery(event.target.value)}
        className="min-h-10 w-full rounded-xl border border-line bg-chip px-3 text-sm outline-none" />
      {!available.length && <p className="py-10 text-center text-sm text-muted">{query ? "没有匹配的记忆" : "这本剧还没有记忆。"}</p>}
      {available.map((memory) => <article key={memory.id} className="rounded-2xl border border-line bg-surface p-3 text-sm">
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
    </div>
    <PromptDialog open={Boolean(editing)} defaultValue={editing?.content} title={editing?.id ? "编辑剧情记忆" : "添加剧情记忆"}
      placeholder="需要记住的情节、约定或线索" onCancel={() => setEditing(undefined)}
      onConfirm={(value) => {
        const text = value.trim();
        if (editing?.id && text) useApp.setState((state) => ({ stories: state.stories.map((item) => item.id === story.id
          ? { ...item, memories: item.memories.map((record) => record.id === editing.id
            ? { ...record, content: text.slice(0, 500), updatedAt: Date.now(), source: undefined } : record) } : item) }));
        else if (text) useApp.getState().addStoryMemory(story.id, text.slice(0, 500));
        setEditing(undefined);
      }} />
  </section>;
}
