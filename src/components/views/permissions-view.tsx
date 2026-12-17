import { useEffect, useState } from "react";
import { PhoneControlSettings } from "./phone-control-settings";
import { hasScreenControl } from "@/lib/screen-control";
import { Row } from "@/components/me/me-widgets";
import { PageHeader } from "@/components/shared/page-header";
import { KFold, KOpt, KOpts } from "@/components/ui-kit";
import {
  GROUPS,
  VISIBLE_PERMISSIONS,
  RISK_LABEL,
  STATUS_LABEL,
  permissionsOf,
  type PermStatus,
  type PermissionDef,
  type RiskLevel,
} from "@/lib/permissions";
import { isNativeApp } from "@/lib/platform";
import { nativeSense, openSenseSettings, readSenseSourceSettings, type SenseSource, type SenseSourceSettings } from "@/lib/sense-bridge";
import { useApp } from "@/lib/store";
import type { PermissionMode } from "@/lib/types";
import { useActivity } from "@/lib/use-activity";
import { useScrollMemory } from "@/lib/ux";
import { formatClock } from "@/lib/utils";

/**
 * AI 权限。
 *
 * 2026-11-07 用户点过一遍之后砍掉两块：
 *  · 顶上那个"分级说明"圆角框（L0–L4 图例 + 三句解释）—— 解释话太多，删。风险档位改成
 *    直接写在每条权限的标签里（`L2 写入` 一眼就懂），图例就不需要了；
 *  · 「他现在知道的」整块（感知预览 + 开发者自检，原 400 行）—— "我都能找到，又总结一遍，
 *    很占地方"，删。
 *
 * 现在整页只有两样东西：**按组分开的权限卡**（卡片式，展开看细项）+ 动作记录。
 */

const MODES: { id: PermissionMode; label: string }[] = [
  { id: "ask", label: "每次问我" },
  { id: "allow", label: "直接允许" },
  { id: "deny", label: "直接拒绝" },
];

/** 高危档位单独上警示色，其余用普通标签 —— 一页里只有真正要紧的那几条会跳出来。 */
function riskTone(risk: RiskLevel): "warn" | undefined {
  return risk === "L3" || risk === "L4" ? "warn" : undefined;
}

function statusTone(status: PermStatus): "warn" | undefined {
  return status === "forbidden" ? "warn" : undefined;
}

function PermissionBlock({ p }: { p: PermissionDef }) {
  const permissions = useApp((s) => s.settings.permissions);
  const stored = permissions?.[p.id] ?? (p.risk === "L0" ? "allow" : "ask");
  const toggleOnly = p.id === "read_trail" || p.id === "request_screenshot";
  const mode = toggleOnly && stored === "ask" ? (p.id === "request_screenshot" ? "allow" : "deny") : stored;
  const modes = toggleOnly ? MODES.filter((option) => option.id !== "ask") : MODES;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <div className="k-row__body">
          <span className="k-row__title">{p.title}</span>
          {p.hint && <span className="k-row__meta">{p.hint}</span>}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          <span className="k-stat" data-tone={riskTone(p.risk)}>
            {p.risk} {RISK_LABEL[p.risk]}
          </span>
          <span className="k-stat" data-tone={statusTone(p.status)}>
            {STATUS_LABEL[p.status]}
          </span>
        </div>
      </div>

      {p.status === "forbidden" ? (
        <p className="k-hint">这类永远不交给模型，只能你自己在界面上操作。</p>
      ) : (
        <KOpts cols={toggleOnly ? 2 : 3}>
          {modes.map((m) => (
            <KOpt
              key={m.id}
              active={mode === m.id}
              onClick={() => useApp.getState().setPermission(p.id, m.id)}
            >
              {m.label}
            </KOpt>
          ))}
        </KOpts>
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
    <KFold title="安卓系统授权" defaultOpen meta="通知使用权">
      {sources ? (
        <div className="space-y-3">
          <Row label="识别手机音乐" hint="读取网易云和 QQ 音乐的当前曲目与进度"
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

  const usable = VISIBLE_PERMISSIONS.filter((p) => p.status === "ready" || p.status === "partial" || p.status === "system").length;

  return (
    <div className="k-page permissions-page">
      <PageHeader
        title="AI 权限"
        right={
          <span className="px-3">
            <span className="k-stat">
              {usable}/{VISIBLE_PERMISSIONS.length} 可用
            </span>
          </span>
        }
      />

      <div ref={scrollRef} className="k-scroll k-list k-nav-space mt-2 min-h-0 flex-1">
        {isNativeApp() && <AndroidSenseSettings />}
        {GROUPS.map((g) => {
          const screenControlAvailable = hasScreenControl();
          const list = permissionsOf(g.id).filter((p) =>
            p.id !== "app_control" && (screenControlAvailable ||
              !["request_screenshot", "read_phone_page", "operate_phone", "lock_phone"].includes(p.id)),
          );
          if (list.length === 0) return null;
          return (
            <KFold key={g.id} title={g.title} className="permission-group">
              {g.id === "device" && screenControlAvailable && <PhoneControlSettings />}
              {list.map((p) => (
                <PermissionBlock key={p.id} p={p} />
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
