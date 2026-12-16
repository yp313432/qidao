import { KButton } from "@/components/ui-kit";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useApp } from "@/lib/store";
import { isSolid, materialOf } from "@/lib/material";
import { cn } from "@/lib/utils";
import { pushDismiss } from "@/lib/dismiss-stack";

export function UpstreamSettingsSheet({
  title,
  children,
  onClose,
  footer,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
}) {
  const paper = useApp((state) => isSolid(state.settings));
  const liquid = useApp((state) => materialOf(state.settings) === "liquid");
  const sheet = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => pushDismiss(() => close.current()), [title]);
  useEffect(() => {
    const previous = document.activeElement;
    sheet.current?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div
      className="fixed inset-x-0 z-[115] flex items-end justify-center"
      style={{ top: "var(--q-viewport-top, 0px)", height: "var(--q-viewport-height, 100%)" }}
    >
      <button
        type="button"
        aria-label="关闭弹层"
        onClick={onClose}
        className={cn("absolute inset-0", liquid ? "lq-dialog-scrim" : "bg-black/45")}
      />
      <section
        ref={sheet}
        tabIndex={-1}
        aria-modal="true"
        role="dialog"
        aria-label={title}
        className={cn(
          "relative flex max-h-[93%] w-full max-w-lg flex-col rounded-t-3xl border border-line bg-surface text-fg outline-none",
          paper && "solid-paper-controls pink-prompt",
          liquid && "lq-dialog lq-dialog--sheet",
        )}
      >
        <header className="flex shrink-0 items-center justify-between border-b border-line px-4 py-2">
          <h2 className="text-sm font-semibold">{title}</h2>
          <KButton variant="icon"
            type="button"
            aria-label="关闭"
            onClick={onClose}
          >
            <X className="size-4" />
          </KButton>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{children}</div>
        {footer && <footer className="shrink-0 border-t border-line px-4 py-3">{footer}</footer>}
      </section>
    </div>,
    document.body,
  );
}
