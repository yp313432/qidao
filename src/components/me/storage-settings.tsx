import { useEffect, useState } from "react";
import { StorageModeCard } from "@/components/shared/storage-mode-card";
import { computeStorage, prettyBytes, type StorageUsage } from "@/lib/context";
import { backupAt, readFailedThisSession, recoveredFromBackup } from "@/lib/idb-storage";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";

export function StorageSettings() {
  const conversationCount = useApp((state) => state.conversations.length);
  const [store, setStore] = useState<StorageUsage | null>(null);
  const [failed, setFailed] = useState(false);
  const [backupAtMs, setBackupAtMs] = useState(0);

  useEffect(() => {
    let active = true;
    void computeStorage().then((usage) => {
      if (active) {
        setStore(usage);
        setFailed(false);
      }
    }).catch(() => {
      if (active) setFailed(true);
    });
    void backupAt().then((time) => {
      if (active) setBackupAtMs(time);
    }).catch(() => {});
    return () => { active = false; };
  }, [conversationCount]);

  const backupWhen = backupAtMs ? new Date(backupAtMs).toLocaleString("zh-CN") : "";
  return (
    <>
      <StorageModeCard />

      {/* 本地存储 */}
      <section className="mt-5">
        <div className="k-card">
          {!store ? (
            <p className="text-[12px] text-subtle">{failed ? "暂时无法读取本机存储" : "统计中…"}</p>
          ) : (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="k-row__body">
                  <p className="k-row__title">网页数据占用</p>
                  <p className="k-row__meta">
                    {store.quotaBytes
                      ? `浏览器给的额度 ${prettyBytes(store.quotaBytes)}`
                      : "本机浏览器存储"}
                  </p>
                </div>
                <span className="shrink-0 text-[15px] font-medium">
                  {prettyBytes(store.localBytes + store.musicBytes)}
                </span>
              </div>
              <ul className="mt-3 divide-y divide-line border-t border-line text-[12px]">
                <li className="flex items-center justify-between gap-3 py-3">
                  <span className="k-row__title">设置与数据</span>
                  <span className="shrink-0 text-muted">{prettyBytes(store.localBytes)}</span>
                </li>
                <li className="flex items-center justify-between gap-3 py-3">
                  <span className="k-row__title">本地音乐</span>
                  <span className="shrink-0 text-muted">
                    {prettyBytes(store.musicBytes)} · {store.musicTracks} 首
                  </span>
                </li>
                {/*
                  **存档安全网**的状态（2026-11，起因："数据全没了，我又没卸载过"）。
                  存档现在是两份轮换 + 读坏自动退备份，这一行让人看得见它有没有在工作。
                */}
                <li className="flex items-start justify-between gap-3 py-3">
                  <span className="k-row__title shrink-0">自动备份</span>
                  <span className={cn("text-right text-[11px]", backupWhen ? "text-muted" : "text-warn")}>
                    {backupWhen ? `${backupWhen}（读坏了会自动用它）` : "还没有（下次写入后就有了）"}
                  </span>
                </li>
                {recoveredFromBackup && (
                  <li className="py-3 text-warn">
                    ⚠️ 上次是从备份恢复的 —— 主存档当时读不出来（原文件已保留，可在本页导出）
                  </li>
                )}
                {readFailedThisSession && (
                  <li className="py-3 text-warn">
                    ⚠️ 这次启动**没读到本地存档** —— 已暂停自动保存，免得用空白把它盖掉。
                    重启一次 App 试试。
                  </li>
                )}
              </ul>
              {store.breakdown.length > 0 && (
                <ul className="mt-3 space-y-1 border-t border-line pt-2.5 text-[11px] leading-4 text-subtle">
                  {store.breakdown.slice(0, 6).map((b) => (
                    <li key={b.key} className="flex justify-between gap-3">
                      <span className="truncate font-mono">{b.key}</span>
                      <span className="shrink-0">{prettyBytes(b.bytes)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </section>

    </>
  );
}
