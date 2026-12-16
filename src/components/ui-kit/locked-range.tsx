import { useState, type ComponentProps } from "react";
import { Lock, LockOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { KButton } from "./k-button";

type LockedRangeProps = Omit<ComponentProps<"input">, "type" | "aria-label"> & {
  label: string;
  lockedByGroup?: boolean;
};

export function LockedRange({
  label,
  disabled,
  lockedByGroup,
  className,
  onChange,
  ...input
}: LockedRangeProps) {
  const [ownLocked, setOwnLocked] = useState(true);
  const locked = lockedByGroup ?? ownLocked;
  const inactive = locked || disabled;
  const Icon = locked ? Lock : LockOpen;
  const action = `${locked ? "解锁" : "锁定"}${label}`;

  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <input
        {...input}
        type="range"
        aria-label={label}
        className={cn(className, "min-w-0 flex-1", inactive && "pointer-events-none")}
        disabled={inactive}
        onChange={inactive ? undefined : onChange}
      />
      {lockedByGroup === undefined && (
        <KButton
          variant="icon"
          className="shrink-0"
          aria-label={action}
          title={action}
          disabled={disabled}
          onClick={() => setOwnLocked((value) => !value)}
        >
          <Icon aria-hidden="true" />
        </KButton>
      )}
    </span>
  );
}
