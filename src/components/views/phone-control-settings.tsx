import { useEffect, useState } from "react";
import { KButton, KSwitch } from "@/components/ui-kit";
import { listLaunchableApps } from "@/lib/native-device";
import { screenControl } from "@/lib/screen-control";
import { useApp } from "@/lib/store";

export function PhoneControlSettings() {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof screenControl.status>>>();
  const [apps, setApps] = useState<Awaited<ReturnType<typeof listLaunchableApps>>>();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const allowed = useApp((state) => state.settings.permissions?.app_control === "allow");

  useEffect(() => {
    let live = true;
    const refresh = () => {
      void screenControl.status().then((value) => {
        if (live) setStatus(value);
      }).catch(() => { if (live) setError("无法读取安卓授权状态。"); });
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      live = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  async function update(config: { enabled?: boolean; allowlist?: string[] }) {
    setBusy(true);
    setError("");
    try {
      const result = await screenControl.setControl(config);
      if (!result.ok) throw new Error(result.message);
      if (config.enabled !== undefined)
        useApp.getState().setPermission("app_control", config.enabled ? "allow" : "deny");
      setStatus(await screenControl.status());
    } catch {
      setError("保存失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  async function setBubble(enabled: boolean) {
    setBusy(true);
    setError("");
    try {
      const result = await screenControl.setApprovalBubble({ enabled });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setStatus(await screenControl.status());
    } catch {
      setError("无法设置悬浮球。");
    } finally {
      setBusy(false);
    }
  }

  async function release(app: string) {
    setBusy(true);
    setError("");
    try {
      const result = await screenControl.release({ app });
      if (!result.ok) throw new Error(result.message);
      setStatus(await screenControl.status());
    } catch {
      setError("解除失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  const whitelist = status?.allowlist ?? [];
  const normalized = query.trim().toLowerCase();
  return (
    <div className="flex flex-col gap-3">
      <div className="k-hstack flex-wrap justify-between">
        <p className="k-hint">{status?.connected ? "安卓无障碍已开启，权限请求可在其他应用上确认。" : "读屏、跨应用确认、代操作、截图和锁屏需要安卓无障碍。"}</p>
        <KButton onClick={async () => {
          try {
            const reply = await screenControl.openSettings();
            if (!reply.ok) setError(reply.message);
          } catch {
            setError("打不开系统设置。");
          }
        }}>系统授权</KButton>
      </div>
      <div className="k-hstack items-start justify-between">
        <span className="k-row__body">
          <span className="k-row__title">确认悬浮球</span>
          <span className="k-row__meta">在其他应用里点球确认读屏、代操作或截图。</span>
        </span>
        <KSwitch label="确认悬浮球" checked={Boolean(status?.approvalBubble)}
          disabled={busy || !status || (!status.connected && !status.approvalBubble)}
          onChange={(enabled) => void setBubble(enabled)} />
      </div>
      <div className="k-hstack items-start justify-between">
        <span className="k-row__body">
          <span className="k-row__title">应用管控</span>
          <span className="k-row__meta">允许他自主限制白名单以外的应用，或把你带回 Yisle。</span>
        </span>
        <KSwitch label="应用管控" checked={Boolean(allowed && status?.enabled)}
          disabled={busy || !status} onChange={(enabled) => void update({ enabled })} />
      </div>
      <KButton aria-expanded={apps !== undefined} onClick={async () => {
        if (apps) { setApps(undefined); return; }
        setApps(await listLaunchableApps());
      }}>白名单 · {whitelist.length} 个应用</KButton>
      {apps && (
        <>
          <input type="search" className="k-input" aria-label="搜索白名单应用" placeholder="搜索应用"
            value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
          <div className="max-h-60 space-y-2 overflow-y-auto">
            {apps.filter((app) => `${app.label} ${app.pkg}`.toLowerCase().includes(normalized)).map((app) => (
              <label key={app.pkg} className="flex items-center gap-2">
                <input type="checkbox" checked={whitelist.includes(app.pkg)} disabled={busy || !status}
                  onChange={(event) => void update({ allowlist: event.currentTarget.checked
                    ? [...whitelist, app.pkg] : whitelist.filter((pkg) => pkg !== app.pkg) })} />
                <span>{app.label}</span>
              </label>
            ))}
          </div>
        </>
      )}
      {status?.limits.map(({ app, until }) => (
        <div className="k-hstack justify-between" key={app}>
          <span className="k-row__meta">{apps?.find((item) => item.pkg === app)?.label ?? app} · {until ? `至 ${new Date(until).toLocaleString()}` : "手动解除"}</span>
          <KButton disabled={busy} onClick={() => void release(app)}>解除限制</KButton>
        </div>
      ))}
      {error && <p className="k-hint" role="alert">{error}</p>}
    </div>
  );
}
