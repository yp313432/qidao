import { useEffect, useState } from "react";
import { Row } from "@/components/me/me-widgets";
import { PageHeader } from "@/components/shared/page-header";
import { KFold } from "@/components/ui-kit";
import {
  GROUPS,
  permissionsOf,
  type PermissionDef,
} from "@/lib/permissions";
import { isNativeApp } from "@/lib/platform";
import { nativeSense, openSenseSettings, readSenseSourceSettings, type SenseSource, type SenseSourceSettings } from "@/lib/sense-bridge";
import { useApp } from "@/lib/store";
import type { PermissionMode } from "@/lib/types";
import { useActivity } from "@/lib/use-activity";
import { useScrollMemory } from "@/lib/ux";
import { formatClock } from "@/lib/utils";

const MODES: { id: PermissionMode; label: string }[] = [
  { id: "allow", label: "允许" },
  { id: "ask", label: "询问" },
  { id: "deny", label: "拒绝" },
];

const PASSIVE_PERMISSIONS = new Set([
  "read_trail", "read_history", "read_docs", "read_emotion", "read_thinking", "read_music",
  "read_games", "read_garden", "read_learn", "read_settings", "gobang_read",
]);

function PermissionBlock({ permission }: { permission: PermissionDef }) {
  const stored = useApp((state) => state.settings.permissions?.[permission.id]);
  const passive = PASSIVE_PERMISSIONS.has(permission.id);
  const mode = stored ?? (permission.risk === "L0" ? "allow" : "ask");
  const effective = passive && mode === "ask" ? "deny"
    : permission.risk === "L3" && mode === "allow" ? "ask" : mode;
  const options = MODES.filter(({ id }) =>
    (!passive || id !== "ask") && (permission.risk !== "L3" || id !== "allow"),
  );

  return (
    <div className="flex items-center justify-between gap-3 border-b border-line py-2.5 last:border-b-0">
      <label className="k-row__body" htmlFor={`permission-${permission.id}`}>
        <span className="k-row__title">{permission.title}</span>
        {permission.hint && <span className="k-row__meta">{permission.hint}</span>}
      </label>
      {permission.status === "forbidden" ? (
        <span className="k-hint shrink-0">仅本人操作</span>
      ) : (
        <select
          id={`permission-${permission.id}`}
          className="k-input permission-choice shrink-0"
          value={effective}
          onChange={(event) => useApp.getState().setPermission(
            permission.id, event.target.value as PermissionMode,
          )}
        >
          {options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      )}
    </div>
  );
}

function AndroidSenseSettings() {
  const [sources, setSources] = useState<SenseSourceSettings | null>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (saving) return;
    let mounted = true;
    const refresh = async () => {
      const settings = await readSenseSourceSettings();
      if (mounted) setSources(settings);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    void refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      mounted = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [saving]);

  async function update(source: SenseSource, enabled: boolean) {
    setSaving(true);
    setError("");
    try {
      const android = await nativeSense();
      if (!android) throw new Error();
      setSources(await android.api.setSourceEnabled({ source, enabled }));
    } catch {
      setError("设置没保存成功，请再试一次。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <KFold title="安卓系统授权" meta="通知使用权">
      {sources ? (
        <div className="space-y-3">
          <Row label="识别手机音乐" hint="支持网易云音乐和 QQ 音乐。"
            checked={sources.music} disabled={saving} onChange={(value) => void update("music", value)} />
          <Row label="采集手机通知" hint="关闭后清空通知缓存。"
            checked={sources.notifications} disabled={saving} onChange={(value) => void update("notifications", value)} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="k-hint">{sources.systemGranted ? "安卓通知使用权已开启" : "安卓通知使用权尚未开启"}</p>
            <button type="button" className="k-btn" onClick={async () => {
              setError("");
              if (!(await openSenseSettings("notifications"))) setError("打不开系统设置，请到安卓设置里搜索「通知使用权」。");
            }}>系统授权</button>
          </div>
        </div>
      ) : <p className="k-hint" role="status">{sources === undefined ? "正在读取系统感知设置…" : "当前版本暂时读不到安卓感知设置。"}</p>}
      {error && <p className="k-hint" role="alert">{error}</p>}
    </KFold>
  );
}

export function PermissionsView() {
  useActivity("在看权限设置");
  const scrollRef = useScrollMemory("permissions");
  const actionLog = useApp((s) => s.actionLog);

  return (
    <div className="k-page permissions-page">
      <PageHeader title="AI 权限" />

      <div ref={scrollRef} className="k-scroll k-list k-nav-space mt-2 min-h-0 flex-1">
        {isNativeApp() && <AndroidSenseSettings />}
        {GROUPS.map((g) => {
          const list = permissionsOf(g.id);
          if (list.length === 0) return null;
          return (
            <KFold key={g.id} title={g.title} className="permission-group">
              {list.map((p) => (
                <PermissionBlock key={p.id} permission={p} />
              ))}
            </KFold>
          );
        })}

        {/*
          动作记录 —— 默认收起。
          ⚠️ 「清空」是卡片头里的按钮：必须 preventDefault + stopPropagation，
          否则点它会顺带把卡片展开/收起。
        */}
        <KFold
          title="动作记录"
          meta={`${actionLog.length} 条`}
          trailing={
            actionLog.length > 0 ? (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  useApp.getState().clearActionLog();
                }}
                className="k-btn"
              >
                清空
              </button>
            ) : undefined
          }
        >
          {actionLog.length === 0 ? (
            <p className="k-hint">还没有记录。他每次请求都会留在这里。</p>
          ) : (
            <ul className="flex min-w-0 flex-col gap-2 wrap-anywhere">
              {actionLog.slice(0, 12).map((l) => (
                <li key={l.id} className="text-[length:var(--k-t-2)] leading-[var(--k-lh-2)]">
                  <span className="k-stat" data-tone={l.result === "denied" ? "warn" : "ok"}>
                    {l.result === "denied" ? "已拒绝" : l.result === "auto" ? "已记住" : "已允许"}
                  </span>
                  <span className="k-hint">
                    {" "}
                    {l.title} · {l.message} · {formatClock(l.at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </KFold>
      </div>
    </div>
  );
}
