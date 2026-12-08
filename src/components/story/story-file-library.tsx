import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, FileCode2, Image, Pencil, Trash2, Upload } from "lucide-react";
import { FileButton } from "@/components/shared/file-button";
import { HtmlPageViewer } from "@/components/shared/file-preview";
import { KButton } from "@/components/ui-kit";
import { useDismissable } from "@/lib/dismiss-stack";
import { MAX_HTML_CHARS } from "@/lib/file-blocks";
import { readStoryFile, STORY_FILE_EXTENSIONS } from "@/lib/story-files";
import { useApp } from "@/lib/store";
import { pushToast } from "@/lib/toast";
import type { Story, StoryFile } from "@/lib/types";
import { uid } from "@/lib/utils";

const iconAction = "grid size-11 shrink-0 place-items-center rounded-full hover:bg-chip";
const field = "w-full rounded-xl border border-line bg-chip px-3 py-2 text-sm text-fg outline-none focus:border-accent";

function StoryImage({ file }: { file: StoryFile }) {
  const url = useMemo(() => file.kind === "svg" ? "data:image/svg+xml," + encodeURIComponent(file.source) : file.source, [file.kind, file.source]);
  return <div className="grid min-h-52 place-items-center rounded-2xl border border-line">
    <img src={url} alt={file.title} className="max-h-[58dvh] max-w-full object-contain" />
  </div>;
}

export function StoryFileLibrary({ story }: { story: Story }) {
  const update = useApp((state) => state.updateStoryFiles);
  const [preview, setPreview] = useState<string>();
  const [edit, setEdit] = useState<StoryFile>();
  const [remove, setRemove] = useState<string>();
  const [busy, setBusy] = useState(false);
  const files = story.files ?? [];
  const opened = files.find((file) => file.id === preview);
  useEffect(() => { if (!story.files) update(story.id); }, [story.id, story.files, update]);
  function back() { setPreview(undefined); setEdit(undefined); setRemove(undefined); }
  useDismissable(Boolean(opened || edit || remove), back);

  async function importFiles(picked: File[], replacing?: string) {
    setBusy(true);
    const items: StoryFile[] = [];
    const errors: string[] = [];
    for (const file of picked) {
      try {
        items.push({ ...await readStoryFile(file), id: uid("storyfile"), updatedAt: Date.now() });
      } catch (error) {
        errors.push(error instanceof Error ? error.message : "读取失败");
      }
    }
    if (replacing && items[0]) {
      const item = items[0];
      setEdit((draft) => draft?.id === replacing ? { ...draft, kind: item.kind, source: item.source } : draft);
    } else if (items.length) {
      update(story.id, (previous) => [...items, ...previous]);
    }
    setBusy(false);
    if (errors.length) pushToast(items.length ? `已导入 ${items.length} 个，${errors.length} 个失败` : errors[0]);
  }

  if (edit || opened) {
    return <section className="space-y-3">
      <button type="button" className="inline-flex min-h-11 items-center gap-2 text-sm" onClick={back}><ArrowLeft size={17} />返回文件库</button>
      {edit ? <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        const title = edit.title.trim();
        if (!title || !edit.source.trim()) return;
        update(story.id, (previous) => previous.map((file) => file.id === edit.id
          ? { ...edit, title, updatedAt: Date.now() } : file));
        back();
      }}>
        <label className="block space-y-1 text-sm"><span>文件名</span>
          <input aria-label="文件名" className={field} value={edit.title} maxLength={80} onChange={(event) => setEdit({ ...edit, title: event.target.value })} />
        </label>
        {edit.kind !== "image" && <label className="block space-y-1 text-sm"><span>源码</span>
          <textarea aria-label="源码" className={field + " min-h-64 resize-y font-mono"} value={edit.source} maxLength={MAX_HTML_CHARS}
            spellCheck={false} onChange={(event) => setEdit({ ...edit, source: event.target.value })} />
        </label>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FileButton accept={STORY_FILE_EXTENSIONS} ariaLabel="替换文件" disabled={busy}
            onPick={(picked) => void importFiles(picked, edit.id)}>
            <span className="k-btn">替换文件</span>
          </FileButton>
          <KButton type="submit" variant="primary" disabled={busy || !edit.title.trim() || !edit.source.trim()}>保存修改</KButton>
        </div>
      </form> : opened?.kind === "html" ? <div className="flex h-[64dvh] min-h-52 flex-col overflow-hidden rounded-2xl border border-line">
        <HtmlPageViewer source={opened.source} title={opened.title} allowSaveToApp={false}
          heading={<h3 className="mr-auto min-w-0 truncate px-2 text-sm font-medium">{opened.title}</h3>} />
      </div> : opened && <StoryImage file={opened} />}
    </section>;
  }

  return <section className="space-y-3">
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0 truncate text-sm text-muted">{story.title}</span>
      <FileButton accept={STORY_FILE_EXTENSIONS} multiple ariaLabel="导入文件" disabled={busy}
        onPick={(picked) => void importFiles(picked)}>
        <span className="k-btn"><Upload size={17} />{busy ? "正在导入…" : "导入文件"}</span>
      </FileButton>
    </div>
    {!files.length && <p className="py-8 text-center text-sm text-muted">生成的网页会出现在这里，也可以导入 HTML 或动画文件。</p>}
    <ul className="divide-y divide-line">
      {files.map((file) => <li key={file.id} className="py-1.5">
        <div className="flex items-center">
          <button type="button" className="flex min-h-12 min-w-0 flex-1 items-center gap-3 text-left" onClick={() => { setRemove(undefined); setPreview(file.id); }}>
            {file.kind === "html" ? <FileCode2 size={20} className="shrink-0 text-accent" /> : <Image size={20} className="shrink-0 text-accent" />}
            <span className="min-w-0 truncate text-sm font-medium">{file.title}</span>
          </button>
          <button type="button" className={iconAction} aria-label={`编辑 ${file.title}`} onClick={() => { setRemove(undefined); setEdit(file); }}><Pencil size={16} /></button>
          <button type="button" className={iconAction} aria-label={`删除 ${file.title}`} onClick={() => setRemove(file.id)}><Trash2 size={16} /></button>
        </div>
        {remove === file.id && <div className="flex flex-wrap items-center justify-end gap-2 pb-2">
          <KButton onClick={back}>取消</KButton>
          <KButton variant="primary" onClick={() => {
            update(story.id, (previous) => previous.filter((entry) => entry.id !== file.id));
            back();
          }}>确认删除文件</KButton>
        </div>}
      </li>)}
    </ul>
  </section>;
}
