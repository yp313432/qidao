import { useEffect, useState } from "react";
import { KButton } from "@/components/ui-kit";
import type { SnapshotInfo } from "@/lib/data/safety";

export function LocalBackupRecovery({ backupTime, busy, onBusyChange }: {
  backupTime: number;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [copies, setCopies] = useState<{ settings: boolean; snapshots: SnapshotInfo[] }>();
  const [armed, setArmed] = useState<string>();
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!open) return;
    let active = true;
    void import("@/lib/data/safety").then(async ({ readSettingsMirror, listSnapshots }) => {
      const [settings, snapshots] = await Promise.all([readSettingsMirror(), listSnapshots()]);
      if (active) setCopies({ settings: Boolean(settings), snapshots });
    }).catch(() => {
      if (active) setMessage("暂时无法读取本机备份。");
    });
    return () => { active = false; };
  }, [open]);

  useEffect(() => {
    if (!armed) return;
    const timeout = window.setTimeout(() => setArmed(undefined), 5000);
    return () => window.clearTimeout(timeout);
  }, [armed]);

  async function restore(key: string) {
    if (busy) return;
    if (armed !== key) {
      setArmed(key);
      return;
    }
    setArmed(undefined);
    setMessage("");
    onBusyChange(true);
    try {
      const safety = await import("@/lib/data/safety");
      const result = key === "settings"
        ? await safety.restoreSettingsMirror()
        : await safety.restoreFromSnapshot(key);
      if (result.ok) {
        setMessage("已恢复，正在重新打开…");
        window.setTimeout(() => window.location.reload(), 900);
        return;
      }
      setMessage(result.why ? `恢复失败：${result.why}` : "恢复失败。");
    } catch {
      setMessage("暂时无法恢复，请重试。");
    }
    onBusyChange(false);
  }

  const latest = Math.max(backupTime, copies?.snapshots[0]?.at ?? 0);
  return (
    <details className="border-t border-line pt-3" onToggle={(event) => {
      setOpen(event.currentTarget.open);
      if (!event.currentTarget.open) setArmed(undefined);
    }}>
      <summary className="cursor-pointer text-[12px] text-muted">自动备份</summary>
      <div className="mt-2 space-y-2">
        {latest > 0 && <p className="k-hint">最近自动备份 {new Date(latest).toLocaleString("zh-CN")}</p>}
        {!copies && !message && <p className="k-hint">读取中…</p>}
        {copies && (
          copies.settings || copies.snapshots.length > 0
            ? <div className="flex flex-wrap gap-2">
                {copies.settings && (
                  <KButton disabled={busy} onClick={() => void restore("settings")}>
                    {armed === "settings" ? "确认恢复设置" : "恢复设置"}
                  </KButton>
                )}
                {copies.snapshots.map(({ key, at }) => (
                  <KButton key={key} disabled={busy} onClick={() => void restore(key)}>
                    {armed === key ? "确认覆盖当前存档" : `恢复 ${new Date(at).toLocaleString("zh-CN")}`}
                  </KButton>
                ))}
              </div>
            : <p className="k-hint">暂无可手动恢复的备份。</p>
        )}
        {message && <p className="k-hint" role="status">{message}</p>}
      </div>
    </details>
  );
}
