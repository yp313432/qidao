import { useEffect, useMemo, useRef, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { Search, Sparkles, X } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { chatModeSettings } from "@/lib/chat-mode-settings";
import { summarizeNow } from "@/lib/summarizer";
import { summaryEntries } from "@/lib/summary-library";
import { blockIndexOf, summaryIdOfBlock } from "@/lib/summary-blocks";
import { looseSummaryBlocks, SUMMARY_EARLY_TOKENS } from "@/lib/summary";
import { useApp } from "@/lib/store";
import { dailyConversation, inConversationScope, inStoryWindow, latestStoryChapter } from "@/lib/story";
import { chatFontPx } from "@/lib/ux";
import "./summary-list.css";

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

export function SummaryList({ scope }: { scope?: { storyId: string; windowId?: string; windowTitle: string } } = {}) {
  const conversations = useApp((state) => state.conversations);
  const activeId = useApp((state) => state.activeId);
  const stories = useApp((state) => state.stories);
  const lastDailyChatId = useApp((state) => state.lastDailyChatId);
  const settings = useApp((state) => state.settings);
  const fontSize = useApp((state) => chatFontPx(state.settings.chatFontSize));
  const routeHash = useRouterState({ select: (state) => state.location.hash });
  const embedded = scope !== undefined;
  const source = embedded ? "" : routeHash;
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [selection, setSelection] = useState<{ source: string; id: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const panelScroll = useRef<HTMLElement>(null);
  const hashId = (source ?? "").replace(/^#/, "");
  const targetId = hashId.startsWith("block:") ? summaryIdOfBlock(hashId) : hashId;
  const targetChat = conversations.find((chat) => targetId?.startsWith(`summary:${chat.id}:`));
  const storyId = scope?.storyId ?? targetChat?.storyId;
  const windowId = scope ? scope.windowId : targetChat?.storyWindow?.id;
  const story = stories.find((item) => item.id === storyId);
  const { autoCompact, summaryEvery, summaryEarlyTokens } = chatModeSettings(settings, Boolean(storyId));
  const scoped = useMemo(() => conversations.filter((chat) => storyId
    ? inStoryWindow(chat, storyId, windowId) : inConversationScope(chat)), [conversations, storyId, windowId]);
  const entries = useMemo(() => summaryEntries(scoped), [scoped]);
  const needle = query.trim().toLowerCase();
  const visible = entries.filter(({ title, summary }) =>
    [title, summary.title, summary.text, ...(summary.blocks ?? []).map((block) => block.text)]
      .join("\n").toLowerCase().includes(needle),
  );
  const rawId = selection?.source === hashId ? selection.id : hashId;
  const selectedId = rawId?.startsWith("block:") ? summaryIdOfBlock(rawId) : rawId;
  const targetBlock = rawId?.startsWith("block:") ? blockIndexOf(rawId) : -1;
  const selected = entries.find((entry) => entry.id === selectedId);
  const selectedBlocks = selected
    ? selected.summary.blocks ?? looseSummaryBlocks(selected.summary.text)
    : [];
  const active = storyId
    ? scoped.find((chat) => chat.id === activeId) ?? latestStoryChapter(scoped)
    : dailyConversation({ conversations, activeId, lastDailyChatId });

  useEffect(() => {
    if (embedded) { panelScroll.current?.scrollTo(0, 0); return; }
    if (!dialog.current) return;
    if (!selectedId || !dialog.current.querySelector("[data-summary-body]")) {
      dialog.current.close();
      return;
    }
    if (!dialog.current.open) dialog.current.showModal();
    /* 焦点给对话框本身，别落在关闭键上（否则打开就有一圈「调试框」似的焦点环） */
    dialog.current.focus({ preventScroll: true });
    dialog.current.querySelector("[data-summary-body]")?.scrollTo(0, 0);
    /* 从"摘要来源"进来时，直接滚到命中的那一块（只滚一次，不打断用户翻看） */
    if (targetBlock >= 0) {
      requestAnimationFrame(() => {
        dialog.current?.querySelector(`[data-block="${targetBlock}"]`)?.scrollIntoView({ block: "center" });
      });
    }
  }, [embedded, selectedId, selected?.id, targetBlock]);

  function close() {
    dialog.current?.close();
    setSelection({ source: hashId, id: "" });
  }

  async function summarize() {
    if (!active || busy) return;
    setBusy(true);
    setNotice("");
    try {
      if (!(await summarizeNow(active.id, true))) {
        setNotice("当前会话没有可保存的新摘要。");
        return;
      }
      setQuery("");
      const newest = summaryEntries(useApp.getState().conversations)
        .find((entry) => entry.conversationId === active.id && entry.latest);
      setSelection({ source: hashId, id: newest?.id ?? "" });
      setNotice("摘要已保存。");
    } catch {
      setNotice("摘要生成失败，请稍后重试。原文仍保留。");
    } finally {
      setBusy(false);
    }
  }

  const reading = selected && (
    <div className={scope ? "summary-library__reading story-summary-reading" : "summary-library__reading"}>
      <header>
        <div>
          <h2 id="summary-reading-title">{selected.summary.title || "旧摘要"}</h2>
          <time>{dateFormat.format(selected.summary.updatedAt)}</time>
        </div>
        <button type="button" aria-label="关闭摘要" onClick={close}><X size={22} /></button>
      </header>
      <div data-summary-body tabIndex={0}>
        {selectedBlocks.length > 0 && (
          <>
            <p className="summary-library__blocks-title">一件一件的小事</p>
            <ol className="summary-library__blocks">
              {selectedBlocks.map((block, index) => (
                <li key={`${block.text}-${index}`} data-block={index} data-active={index === targetBlock}>
                  <span className="summary-library__block-meta">
                    {block.at ? <time>{block.at}</time> : null}
                    {block.tags?.length ? <em>{block.tags.join(" · ")}</em> : null}
                  </span>
                  <span>{block.text}</span>
                </li>
              ))}
            </ol>
            <p className="summary-library__blocks-title">整段摘要</p>
          </>
        )}
        <p className="summary-library__full">{selected.summary.text}</p>
      </div>
    </div>
  );

  return (
    <section ref={panelScroll} className={`summary-library flex min-h-0 flex-1 flex-col overflow-y-auto${scope ? " summary-library--story" : ""}`} style={{ fontSize }}>
      {!scope && <PageHeader title={story ? `${story.title} · 摘要库` : "摘要库"} />}
      {scope && <p className="summary-library__scope">{story?.title} · {scope.windowTitle}</p>}
      {(!scope || !selected) && <div className="summary-library__content">
        <div className="summary-library__actions">
          <label>
            <Search size={16} aria-hidden="true" />
            <input type="search" aria-label="搜索摘要" value={query}
              onChange={(event) => setQuery(event.target.value)} placeholder="搜索摘要" />
          </label>
          <button type="button" disabled={busy || !active || active.incognito} onClick={() => void summarize()}>
            <Sparkles size={16} aria-hidden="true" />
            {busy ? "正在写摘要…" : "让 AI 写摘要"}
          </button>
        </div>
        {notice && <p className="summary-library__note" role="status">{notice}</p>}
        <p className="summary-library__note">{autoCompact === false ? "自动摘要已关闭，可手动生成。"
          : `自动摘要 · 较早原文约 ${(summaryEarlyTokens ?? SUMMARY_EARLY_TOKENS).toLocaleString("zh-CN")} tokens 或 ${summaryEvery ?? 50} 条，接近上下文预算时提前整理。`}</p>
        {!visible.length && <p className="summary-library__empty">{needle ? "没有匹配的摘要" : "还没有摘要"}</p>}
        <ol className="summary-library__trail">
          {visible.map(({ id, summary, title }, index) => (
            <li key={id} id={id} data-side={index % 2 ? "right" : "left"}>
              {index < visible.length - 1 && (
                <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
                  <path pathLength={1} d={index % 2
                    ? "M 78 0 C 78 52, 22 48, 22 100"
                    : "M 22 0 C 22 52, 78 48, 78 100"} />
                </svg>
              )}
              <button type="button" aria-haspopup={embedded ? undefined : "dialog"} data-lit={id === selectedId}
                onClick={() => setSelection({ source, id })}>
                <i aria-hidden="true" />
                <span>
                  <strong>{summary.title || "旧摘要"}</strong>
                  {story && <span className="text-xs text-muted">{title}</span>}
                  <time>{dateFormat.format(summary.updatedAt)}</time>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>}
      {scope && selected && reading}
      {!scope && <dialog ref={dialog} className="summary-library__dialog" aria-labelledby="summary-reading-title" tabIndex={-1}
        onCancel={(event) => { event.preventDefault(); close(); }}
        onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
        {reading}
      </dialog>}
    </section>
  );
}
