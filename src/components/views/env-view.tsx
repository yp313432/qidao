import { KButton, KFold } from "@/components/ui-kit";
import { useEffect, useState } from "react";
import { hasScreenControl, permissionTrace } from "@/lib/screen-control";
import { RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { clearCrumbs, crumbsReport, flushCrumbs, stampOf, type RunReport } from "@/lib/breadcrumbs";
import { collectEnv, summarize, type EnvItem } from "@/lib/env-check";
import { openSenseSettings } from "@/lib/sense-bridge";
import { probeLocation, type ProbeStep } from "@/lib/locate-probe";
import { useActivity } from "@/lib/use-activity";
import { useScrollMemory } from "@/lib/ux";
import { cn } from "@/lib/utils";

const DOT: Record<EnvItem["status"], string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  no: "bg-fg/25",
};

const WORD: Record<EnvItem["status"], string> = {
  ok: "可用",
  warn: "受限",
  no: "不可用",
};

/**
 * 环境自检页。
 *
 * 存在的意义：麦克风、通知、摄像头这类东西「能不能用」取决于**地址与外壳**，
 * 不取决于代码。手机上打不开麦克风时，先来这页看是哪一条卡住了。
 */
export function EnvView() {
  useActivity("在看开发自检");
  const scrollRef = useScrollMemory("env");
  const [items, setItems] = useState<EnvItem[] | null>(null);
  const [trace, setTrace] = useState<Awaited<ReturnType<typeof permissionTrace>>>([]);
  const [traceError, setTraceError] = useState(false);
  async function loadTrace() {
    try { setTrace(await permissionTrace()); setTraceError(false); }
    catch { setTraceError(true); }
  }
  const [busy, setBusy] = useState(false);
  /**
   * 定位自检的结果（点按钮才跑）。
   * 为什么不做成"进页面就自动跑"：那一步会真去定位一次 + 同时问三家 IP，
   * 最坏要等十几二十秒 —— 打开一页诊断就要盯着转圈，不值当。
   */
  const [probe, setProbe] = useState<{ steps: ProbeStep[]; verdict: string } | null>(null);
  const [probeBusy, setProbeBusy] = useState(false);
  /**
   * **上次运行痕迹**（崩溃面包屑，见 `lib/breadcrumbs.ts`）。
   * ⚠️ 只在 `useEffect` 里读 —— 那是 localStorage，首帧读会造成 hydration 不一致
   * （仓库里那条纪律：首帧别读 localStorage / Date.now / 随机数）。
   */
  const [run, setRun] = useState<RunReport | null>(null);
  const reloadRun = () => {
    flushCrumbs();
    setRun(crumbsReport(20));
  };

  async function runLocateProbe() {
    setProbeBusy(true);
    try {
      setProbe(await probeLocation());
    } finally {
      setProbeBusy(false);
    }
  }

  async function load() {
    setBusy(true);
    try {
      setItems(await collectEnv());
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load();
    if (hasScreenControl()) void loadTrace();
    /**
     * ⚠️ **等一个节拍再读**：面包屑的"这次是不是异常退出"是外壳挂载时才判定并落下来的，
     * 而 React 里**子组件的 effect 先于父组件**跑 —— 这一页直接读会读到上一场的旧结论。
     * 放到 `setTimeout(0)` 就落在所有挂载 effect 之后了。
     */
    const t = window.setTimeout(reloadRun, 0);
    return () => window.clearTimeout(t);
  }, []);

  const sum = items ? summarize(items) : null;

  return (
    <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-above-nav">
      <PageHeader
        title="开发自检"
        right={
          <KButton variant="icon"
            type="button"
            aria-label="重新检测"
            onClick={() => void load()}
          >
            <RefreshCw className={cn("size-4", busy && "animate-spin")} />
          </KButton>
        }
      />

      <section className="mt-2 px-4">
        <div className="k-card">
          {!sum ? (
            <p className="text-[12px] text-subtle">检测中…</p>
          ) : (
            <>
              <p className="text-[15px] font-medium">
                可用 {sum.ok} · 受限 {sum.warn} · 不可用 {sum.no}
              </p>
              <p className="mt-1 text-[11px] leading-4 text-muted">
                同一份代码在不同地址、不同外壳里结论完全不同 ——
                这页报的是**此刻这台设备**的真实情况。
              </p>
            </>
          )}
        </div>
      </section>

      <section className="mt-4 px-4">
        <div className="k-card divide-y divide-line">
          {(items ?? []).map((it) => (
            <div key={it.id} className="py-3">
              <div className="flex items-start gap-2.5">
                <span className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", DOT[it.status])} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="min-w-0 break-all text-[13px] font-medium">{it.label}</p>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2 py-0.5 text-[10px]",
                        it.status === "ok"
                          ? "bg-ok/15 text-ok"
                          : it.status === "warn"
                            ? "bg-warn/15 text-warn"
                            : "bg-fg/8 text-muted",
                      )}
                    >
                      {WORD[it.status]}
                    </span>
                  </div>
                  <p className="mt-1 break-all text-[11px] leading-4 text-muted">{it.detail}</p>
                  {it.fix && (
                    <p className="mt-1.5 break-all rounded-[var(--k-card-radius)] bg-fg/8 px-2.5 py-1.5 text-[11px] leading-4 text-fg">
                      怎么办：{it.fix}
                    </p>
                  )}
                  {it.action && (
                    <KButton className="mt-1.5"
                      type="button"
                      disabled={it.action.kind === "locateProbe" && probeBusy}
                      onClick={() => {
                        if (it.action!.kind === "locateProbe") void runLocateProbe();
                        else void openSenseSettings(it.action!.kind);
                      }}
                    >
                      {it.action.kind === "locateProbe" && probeBusy ? "正在跑…" : it.action.label}
                    </KButton>
                  )}
                  {it.action?.kind === "locateProbe" && probe && (
                    <div className="mt-2 rounded-[var(--k-card-radius)] bg-fg/8 px-2.5 py-2">
                      {probe.steps.map((st) => (
                        <p key={st.name} className="mt-1 text-[11px] leading-4 first:mt-0">
                          <span className={st.ok ? "text-ok" : "text-warn"}>
                            {st.ok ? "✅ " : "⚠️ "}
                            {st.name}
                          </span>
                          {st.ms > 0 && <span className="text-subtle"> · {st.ms}ms</span>}
                          <br />
                          <span className="text-muted">{st.detail}</span>
                        </p>
                      ))}
                      <p className="mt-2 border-t border-line pt-1.5 text-[11px] leading-4 text-fg">
                        结论：{probe.verdict}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {hasScreenControl() && <section className="mt-4 px-4">
        <KFold title="权限请求记录" meta="本次运行">
          <KButton onClick={() => void loadTrace()}>刷新</KButton>
          {traceError && <p>读取失败，请重试。</p>}
          {trace.length === 0 && !traceError && <p>暂无记录。</p>}
          {trace.map((row, index) => <p className="k-hint" key={index}>
            {new Date(row.at).toLocaleTimeString("zh-CN", { hour12: false })} · {row.stage}
            {row.id && " · " + row.id.slice(-8)}
          </p>)}
        </KFold>
      </section>}
      <section className="mt-4 px-4">
        <KFold
          title="运行痕迹"
          meta={run?.dirty ? "检测到上次异常退出" : "卡顿与报错记录"}
        >
          <div className="flex flex-wrap gap-2">
            <KButton onClick={reloadRun}>刷新</KButton>
            <KButton onClick={() => { clearCrumbs(); reloadRun(); }}>清空</KButton>
          </div>
          {!run || run.count === 0 ? (
            <p className="k-hint mt-2">{run ? "暂无记录。" : "读取中…"}</p>
          ) : (
            <div className="mt-2 space-y-0.5 font-mono text-[10.5px] leading-4">
              {run.crumbs.map((c, i) => (
                <p key={`${c.t}-${i}`} className="flex gap-2">
                  <span className="shrink-0 text-subtle">
                    {stampOf(c.t, run.crumbs[run.crumbs.length - 1]?.t ?? c.t)}
                  </span>
                  <span className="w-[52px] shrink-0 text-fg">{c.kind}</span>
                  <span className="min-w-0 break-all text-muted">{c.text}</span>
                </p>
              ))}
            </div>
          )}
        </KFold>
      </section>

      <div className="h-6" />
    </div>
  );
}
