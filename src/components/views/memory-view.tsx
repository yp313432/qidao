import { RemoteMemorySettings } from "@/components/me/remote-memory-settings";
import { RequestUsage } from "@/components/me/request-usage";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/shared/page-header";
import { computeContext, computeStorage, prettyBytes, type StorageUsage } from "@/lib/context";
import { summarizeNow } from "@/lib/summarizer";
import { StorageModeCard } from "@/components/shared/storage-mode-card";
import { Row, SliderRow } from "@/components/me/me-widgets";
import { ContextPolicySettings } from "@/components/me/context-policy-settings";
import { dailyConversation } from "@/lib/story";
import { SUMMARY_EARLY_TOKENS } from "@/lib/summary";
import { backupAt, readFailedThisSession, recoveredFromBackup } from "@/lib/idb-storage";
import { useApp } from "@/lib/store";
import { useActivity } from "@/lib/use-activity";
import { useScrollMemory } from "@/lib/ux";
import { cn } from "@/lib/utils";

export function MemoryView() {
  const settings = useApp((s) => s.settings);
  const patch = useApp((s) => s.patchSettings);
  const requestLog = useApp((s) => s.requestLog);
  const conversations = useApp((s) => s.conversations);
  useActivity("在看内存设置");
  const scrollRef = useScrollMemory("memory");

  const [store, setStore] = useState<StorageUsage | null>(null);
  const [mounted, setMounted] = useState(false);
  /** 「现在就总结一次」那一下在跑 */
  const [summarizing, setSummarizing] = useState(false);
  /** 「现在就总结一次」点完的那句话（成功/没得可摘都要说清） */
  const [summaryMsg, setSummaryMsg] = useState("");
  /** 存档自动备份的时间（0 = 还没有）—— 见 lib/idb-storage 的"安全网" */
  const [backupAtMs, setBackupAtMs] = useState(0);
  useEffect(() => {
    void backupAt().then(setBackupAtMs);
  }, []);
  /** 「多久之前」直接算（`relShort` 在 me-sections 里是局部的，没导出） */
  const backupWhen = backupAtMs
    ? (() => {
        const min = Math.max(0, Math.round((Date.now() - backupAtMs) / 60000));
        if (min < 1) return "刚刚";
        if (min < 60) return `${min} 分钟前`;
        const h = Math.round(min / 60);
        return h < 24 ? `${h} 小时前` : `${Math.round(h / 24)} 天前`;
      })()
    : "";
  /** 当前这条对话的 id —— 摘要是**按对话**存的，所以要有它 */
  const conversationId = useApp((s) => dailyConversation(s)?.id ?? null);
  /** 当前对话那版摘要的正文（卡片里直接摊开，省得用户跑去对话顶部找） */
  const activeSummaryText = useApp(
    (s) => dailyConversation(s)?.summary?.text ?? "",
  );

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    void computeStorage().then(setStore).catch(() => setStore(null));
  }, [conversations.length]);

  // 预览读本地数据，等挂载后再算，避免服务端/客户端不一致
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 后三个依赖不参与闭包，是"数据一变就重算"的触发器
  const ctx = useMemo(() => (mounted ? computeContext(conversationId) : null), [mounted, conversations, settings, requestLog, conversationId]);


  // `.k-page` 补左右 16px 留白：跟其它二级页保持一致（用户 m04469 第 3 条）
  return (
    <div
      ref={scrollRef}
      className="k-page flex min-h-0 flex-1 flex-col overflow-y-auto pb-above-nav"
    >
      <PageHeader title="上下文与内存" />

      {/* 预算 */}
      <section className="mt-2">
        <div className="k-card">
          {!ctx ? (
            <p className="text-[12px] text-subtle">读取中…</p>
          ) : (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="k-row__body">
                  <p className="k-row__title">下一次请求的上下文预估</p>
                  <p className="k-row__meta">
                    约 {ctx.total} / {ctx.budget} tokens
                  </p>
                </div>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[10px]",
                    ctx.ratio >= 0.9
                      ? "bg-warn/20 text-warn"
                      : ctx.ratio >= 0.7
                        ? "bg-warn/15 text-warn"
                        : "bg-ok/15 text-ok",
                  )}
                >
                  {Math.round(ctx.ratio * 100)}%
                </span>
              </div>

              <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-elevated">
                <span
                  className="h-full bg-accent"
                  style={{ width: `${(ctx.systemTokens / ctx.budget) * 100}%` }}
                  title="系统提示词"
                />
                <span
                  className="h-full bg-ok/70"
                  style={{ width: `${(ctx.toolTokens / ctx.budget) * 100}%` }}
                  title="工具定义"
                />
                <span
                  className="h-full bg-fg/60"
                  style={{ width: `${(ctx.historyTokens / ctx.budget) * 100}%` }}
                  title="对话历史"
                />
                <span
                  className="h-full bg-warn"
                  style={{ width: `${(ctx.attachmentTokens / ctx.budget) * 100}%` }}
                  title="附件（图片）"
                />
              </div>

              <ul className="mt-3 divide-y divide-line border-t border-line">
                <li className="flex items-center justify-between gap-3 py-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="size-2 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                    <span className="k-row__title">系统提示词</span>
                  </span>
                  <span className="shrink-0 text-[12px] text-muted">约 {ctx.systemTokens} tokens</span>
                </li>
                <li className="flex items-center justify-between gap-3 py-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="size-2 shrink-0 rounded-full bg-ok/70" aria-hidden="true" />
                    <span className="k-row__title">工具定义</span>
                  </span>
                  <span className="shrink-0 text-[12px] text-muted">约 {ctx.toolTokens} tokens</span>
                </li>
                <li className="flex items-center justify-between gap-3 py-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="size-2 shrink-0 rounded-full bg-fg/60" aria-hidden="true" />
                    <span className="k-row__title">对话历史</span>
                    <span className="k-row__meta">（{ctx.messages} 条参与）</span>
                  </span>
                  <span className="shrink-0 text-[12px] text-muted">约 {ctx.historyTokens} tokens</span>
                </li>
                <li className="flex items-center justify-between gap-3 py-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="size-2 shrink-0 rounded-full bg-warn" aria-hidden="true" />
                    <span className="k-row__title">附件图片</span>
                  </span>
                  <span className="shrink-0 text-[12px] text-muted">约 {ctx.attachmentTokens} tokens</span>
                </li>
              </ul>

              <p className="k-hint mt-3">这是下一次请求的本地预算预览，不是上一条回复的账单。逐次实际发送量与上游用量见下方明细；工具续答会重复计入输入。</p>
              {ctx.overBudget && (
                <p className="k-hint mt-3 text-warn">
                  系统提示词和工具已经超过你设的 {ctx.budget} tokens，留给聊天历史的空间很少。可以调高预算，或减少常驻的世界书条目。
                </p>
              )}

              {ctx.hasSummary && (
                <p className="k-hint mt-3">
                  更早的对话已经压成摘要（约 {ctx.summaryTokens} tokens）继续带着走 ——
                  原文不再发出，
                  <span className="font-medium text-fg">省了约 {ctx.summarySaved} tokens</span>
                  。摘要可能遗漏细节，可在对话页顶部查看、修改。
                </p>
              )}

              {ctx.folded > 0 && (
                <p className="k-hint mt-3">
                  这一轮有 <span className="font-medium text-fg">{ctx.folded}</span> 条更早的消息
                  没有发出去
                  {ctx.foldedIntosummary > 0 ? (
                    <>
                      —— 其中约 <span className="font-medium text-fg">{ctx.foldedIntosummary}</span> 条
                      已经压进上面的摘要里，剩下的本地仍然保留、只是这一轮不带。
                    </>
                  ) : (
                    "（本地仍然保留）。"
                  )}
                </p>
              )}
            </>
          )}
        </div>
      </section>

      <section className="mt-5">
        <div className="k-card divide-y divide-line">
          <div className="pb-1"><p className="k-row__title">日常上下文与摘要</p></div>
          <ContextPolicySettings />
        </div>
      </section>

      {/* 回忆 */}
      <section className="mt-5">
        <div className="k-card divide-y divide-line">
          <div className="pb-1">
            <p className="k-row__title">回忆</p>
            <p className="k-row__meta">聊天时从旧记忆与旧摘要里挑相关的小块带回来，不整段塞</p>
          </div>
          {/* 旧记忆/旧摘要的检索（2026-11 记忆细化）：只把命中那一小块带回来 */}
          <Row
            label="对话时参考记忆与摘要"
            hint="关掉后不翻旧记忆、旧摘要；当前对话最近一段摘要仍会接上，不然会断片。"
            checked={settings.recallEnabled !== false}
            onChange={(value) => patch({ recallEnabled: value })}
          />
          <SliderRow
            label="回忆量"
            value={settings.recallBudget ?? 800}
            min={400}
            max={1600}
            step={400}
            unit=" tokens"
            disabled={settings.recallEnabled === false}
            onChange={(value) => patch({ recallBudget: value })}
          />
          <Row
            label="二次检索"
            hint="遇到「之前那个模板」这类没讲清的说法时，会多查一次旧摘要。关掉可减少无关回忆。"
            checked={settings.recallHop !== false}
            onChange={(value) => patch({ recallHop: value })}
          />
        </div>

        <RemoteMemorySettings />
        <div className="k-card mt-3">
          <p className="k-row__title">更早的对话（摘要）</p>
          <p className="k-row__meta mt-0.5">
            {ctx?.hasSummary
              ? `已经有一份摘要（约 ${ctx.summaryTokens} tokens）—— 原文不再发出，省了约 ${ctx.summarySaved} tokens。`
              : `开启自动折叠后，未摘要原文达到约 ${(settings.summaryEarlyTokens ?? SUMMARY_EARLY_TOKENS).toLocaleString("zh-CN")} tokens 时整理，接近输入预算会提前。`}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={summarizing || !conversationId}
              onClick={() => {
                if (!conversationId) return;
                setSummarizing(true);
                setSummaryMsg("");
                void summarizeNow(conversationId, true)
                  .then((text) => {
                    setSummaryMsg(
                      text
                        ? `摘好了（约 ${text.length} 字）—— 下面就是，点开能看；对话顶部那条线也在。`
                        : "当前会话没有待摘要的文字。",
                    );
                  })
                  .catch(() => {
                    /* 摘要失败不能变成界面报错（纪律：它只是后台的一件小事） */
                    setSummaryMsg("摘要这次没做出来（上游没回或超时了）。过一会儿再点一次。");
                  })
                  .finally(() => setSummarizing(false));
              }}
              className="k-btn"
            >
              {summarizing ? "总结中…" : "现在就总结一次"}
            </button>
            {ctx?.hasSummary && conversationId && (
              <button
                type="button"
                onClick={() => useApp.getState().clearSummary(conversationId)}
                className="k-btn text-muted"
              >
                删掉摘要
              </button>
            )}
          </div>

          {/* 点完的那句话 + 现在这版摘要的正文（不用跑去对话顶部找） */}
          {summaryMsg && <p className="mt-2 text-[11px] leading-4 text-ok">{summaryMsg}</p>}
          {activeSummaryText && (
            <details className="mt-2">
              <summary className="cursor-pointer text-[12px] text-muted">
                现在这版摘要（约 {activeSummaryText.length} 字）· 点开看
              </summary>
              <p className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap text-[12px] leading-5 text-muted">
                {activeSummaryText}
              </p>
            </details>
          )}
        </div>
      </section>

      <RequestUsage entries={requestLog} onClear={() => useApp.getState().clearRequestLog()} />

      {/* 思考链归档已经删掉（回复时当场就能看到，再存一份纯占地方）。
          老数据在加载时已经清空，这里不再有这一块。 */}

      {/* 存储方式（实验开关，PH3） */}
      <StorageModeCard />

      {/* 本地存储 */}
      <section className="mt-5">
        <div className="k-card">
          {!store ? (
            <p className="text-[12px] text-subtle">统计中…</p>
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
                    ⚠️ 上次是从备份恢复的 —— 主存档当时读不出来（原文件已保留，可去「数据」导出）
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

      <div className="h-6" />
    </div>
  );
}
