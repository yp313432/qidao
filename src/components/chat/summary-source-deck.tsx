import { useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useDismissable } from "@/lib/dismiss-stack";
import { useApp } from "@/lib/store";
import { summaryBlockRefs, verifiedSummaryQuote } from "@/lib/summary-blocks";

type SourceCard = {
  id: string;
  label: string;
  text?: string;
  quote?: string;
};

export function SummarySourceDeck({
  ids,
  trigger,
  onClose,
}: {
  ids: string[];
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
    return ids.map((id): SourceCard => {
      const ref = refs.get(id);
      if (!ref) {
        const memory = memories.find((item) => item.id === id && item.status === "active");
        return {
          id,
          label: memory?.tags?.[0] || "旧聊",
          text: memory?.content.trim().slice(0, 180),
        };
      }
      const source = conversations.find((item) => item.id === ref.conversationId);
      return {
        id,
        label: ref.tags[0] || ref.conversationTitle || "旧聊",
        text: ref.text,
        quote: verifiedSummaryQuote(ref, source)?.quote,
      };
    });
  }, [conversations, ids, memories]);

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
          <Dialog.Title ref={title} tabIndex={-1} className="k-source-deck__title">
            摘要来源
          </Dialog.Title>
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
              <article key={card.id} className="k-source-deck__card" data-active={index === active}>
                <div className="k-source-deck__label">{card.label}</div>
                <div className="k-source-deck__excerpt" tabIndex={index === active ? 0 : -1}>
                  <p>{card.text ?? "这条来源的相关片段已不可用。"}</p>
                  {card.quote && card.quote !== card.text && (
                    <blockquote>「{card.quote}」</blockquote>
                  )}
                </div>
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
