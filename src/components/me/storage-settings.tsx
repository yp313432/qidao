import { useEffect, useState } from "react";
import { computeStorage, prettyBytes, type StorageUsage } from "@/lib/context";
import { isNativeApp } from "@/lib/platform";

export function StorageSettings() {
  const [store, setStore] = useState<StorageUsage | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let request = 0;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      const current = ++request;
      void computeStorage().then((usage) => {
        if (current !== request) return;
        setStore(usage);
        setFailed(false);
      }).catch(() => {
        if (current === request) setFailed(true);
      });
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request++;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const native = isNativeApp();
  const webStorageLabel = native ? "WebView" : "浏览器";
  const { appBytes, dataBytes, cacheBytes, modelBytes } = store?.android ?? {};
  const measured = appBytes != null && dataBytes != null && cacheBytes != null;
  const total = measured ? appBytes + dataBytes + cacheBytes : native ? null : store?.usedBytes;

  return (
    <section className="mt-5 k-card">
      <div className="flex items-start justify-between gap-3">
        <div className="k-row__body">
          <p className="k-row__title">本机存储</p>
          <p className="k-row__meta">
            {!store && !failed ? "统计中…" : measured ? "Android 系统统计"
              : native ? "系统占用暂不可用" : "本站数据估算"}
          </p>
        </div>
        <span className="shrink-0 text-[15px] font-medium">
          {total != null ? prettyBytes(total) : "—"}
        </span>
      </div>

      {store && (
        <ul className="mt-3 divide-y divide-line border-t border-line text-[12px]">
          {measured && (
            <>
              <li className="flex items-center justify-between gap-3 py-3">
                <span className="k-row__title">应用本体</span>
                <span className="shrink-0 text-muted">{prettyBytes(appBytes)}</span>
              </li>
              <li className="flex items-center justify-between gap-3 py-3">
                <span className="k-row__title">应用数据</span>
                <span className="shrink-0 text-muted">{prettyBytes(dataBytes)}</span>
              </li>
              <li className="flex items-center justify-between gap-3 py-3">
                <span className="k-row__title">缓存</span>
                <span className="shrink-0 text-muted">{prettyBytes(cacheBytes)}</span>
              </li>
            </>
          )}
          <li className="py-3">
            {measured && <p className="mb-2 text-[11px] text-subtle">应用数据明细</p>}
            <dl className="space-y-2 text-muted">
              {native && modelBytes != null && (
                <div className="flex justify-between gap-3">
                  <dt>本地语义模型</dt>
                  <dd className="shrink-0">{modelBytes ? prettyBytes(modelBytes) : "未下载"}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt>本地音乐</dt>
                <dd className="shrink-0">{store.musicBytes === null
                  ? "暂无法统计"
                  : `${prettyBytes(store.musicBytes)} · ${store.musicTracks} 首`}</dd>
              </div>
            </dl>
          </li>
        </ul>
      )}

      {store && (store.quotaBytes !== null || (native && store.usedBytes !== null)) && (
        <details className="border-t border-line pt-3">
          <summary className="cursor-pointer text-[12px] text-muted">存储自检</summary>
          <dl className="mt-2 space-y-2 text-[12px] text-muted">
            {native && store.usedBytes !== null && (
              <div className="flex justify-between gap-3">
                <dt>WebView 数据估算</dt>
                <dd>{prettyBytes(store.usedBytes)}</dd>
              </div>
            )}
            {store.quotaBytes !== null && (
              <div className="flex justify-between gap-3">
                <dt>{webStorageLabel}存储额度</dt>
                <dd>{prettyBytes(store.quotaBytes)}</dd>
              </div>
            )}
          </dl>
        </details>
      )}
    </section>
  );
}
