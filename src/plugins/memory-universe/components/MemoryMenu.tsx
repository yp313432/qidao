import { KButton } from "@/components/ui-kit";
import { useDismissable } from "@/lib/dismiss-stack";
import { useRef, useState, useEffect } from "react";
import { Ellipsis, Download, Upload, BookOpen, Database, X } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { FileButton } from "@/components/shared/file-button";
import { useApp } from "@/lib/store";
import { uid } from "@/lib/utils";
import { modeOf } from "@/lib/awareness";
import { isLive } from "@/lib/memory";
import { checkOrigin } from "@/lib/memory-turn";
import { planImport, exportRecords } from "@/lib/memory-transfer";
import { bounded, loadRemote, providers } from "@/lib/recall-provider";
import { indexedCount, vectorIndex } from "@/lib/remote-recall";
import { downloadFile } from "@/lib/download-file";

function records() {
  const { memories, conversations } = useApp.getState();
  return memories.filter((m) => isLive(m) && checkOrigin(conversations, m.origin));
}
function enabled() {
  return (
    useApp.getState().settings.recallEnabled !== false &&
    modeOf("memory") !== "deny" &&
    loadRemote().enabled
  );
}
export function MemoryMenu({ onBack }: { onBack?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useDismissable(open, () => dialog.current?.close());
  const job = useRef<AbortController | null>(null);
  const navigate = useNavigate();
  const [note, tell] = useState("");
  const [preview, show] = useState<ReturnType<typeof planImport>>();
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const base = useRef(useApp.getState().memories);
  useEffect(() => () => job.current?.abort(), []);
  function clear() {
    job.current?.abort();
    job.current = null;
    setBusy(false);
    show(undefined);
    tell("");
    setExporting(false);
    setShowSettings(false);
  }
  async function run(fn: (signal: AbortSignal) => Promise<void>) {
    const ac = new AbortController();
    job.current = ac;
    setBusy(true);
    try {
      await fn(ac.signal);
    } catch (e) {
      if (!ac.signal.aborted) tell(e instanceof Error ? e.message : "操作失败");
    } finally {
      if (job.current === ac) {
        job.current = null;
        setBusy(false);
      }
    }
  }
  async function read(file: File, signal: AbortSignal) {
    if (file.size > 10 * 1024 * 1024) throw Error("请将文件拆成每份 10 MB 以内");
    const text = await file.text();
    signal.throwIfAborted();
    base.current = useApp.getState().memories;
    show(planImport(text, file.name, base.current, () => uid("mem")));
  }
  async function build(signal: AbortSignal, prefix: string) {
    const s = loadRemote();
    if (!enabled()) {
      tell(prefix + "当前使用基础匹配。可在「上下文与内存」开启语义检索。");
      return;
    }
    if (s.provider === "custom") {
      tell(prefix + "可在「上下文与内存」手动补齐索引，记忆文本将发送到已配置的接口。");
      return;
    }
    try {
      await bounded(
        (sig) =>
          vectorIndex(s, records(), sig, (n, total) =>
            tell(prefix + "本地索引 " + n + " / " + total),
          ),
        600000,
        signal,
      );
      if (!signal.aborted) tell(prefix + "本地记忆索引已补齐。");
    } catch {
      if (!signal.aborted) tell(prefix + "索引未完成，可在「上下文与内存」补齐。");
    }
  }
  async function merge(signal: AbortSignal) {
    if (!preview?.items.length) return;
    if (base.current !== useApp.getState().memories) {
      show(undefined);
      tell("记忆库已变化，请重新选择文件预览。");
      return;
    }
    const items = preview.items;
    useApp.setState({ memories: [...items, ...base.current] });
    show(undefined);
    await build(signal, "已导入 " + items.length + " 条。");
  }
  async function status(signal: AbortSignal) {
    const s = loadRemote(),
      list = records();
    if (!enabled()) {
      tell("有效日常记忆 " + list.length + " 条，当前使用基础匹配。");
      return;
    }
    const n = await indexedCount(s, list);
    if (signal.aborted) return;
    tell(providers[s.provider] + " · 日常记忆已索引 " + n + " / " + list.length + " 条");
  }
  function go(to: "/memory" | "/memories") {
    dialog.current?.close();
    onBack?.();
    void navigate({ to });
  }
  return (
    <>
      <KButton variant="icon"
        type="button"
        aria-label="记忆库菜单"
        aria-haspopup="dialog"
        onClick={() => {
          clear();
          dialog.current?.showModal();
          setOpen(true);
        }}
      >
        <Ellipsis size={21} />
      </KButton>
      <dialog
        ref={dialog}
        className="mu-menu"
        aria-label="记忆库菜单"
        onCancel={(e) => e.stopPropagation()}
        onClose={(e) => {
          e.stopPropagation();
          setOpen(false);
          clear();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <section>
          <div className="flex items-center justify-between">
            <strong>{preview ? "导入预览" : exporting ? "导出记忆" : "记忆库"}</strong>
            <button type="button" aria-label="关闭菜单" onClick={() => dialog.current?.close()}>
              <X size={18} />
            </button>
          </div>
          {preview ? (
            <>
              <p>
                新增 {preview.items.length} · 重复 {preview.duplicates} · 疑似冲突{" "}
                {preview.conflicts.length} · 跳过 {preview.skipped}
              </p>
              <p>只合并新增内容。请确认来源可信，记录可能随聊天发送给模型。</p>
              <div className="mu-review">
                {preview.conflicts.map((t, i) => (
                  <p key={i}>跳过冲突 · {t}</p>
                ))}
                {preview.items.map((m) => (
                  <p key={m.id}>{m.content}</p>
                ))}
              </div>
              <KButton variant="primary" disabled={busy || !preview.items.length} onClick={() => void run(merge)}>
                确认合并 {preview.items.length} 条
              </KButton>
              <KButton onClick={clear}>取消</KButton>
            </>
          ) : exporting ? (
            <>
              <p>导出有效的日常记忆为明文 JSON，包含标签和关联，不含对话原文及密钥。请妥善保管。</p>
              <KButton variant="primary"
                disabled={busy}
                onClick={() =>
                  void run(async (signal) => {
                    const list = records();
                    if (!list.length) throw Error("暂无可导出的日常记忆");
                    const ok = await downloadFile(
                      "Yisle-memories.json",
                      new Blob([exportRecords(list)], { type: "application/json" }),
                    );
                    if (!signal.aborted) {
                      setExporting(false);
                      tell(ok ? "已请求保存 " + list.length + " 条记忆" : "已取消保存");
                    }
                  })
                }
              >
                保存 JSON
              </KButton>
              <KButton onClick={clear}>取消</KButton>
            </>
          ) : (
            <>
              <FileButton
                ariaLabel="导入记忆"
                disabled={busy}
                className="mu-file"
                accept=".txt,.md,.markdown,.json,text/plain,application/json,text/markdown"
                onPick={([file]) => {
                  tell("");
                  if (file) void run((sig) => read(file, sig));
                }}
              >
                <Upload size={17} />
                导入记忆
              </FileButton>
              <KButton
                disabled={busy}
                onClick={() => {
                  clear();
                  setExporting(true);
                }}
              >
                <Download size={17} />
                导出记忆
              </KButton>
              <KButton disabled={busy} onClick={() => go("/memories")}>
                <BookOpen size={17} />
                记忆管理
              </KButton>
              <KButton
                disabled={busy}
                onClick={() => {
                  setShowSettings(true);
                  void run(status);
                }}
              >
                <Database size={17} />
                索引状态
              </KButton>
              {showSettings && (
                <KButton disabled={busy} onClick={() => go("/memory")}>
                  前往上下文与内存
                </KButton>
              )}
              {!note && <p>支持 JSON 记忆数组，或每行一条的 TXT、Markdown 文件。</p>}
            </>
          )}
          <p role="status">{note}</p>
        </section>
      </dialog>
    </>
  );
}
