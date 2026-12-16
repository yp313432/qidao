import { useCallback, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useDismissable } from "@/lib/dismiss-stack";
import { useApp } from "@/lib/store";
import { inStoryWindow, storyWindowName } from "@/lib/story";
import { isLive } from "@/lib/memory";
import { checkOrigin } from "@/lib/memory-turn";
import { blockToRecallable, summaryBlockRefs, verifiedSummaryQuote } from "@/lib/summary-blocks";
import { summaryEntries } from "@/lib/summary-library";
import { shortHash } from "@/lib/tokens";
import type { ChatMessage } from "@/lib/types";

type SourceCard = {
  id: string;
  title: string;
  detail?: string;
  text?: string;
  quote?: string;
  window?: string;
  date?: Date;
};

const sourceDate = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" });

export function RecallSourceDeck({
  ids,
  trace,
  trigger,
  onClose,
}: {
  ids: string[];
  trace?: ChatMessage["recallTrace"];
  trigger: HTMLButtonElement;
  onClose: () => void;
}) {
  const conversations = useApp((state) => state.conversations);
  const memories = useApp((state) => state.memories);
  const title = useRef<HTMLHeadingElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  useDismissable(true, onClose);

  const cards = useMemo(() => {
    const refs = new Map(summaryBlockRefs(conversations).map((ref) => [ref.id, ref]));
    const entries = new Map(summaryEntries(conversations).map((entry) => [entry.id, entry]));
    const chats = new Map(conversations.map((chat) => [chat.id, chat]));
    const traced = new Map(trace?.map((item) => [item.id, item]));
    return ids.map((id): SourceCard => {
      const item = traced.get(id);
      const ref = refs.get(id);
      const entry = entries.get(ref?.summaryId ?? id);
      const isSummary = !item || id.startsWith("block:") || id.startsWith("summary:");
      const memory = ref || entry ? undefined : memories.find((record) => record.id === id && isLive(record));
      const sourceId = ref?.conversationId ?? entry?.conversationId;
      const source = sourceId ? chats.get(sourceId) : undefined;
      const quote = ref && verifiedSummaryQuote(ref, source);
      const memoryText = memory && checkOrigin(conversations, memory.origin) ? memory.content.trim() : undefined;
      let text = entry?.summary.text.trim() ?? memoryText;
      if (ref) {
        text = item ? blockToRecallable(ref).content.trim() : ref.text;
        if (ref.source && !quote) text = undefined;
      }
      if (item && text && shortHash(text) !== item.hash) text = undefined;
      const storyId = source?.storyId;
      const window = storyId
        ? storyWindowName(conversations.filter((chat) => inStoryWindow(chat, storyId, source.storyWindow?.id)))
        : source?.title.trim();
      const updatedAt = ref?.updatedAt ?? entry?.summary.updatedAt ?? memory?.updatedAt;
      const date = typeof updatedAt === "number" ? new Date(updatedAt) : undefined;
      return {
        id,
        title: isSummary ? entry?.summary.title?.trim() || "旧摘要" : "记忆库",
        detail: item ? `${isSummary ? "摘要" : "记忆"} · ${item.route}` : undefined,
        text: item ? text?.slice(0, item.length) : memory ? text?.slice(0, 180) : text,
        quote: text && quote ? quote.quote : undefined,
        window,
        date: date && Number.isFinite(date.getTime()) ? date : undefined,
      };
    });
  }, [conversations, ids, memories, trace]);

  const fitTrack = useCallback((card: HTMLElement | null) => {
    const rail = card?.parentElement;
    if (!rail || !card) return;
    const fit = () => rail.style.setProperty("--active-ticket-height", `${card.offsetHeight}px`);
    const observer = new ResizeObserver(fit);
    observer.observe(card);
    fit();
    return () => observer.disconnect();
  }, []);

  function goTo(index: number) {
    const rail = track.current;
    const first = rail?.children[0] as HTMLElement | undefined;
    const card = rail?.children[index] as HTMLElement | undefined;
    if (rail && first && card) rail.scrollTo({ left: card.offsetLeft - first.offsetLeft });
  }

  function syncActive() {
    const rail = track.current;
    if (!rail || rail.children.length < 2) return;
    const first = rail.children[0] as HTMLElement;
    const second = rail.children[1] as HTMLElement;
    const step = second.offsetLeft - first.offsetLeft;
    if (step > 0)
      setActive(Math.max(0, Math.min(cards.length - 1, Math.round(rail.scrollLeft / step))));
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="k-source-deck-scrim" />
        <Dialog.Content
          className="k-source-deck"
          style={{ pointerEvents: "none" }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            title.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (trigger.isConnected) trigger.focus({ preventScroll: true });
          }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            goTo(active + (event.key === "ArrowRight" ? 1 : -1));
          }}
        >
          <header className="k-source-deck__head">
            <Dialog.Title ref={title} tabIndex={-1} className="k-source-deck__title">
              记忆召回
            </Dialog.Title>
            <Dialog.Close className="k-btn k-btn--icon k-source-deck__close" aria-label="关闭记忆召回">
              <X />
            </Dialog.Close>
          </header>
          <Dialog.Description className="sr-only">
            左右滑动或使用方向键切换来源。点空白处关闭。
          </Dialog.Description>
          <div
            ref={track}
            className="k-source-deck__track"
            onScroll={syncActive}
            onClick={(event) => {
              if (event.target === event.currentTarget) onClose();
            }}
          >
            {cards.map((card, index) => (
              <article key={card.id} ref={index === active ? fitTrack : undefined}
                className="k-source-deck__card" data-active={index === active}
                data-stub={card.window || card.date ? "" : undefined}>
                <h3 className="k-source-deck__label">{card.title}</h3>
                <div className="k-source-deck__excerpt" tabIndex={index === active ? 0 : -1}>
                  {card.detail && <p className="opacity-70">{card.detail}</p>}
                  <p>{card.text ?? "原记录已变化或不可用。"}</p>
                  {card.quote && card.quote !== card.text && (
                    <blockquote>「{card.quote}」</blockquote>
                  )}
                </div>
                {(card.window || card.date) && (
                  <footer className="k-source-deck__stub">
                    {card.window && <span>{card.window}</span>}
                    {card.date && <time dateTime={card.date.toISOString()}>{sourceDate.format(card.date)}</time>}
                  </footer>
                )}
                {index !== active && (
                  <button
                    type="button"
                    className="k-source-deck__peek"
                    tabIndex={-1}
                    aria-label={`查看第 ${index + 1} 条来源`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => goTo(index)}
                  />
                )}
              </article>
            ))}
          </div>
          {cards.length > 1 && (
            <div className="k-source-deck__pages">
              <button
                type="button"
                className="k-btn k-btn--icon"
                aria-label="上一条来源"
                disabled={active === 0}
                onClick={() => goTo(active - 1)}
              >
                <ChevronLeft />
              </button>
              <span aria-live="polite" aria-label={`第 ${active + 1} 条，共 ${cards.length} 条`}>
                {active + 1} / {cards.length}
              </span>
              <button
                type="button"
                className="k-btn k-btn--icon"
                aria-label="下一条来源"
                disabled={active === cards.length - 1}
                onClick={() => goTo(active + 1)}
              >
                <ChevronRight />
              </button>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
