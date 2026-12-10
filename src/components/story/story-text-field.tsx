import * as Dialog from "@radix-ui/react-dialog";
import { Maximize2 } from "lucide-react";
import { useId, useState } from "react";
import { KButton } from "@/components/ui-kit";
import { useDismissable } from "@/lib/dismiss-stack";
import { materialOf } from "@/lib/material";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";

const textBox = "w-full rounded-xl border border-line bg-chip px-3 py-2.5 text-base leading-relaxed text-fg outline-none focus:border-accent";

export function StoryTextField({ label, value, onChange, maxLength, rows = 5, placeholder, title = label }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  rows?: number;
  placeholder?: string;
  title?: string;
}) {
  const id = useId();
  const liquid = useApp((state) => materialOf(state.settings) === "liquid");
  const [draft, setDraft] = useState<string>();
  const open = draft !== undefined;

  useDismissable(open, () => setDraft(undefined));

  return <Dialog.Root open={open} onOpenChange={(next) => setDraft(next ? value : undefined)}>
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-muted">{label}</label>
        <Dialog.Trigger asChild>
          <button type="button" aria-label={`全屏编辑${title}`}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-accent hover:bg-chip focus-visible:outline-2">
            <Maximize2 size={14} aria-hidden="true" />全屏编辑
          </button>
        </Dialog.Trigger>
      </div>
      <textarea id={id} className={cn(textBox, "block resize-y sm:text-sm")} value={value} rows={rows}
        maxLength={maxLength} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
    </div>
    <Dialog.Portal>
      <Dialog.Overlay className={cn("fixed inset-0 z-[200]", liquid ? "lq-dialog-scrim" : "bg-black/35")} />
      <Dialog.Content onPointerDownOutside={(event) => event.preventDefault()} aria-describedby={undefined}
        className={cn(
          "fixed inset-x-0 top-[var(--q-viewport-top,0px)] z-[201] mx-auto flex h-[var(--q-viewport-height,100dvh)] w-full max-w-3xl flex-col overflow-hidden text-fg shadow-xl sm:mt-4 sm:h-[calc(var(--q-viewport-height,100dvh)-2rem)] sm:rounded-[26px] sm:border sm:border-line",
          liquid ? "lq-dialog [--lq-dialog-radius:0px] [--lq-dialog-blur:var(--aster-blur)] sm:[--lq-dialog-radius:26px]" : "bg-elevated",
        )}>
        <header className="grid shrink-0 grid-cols-[4.5rem_minmax(0,1fr)_4.5rem] items-center gap-2 border-b border-line px-4 pt-[var(--q-inset-top,env(safe-area-inset-top,0px))] sm:px-5 sm:pt-0">
          <Dialog.Close className="min-h-12 justify-self-start px-1 text-sm text-muted">取消</Dialog.Close>
          <Dialog.Title className="truncate text-center font-serif text-base font-semibold sm:text-lg">{title}</Dialog.Title>
          <KButton variant="primary" className="my-2 justify-self-end" onClick={() => {
            if (draft !== undefined && draft !== value) onChange(draft);
            setDraft(undefined);
          }}>完成</KButton>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 pt-3 pb-[max(0.75rem,var(--q-inset-bottom,env(safe-area-inset-bottom,0px)))] sm:px-5">
          <textarea aria-label={title} value={draft ?? ""} maxLength={maxLength} placeholder={placeholder}
            className={cn(textBox, "min-h-0 flex-1 resize-none bg-[color-mix(in_oklab,var(--aster-bg)_94%,var(--aster-chip))] px-4 py-3")}
            onChange={(event) => setDraft(event.target.value)} />
          <span className="shrink-0 self-end text-xs tabular-nums text-muted">{draft?.length ?? 0} / {maxLength}</span>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
