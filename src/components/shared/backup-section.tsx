import { useEffect, useState } from "react";
import { AlertTriangle, Download, Upload } from "lucide-react";
import { FileButton } from "@/components/shared/file-button";
import { KButton } from "@/components/ui-kit";
import {
  applyBackup,
  downloadBackup,
  parseBackup,
  prettySize,
  type Counts,
  type Parsed,
} from "@/lib/backup";
import { backupAt, readFailedThisSession, recoveredFromBackup } from "@/lib/idb-storage";
import { LocalBackupRecovery } from "@/components/shared/local-backup-recovery";
import { cn } from "@/lib/utils";

/** 把计数说成一句人话。 */
function describe(c: Counts): string {
  const parts = [
    c.diary > 0 ? `${c.diary} 篇日记` : "",
    c.letters > 0 ? `${c.letters} 封信` : "",
    c.moments > 0 ? `${c.moments} 条动态` : "",
    c.todos > 0 ? `${c.todos} 件待办` : "",
    c.dates > 0 ? `${c.dates} 个日子` : "",
    c.conversations > 0 ? `${c.conversations} 段对话（${c.messages} 条）` : "",
    c.memories > 0 ? `${c.memories} 条记忆` : "",
    c.musicEmbeds > 0 ? `${c.musicEmbeds} 条外链` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "还是空的";
}

export function BackupSection({ bare = false }: { bare?: boolean } = {}) {
  const [backupTime, setBackupTime] = useState(0);
  const [parsed, setParsed] = useState<(Parsed & { filename: string }) | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (document.hidden) return;
      void backupAt().then((time) => { if (active) setBackupTime(time); }).catch(() => {});
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  async function doExport() {
    setBusy(true);
    setFlash(null);
    try {
      const { filename, bytes } = await downloadBackup();
      setFlash(`已导出 ${filename}（${prettySize(bytes)}）`);
    } catch (error) {
      setFlash(error instanceof Error ? `导出失败：${error.message}` : "导出失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  async function onPick(files: File[]) {
    const file = files[0];
    if (!file) return;
    setBusy(true);
    setFlash(null);
    try {
      const text = await file.text();
      setParsed({ ...parseBackup(text), filename: file.name });
    } catch (err) {
      setParsed({ ok: false, error: `读文件失败：${(err as Error).message}`, filename: file.name });
    } finally {
      setBusy(false);
    }
  }

  async function doImport(backup: NonNullable<Parsed["backup"]>) {
    setBusy(true);
    setFlash(null);
    try {
      const result = await applyBackup(backup);
      if (result.ok) return;
      setFlash(`恢复失败：${result.why ?? "未知原因"}`);
    } catch {
      setFlash("暂时无法导入，请重试。");
    }
    setBusy(false);
  }

  return (
    <section className={cn("k-card k-sub", !bare && "mt-5")}>
      <div className="k-sect">
        <h2 className="k-sect__title">备份与恢复</h2>
      </div>

      <div className="flex flex-col gap-3">
        <p className="k-hint">换手机前可导出一份备份。密钥和本地音乐文件需另行准备。</p>

        <div className="k-hstack">
          <KButton variant="primary" className="k-grow" disabled={busy} onClick={() => void doExport()}>
            <Download aria-hidden="true" />
            导出备份
          </KButton>
          <FileButton
            ariaLabel="导入备份"
            accept="application/json,.json"
            className="k-btn k-grow"
            onPick={onPick}
            disabled={busy}
          >
            <Upload aria-hidden="true" />
            {busy ? "读取中…" : "导入备份"}
          </FileButton>
        </div>

        {/* 导入前先说清楚里面是什么，别点一下就把现在的盖掉 */}
        {parsed && (
          <div className="k-inset" data-tone={parsed.ok ? undefined : "warn"}>
            {parsed.ok && parsed.backup ? (
              <>
                <p className="k-row__title">
                  {parsed.counts ? describe(parsed.counts) : "备份内容已读取"}
                </p>
                <p className="k-row__meta">
                  文件：<span className="font-mono">{parsed.filename}</span>
                  {parsed.backup.exportedAt
                    ? ` · 导出于 ${new Date(parsed.backup.exportedAt).toLocaleString("zh-CN")}`
                    : ""}
                </p>
                <p className="k-row__meta flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                  <span>导入会覆盖现有存档。</span>
                </p>
                <div className="k-hstack">
                  <KButton
                    variant="primary"
                    className="k-grow"
                    disabled={busy}
                    onClick={() => { if (parsed.backup) void doImport(parsed.backup); }}
                  >
                    确认覆盖
                  </KButton>
                  <KButton disabled={busy} onClick={() => setParsed(null)}>取消</KButton>
                </div>
              </>
            ) : (
              <>
                <p className="k-row__title">这个文件读不了</p>
                <p className="k-row__meta">{parsed.error}</p>
                <KButton className="k-btn--block" onClick={() => setParsed(null)}>
                  知道了
                </KButton>
              </>
            )}
          </div>
        )}

        {flash && <p className="k-hint">{flash}</p>}

        {recoveredFromBackup && <p className="k-hint text-warn">本次已从自动备份恢复。</p>}
        {readFailedThisSession && <p className="k-hint text-warn">存档读取失败，已暂停自动保存。</p>}
        <LocalBackupRecovery backupTime={backupTime} busy={busy || parsed !== null} onBusyChange={setBusy} />
      </div>
    </section>
  );
}
