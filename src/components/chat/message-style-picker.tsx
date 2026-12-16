import { KOpt } from "@/components/ui-kit";
import type { MessageStyle } from "@/lib/types";
import { cn } from "@/lib/utils";

export function MessageStylePicker({ label, value = "bubble", onChange, className }: {
  label: string;
  value?: MessageStyle;
  onChange: (value: MessageStyle) => void;
  className?: string;
}) {
  return <div className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-1", className)}>
    <span className="text-sm">{label}</span>
    <div role="group" aria-label={label} className="inline-flex gap-1">
      <KOpt active={value === "bubble"} type="button" aria-pressed={value === "bubble"}
        onClick={() => onChange("bubble")}>气泡</KOpt>
      <KOpt active={value === "plain"} type="button" aria-pressed={value === "plain"}
        onClick={() => onChange("plain")}>无气泡</KOpt>
    </div>
  </div>;
}
