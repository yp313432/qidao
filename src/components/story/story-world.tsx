import { ThemedChoice } from "@/components/shared/themed-choice";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { uid } from "@/lib/utils";
import { useApp } from "@/lib/store";
import type { StoryWorldBook, StoryWorldSelection as StoryWorldLink, WorldEntry } from "@/lib/types";
import { StoryTextField } from "./story-text-field";

const input = "w-full rounded-xl border border-line bg-chip px-3 py-2 text-sm outline-none focus:border-accent";

export function StoryWorldEditor({ entries, onChange }: { entries: WorldEntry[]; onChange: (next: WorldEntry[]) => void }) {
  const [removing, setRemoving] = useState<string>();
  const patch = (id: string, values: Partial<WorldEntry>) => onChange(entries.map((item) => item.id === id ? { ...item, ...values } : item));
  return <div className="space-y-2">
    {entries.map((entry, index) => <details key={entry.id} className="rounded-xl border border-line p-2.5">
      <summary className="cursor-pointer text-sm">{entry.title || `条目 ${index + 1}`}<span className="ml-2 text-xs text-muted">
        {entry.enabled ? entry.position === "system" ? "常驻" : "关键词触发" : "未启用"}
      </span></summary>
      <div className="mt-2 space-y-2">
        <input aria-label="条目名称" placeholder="条目名称" className={input} value={entry.title ?? ""} maxLength={80}
          onChange={(event) => patch(entry.id, { title: event.target.value })} />
        <StoryTextField label="条目正文" title={entry.title?.trim() || `条目 ${index + 1} · 正文`} placeholder="设定内容"
          rows={6} value={entry.content} maxLength={5000} onChange={(content) => patch(entry.id, { content })} />
        <label className="flex items-center gap-2 text-xs">
          <input className="accent-accent" type="checkbox" checked={entry.enabled} onChange={(event) => patch(entry.id, { enabled: event.target.checked })} />启用条目
        </label>
        <div className="flex items-center gap-2 text-xs">注入方式
          <ThemedChoice label="注入方式" value={entry.position === "tail" ? "tail" : "system"}
            options={[{ value: "system", label: "每轮都带" }, { value: "tail", label: "匹配关键词才带" }]}
            onChange={(position) => patch(entry.id, { position })} />
        </div>
        {entry.position === "tail" && <input aria-label="触发关键词" placeholder="关键词，用逗号分开" className={input}
          defaultValue={entry.keywords?.join("，")} maxLength={300}
          onBlur={(event) => patch(entry.id, { keywords: event.target.value.split(/[,，]/u).map((part) => part.trim()).filter(Boolean) })} />}
        <button type="button" className="inline-flex min-h-9 items-center gap-1 text-xs text-muted" onClick={() => {
          if (removing === entry.id) { onChange(entries.filter((item) => item.id !== entry.id)); setRemoving(undefined); }
          else setRemoving(entry.id);
        }}><Trash2 size={13} />{removing === entry.id ? "确定删除" : "删除条目"}</button>
      </div>
    </details>)}
    <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-chip px-3 text-sm"
      onClick={() => onChange([...entries, { id: uid("storyworld"), title: "", enabled: true, content: "", position: "system", createdAt: Date.now() }])}>
      <Plus size={16} />添加世界书条目
    </button>
  </div>;
}

