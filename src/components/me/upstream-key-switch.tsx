import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { upstreamKeyLabel, type UpstreamKey } from "@/lib/upstream-directory";

export function UpstreamKeySwitch({
  keys,
  value,
  disabled,
  onPick,
}: {
  keys: UpstreamKey[];
  value: string;
  disabled: boolean;
  onPick: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!keys.length && !value.trim()) return null;
  const current = upstreamKeyLabel(value, keys);
  return (
    <div className="space-y-1">
      {keys.length ? (
        <button
          type="button"
          className="k-row flex w-full items-center justify-between gap-2 text-left"
          disabled={disabled}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="min-w-0">
            <span className="block">切换密钥</span>
            <span className="block break-all text-xs text-muted">当前 · {current}</span>
          </span>
          <ChevronDown className="size-4 shrink-0" />
        </button>
      ) : (
        <p className="k-note">当前 · {current}</p>
      )}
      {open && keys.length > 0 && (
        <div className="rounded-xl border border-line p-1" role="group" aria-label="已记住的密钥">
          {keys.map((key) => (
            <button
              key={key.id}
              type="button"
              className="k-row flex w-full items-center justify-between gap-2 text-left"
              disabled={disabled}
              aria-pressed={value.trim() === key.value}
              onClick={() => {
                onPick(key.value);
                setOpen(false);
              }}
            >
              <span className="break-all">{upstreamKeyLabel(key.value, keys)}</span>
              {value.trim() === key.value && <Check className="size-4 shrink-0" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
