import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { uid } from "@/lib/utils";
import type { WorldEntry } from "@/lib/types";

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
        <textarea aria-label="条目正文" placeholder="设定内容" className={input} value={entry.content} maxLength={5000}
          onChange={(event) => patch(entry.id, { content: event.target.value })} />
        <label className="flex items-center gap-2 text-xs">
          <input className="accent-accent" type="checkbox" checked={entry.enabled} onChange={(event) => patch(entry.id, { enabled: event.target.checked })} />启用条目
        </label>
        <label className="flex items-center gap-2 text-xs">注入方式
          <select value={entry.position} className="rounded-lg bg-chip px-2 py-1.5" onChange={(event) =>
            patch(entry.id, { position: event.target.value === "tail" ? "tail" : "system" })}>
            <option value="system">每轮都带</option><option value="tail">匹配关键词才带</option>
          </select>
        </label>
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
