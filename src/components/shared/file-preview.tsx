import { useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Code2, Download, FileText, RotateCcw, X } from "lucide-react";
import { type ExportFormat, exportFilename } from "@/lib/document-export";
import { downloadFile } from "@/lib/download-file";
import { useDismissable } from "@/lib/dismiss-stack";
import { MAX_HTML_CHARS } from "@/lib/file-blocks";
import { pushToast } from "@/lib/toast";

const control = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl bg-chip px-2.5 text-xs text-fg hover:bg-surface";
const previewCsp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'";

function previewDocument(source: string) {
  const prefix = `<meta http-equiv="Content-Security-Policy" content="${previewCsp}"><meta name="referrer" content="no-referrer">`;
  const doctype = /^\s*<!doctype html[^>]*>/i;
  // Enforce the policy before the page has a chance to execute any markup.
  return "<!doctype html>" + prefix + source.replace(doctype, "");
}

export function HtmlPreviewButton({ source, title = "网页预览" }: { source: string; title?: string }) {
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const [view, setView] = useState<"preview" | "source">("preview");
  const frame = useMemo(() => open ? previewDocument(source) : "", [open, source]);
  useDismissable(open, () => setOpen(false));

  async function save() {
    try {
      await downloadFile(exportFilename(title, "html"), new Blob([source], { type: "text/html" }));
    } catch {
      pushToast("保存网页失败");
    }
  }

  if (!source.trim() || source.length > MAX_HTML_CHARS) return null;
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { setOpen(next); if (next) setView("preview"); }}>
      <Dialog.Trigger asChild>
        <button type="button" className={control} onPointerDown={(event) => event.stopPropagation()}>
          <Code2 className="size-4" aria-hidden="true" />预览网页
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[200] bg-black/50" />
        <Dialog.Content
          className="fixed inset-x-2 inset-y-[max(0.5rem,env(safe-area-inset-top))] z-[201] mx-auto flex max-w-5xl flex-col overflow-hidden rounded-2xl border border-line bg-surface text-fg shadow-lg sm:inset-x-6 sm:inset-y-7"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line px-2 py-2">
            <Dialog.Title className="mr-auto min-w-0 max-w-full truncate px-1 text-sm font-medium">{title}</Dialog.Title>
            <Dialog.Description className="sr-only">在独立区域显示网页，可查看源码和重新运行。</Dialog.Description>
            <button type="button" className={control} aria-pressed={view === "source"} onClick={() => setView(view === "preview" ? "source" : "preview")}>
              {view === "preview" ? "源码" : "预览"}
            </button>
            <button type="button" className={control} aria-label="重新运行" title="重新运行" onClick={() => { setView("preview"); setVersion(version + 1); }}>
              <RotateCcw className="size-4" aria-hidden="true" />
            </button>
            <button type="button" className={control} aria-label="保存 HTML" title="保存 HTML" onClick={() => void save()}>
              <Download className="size-4" aria-hidden="true" />
            </button>
            <Dialog.Close className={control} aria-label="关闭预览">
              <X className="size-4" aria-hidden="true" />
            </Dialog.Close>
          </div>
          {view === "preview"
            ? <iframe key={version} srcDoc={frame} sandbox="allow-scripts" referrerPolicy="no-referrer" title={title} className="min-h-0 w-full flex-1 border-0 bg-white" />
            : <pre className="min-h-0 flex-1 overflow-auto p-4 text-xs"><code>{source}</code></pre>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function DocumentExportButtons({ title, body }: { title: string; body: string }) {
  const [busy, setBusy] = useState<ExportFormat>();
  const active = useRef(false);
  async function save(format: ExportFormat) {
    if (active.current) return;
    active.current = true;
    setBusy(format);
    try {
      const { exportDocument } = await import("@/lib/document-export");
      const blob = await exportDocument(title, body, format);
      await downloadFile(exportFilename(title, format), blob);
    } catch {
      pushToast(`${format === "docx" ? "Word" : "PDF"} 导出失败，请重试`);
    } finally {
      active.current = false;
      setBusy(undefined);
    }
  }

  return (
    <div className="flex flex-wrap gap-1.5" onPointerDown={(event) => event.stopPropagation()}>
      {(["docx", "pdf"] as const).map((format) => (
        <button type="button" className={control} key={format} disabled={Boolean(busy)}
          onClick={(event) => { event.stopPropagation(); void save(format); }}>
          <Download className="size-3.5" aria-hidden="true" />
          {busy === format ? "生成中…" : format === "docx" ? "保存 Word" : "保存 PDF"}
        </button>
      ))}
    </div>
  );
}

export function GeneratedDocument({ title, body }: { title: string; body: string }) {
  return (
    <section className="space-y-2 rounded-2xl border border-line bg-surface px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-sm font-medium"><FileText className="size-4 shrink-0" aria-hidden="true" />{title}</p>
      <DocumentExportButtons title={title} body={body} />
      <details onPointerDown={(event) => event.stopPropagation()}>
        <summary className="cursor-pointer text-xs text-muted">查看正文</summary>
        <p className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-sm">{body}</p>
      </details>
    </section>
  );
}