export function SharedStoryWorldBooks() {
  const books = useApp((state) => state.storyWorldBooks);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [openedId, setOpenedId] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const patchBook = (id: string, patch: Partial<StoryWorldBook>) => useApp.setState((state) => ({
    storyWorldBooks: state.storyWorldBooks.map((book) => book.id === id ? { ...book, ...patch } : book),
  }));
  return <div className="space-y-3">
    {books.length === 0 && <p className="py-4 text-center text-sm text-muted">还没有公共世界书。</p>}
    {books.map((book) => <details key={book.id} open={openedId === book.id}
      onToggle={(event) => {
        if (event.currentTarget.open) setOpenedId(book.id);
        else setOpenedId((id) => id === book.id ? undefined : id);
      }} className="rounded-2xl border border-line p-3">
      <summary className="cursor-pointer break-words text-sm font-medium">{book.title.trim() || "未命名世界书"}
        <span className="ml-2 text-xs text-muted">{book.entries.length} 条</span>
      </summary>
      <div className="space-y-3 pt-3">
        <input aria-label="世界书名称" className={input} value={book.title} maxLength={60}
          onChange={(event) => patchBook(book.id, { title: event.target.value })} />
        <StoryWorldEditor entries={book.entries} onChange={(entries) => patchBook(book.id, { entries })} />
        <button type="button" className="min-h-9 px-1 text-xs text-muted" onClick={() => {
          if (removing !== book.id) { setRemoving(book.id); return; }
          useApp.setState((state) => ({
            storyWorldBooks: state.storyWorldBooks.filter((item) => item.id !== book.id),
            stories: state.stories.map((story) => ({
              ...story, worldSelection: story.worldSelection?.filter((link) => link.bookId !== book.id),
            })),
          }));
          setRemoving(undefined);
        }}>{removing === book.id ? "确认从所有剧本移除这本书" : "删除这本书"}</button>
      </div>
    </details>)}
    {adding ? <form className="flex gap-2" onSubmit={(event) => {
      event.preventDefault();
      if (!title.trim()) return;
      const id = uid("worldbook");
      useApp.setState((state) => ({ storyWorldBooks: [...state.storyWorldBooks, { id, title: title.trim(), entries: [] }] }));
      setTitle("");
      setAdding(false);
      setOpenedId(id);
    }}>
      <input aria-label="新世界书名称" className={input} value={title} onChange={(event) => setTitle(event.target.value)}
        placeholder="世界书名称" maxLength={60} autoFocus />
      <button className="shrink-0 rounded-xl bg-chip px-3 text-sm" type="submit" disabled={!title.trim()}>创建</button>
      <button className="shrink-0 px-1 text-sm text-muted" type="button" onClick={() => setAdding(false)}>取消</button>
    </form> : <button type="button" onClick={() => setAdding(true)} className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-chip px-3 text-sm">
      <Plus size={16} />新建世界书
    </button>}
  </div>;
}

export function StoryWorldSelection({ value, onChange, onManage }: {
  value: StoryWorldLink[];
  onChange: (value: StoryWorldLink[]) => void;
  onManage: () => void;
}) {
  const books = useApp((state) => state.storyWorldBooks);
  function setLink(bookId: string, link?: StoryWorldLink) {
    const existing = value.some((item) => item.bookId === bookId);
    onChange(existing ? value.flatMap((item) => item.bookId === bookId ? link ? [link] : [] : [item])
      : link ? [...value, link] : value);
  }
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <p className="text-xs text-muted">选择这个剧本要读的书和条目。</p>
      <button type="button" className="min-h-9 rounded-xl bg-chip px-3 text-sm" onClick={onManage}>管理公共世界书</button>
    </div>
    {!books.length && <p className="py-8 text-center text-sm text-muted">公共世界书里还没有条目。</p>}
    {books.map((book) => {
      const link = value.find((item) => item.bookId === book.id);
      const selectedIds = link?.entryIds ?? (link ? book.entries.map((entry) => entry.id) : []);
      return <section className="rounded-2xl border border-line px-3" key={book.id}>
        <label className="flex min-h-12 cursor-pointer items-center justify-between gap-2 text-sm">
          <span className="min-w-0 break-words font-medium">{book.title || "未命名世界书"}{link && <small className="ml-2 text-muted">
            {link.entryIds === undefined ? "全部" : `${book.entries.filter((entry) => selectedIds.includes(entry.id)).length} 条`}
          </small>}</span>
          <input type="checkbox" className="size-4 shrink-0 accent-accent" checked={!!link}
            onChange={(event) => setLink(book.id, event.target.checked ? { bookId: book.id } : undefined)} />
        </label>
        {link && book.entries.map((entry) => <label key={entry.id} className="flex min-h-10 cursor-pointer items-center gap-2 border-t border-line text-sm">
          <input type="checkbox" className="size-4 shrink-0 accent-accent" checked={selectedIds.includes(entry.id)} onChange={(event) => {
            const entryIds = event.target.checked ? [...selectedIds, entry.id] : selectedIds.filter((id) => id !== entry.id);
            setLink(book.id, { bookId: book.id, entryIds });
          }} />
          <span className="min-w-0 flex-1 truncate">{entry.title || entry.content || "未命名条目"}</span>
          {!entry.enabled && <small className="shrink-0 text-muted">总库已停用</small>}
        </label>)}
      </section>;
    })}
  </div>;
}
