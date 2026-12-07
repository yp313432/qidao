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
    <div role="group" aria-label={label} className="inline-flex rounded-full bg-chip p-0.5">
      <button type="button" aria-pressed={value === "bubble"}
        className={cn("min-h-9 rounded-full px-3 text-sm", value === "bubble" && "bg-accent text-white")}
        onClick={() => onChange("bubble")}>气泡</button>
      <button type="button" aria-pressed={value === "plain"}
        className={cn("min-h-9 rounded-full px-3 text-sm", value === "plain" && "bg-accent text-white")}
        onClick={() => onChange("plain")}>无气泡</button>
    </div>
  </div>;
}
