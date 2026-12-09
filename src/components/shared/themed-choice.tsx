import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown } from "lucide-react";
import { useState } from "react";
import { useDismissable } from "@/lib/dismiss-stack";
import { materialOf } from "@/lib/material";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";

type Choice<T extends string> = { value: T; label: string };

export function ThemedChoice<T extends string>({ label, value, options, onChange, placeholder, disabled, className }: {
  label: string; value: T; options: readonly Choice<T>[]; onChange: (value: T) => void;
  placeholder?: string; disabled?: boolean; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const liquid = useApp((state) => materialOf(state.settings) === "liquid");
  useDismissable(open, () => setOpen(false));
  return <Dropdown.Root open={open} onOpenChange={setOpen} modal={false}>
    <Dropdown.Trigger asChild>
      <button type="button" aria-label={label} disabled={disabled}
        className={cn("inline-flex min-h-11 min-w-0 items-center justify-between gap-2 rounded-xl border border-line bg-chip px-3 text-left text-sm text-fg", className)}>
        <span className="truncate">{options.find((option) => option.value === value)?.label ?? placeholder ?? label}</span>
        <ChevronDown size={15} className="shrink-0 text-muted" />
      </button>
    </Dropdown.Trigger>
    <Dropdown.Portal>
      <Dropdown.Content aria-label={label} sideOffset={6} align="start" collisionPadding={10}
        className={cn("z-[235] max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-[var(--radix-dropdown-menu-trigger-width)] max-w-[calc(100vw-1.25rem)] overflow-y-auto rounded-2xl border border-line p-1.5 shadow-xl",
          liquid ? "lq-dialog [--lq-dialog-radius:1rem]" : "bg-elevated text-fg")}>
        <Dropdown.RadioGroup value={value} onValueChange={(next) => {
          const option = options.find((item) => item.value === next);
          if (option) onChange(option.value);
        }}>
          {options.map((option) => <Dropdown.RadioItem key={option.value} value={option.value}
            className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm outline-none data-[highlighted]:bg-chip">
            <span className="min-w-0 break-words">{option.label}</span>
            <Dropdown.ItemIndicator><Check size={16} className="shrink-0 text-accent" /></Dropdown.ItemIndicator>
          </Dropdown.RadioItem>)}
        </Dropdown.RadioGroup>
      </Dropdown.Content>
    </Dropdown.Portal>
  </Dropdown.Root>;
}
