import { createContext, useContext, useState, type ComponentProps, type ReactNode } from "react";
import { Lock, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { KButton } from "./k-button";

const RangeLocked = createContext(true);

export function RangeLockGroup({
  label,
  children,
  disabled,
  className,
}: {
  label: string;
  children: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const [unlocked, setUnlocked] = useState(false);
  return (
    <RangeLocked.Provider value={disabled || !unlocked}>
      <div role="group" aria-label={label} className={cn("k-range-group", className)}>
        <div className="k-hstack justify-between">
          <span className="k-hint">{unlocked && !disabled ? "正在调整" : "已锁定"}</span>
          <KButton
            variant={unlocked ? "primary" : "default"}
            aria-label={`${unlocked ? "锁定" : "解锁"}${label}`}
            disabled={disabled}
            onClick={() => setUnlocked((value) => !value)}
          >
            {unlocked ? <Lock aria-hidden="true" /> : <SlidersHorizontal aria-hidden="true" />}
            {unlocked ? "锁定" : "调整"}
          </KButton>
        </div>
        {children}
      </div>
    </RangeLocked.Provider>
  );
}

export function useRangeLocked() {
  return useContext(RangeLocked);
}

type LockedRangeProps = Omit<ComponentProps<"input">, "type" | "aria-label"> & {
  label: string;
};

export function LockedRange({ label, disabled, className, onChange, ...input }: LockedRangeProps) {
  const inactive = useRangeLocked() || disabled;
  return (
    <input
      {...input}
      type="range"
      aria-label={label}
      className={cn(className, "min-w-0 flex-1", inactive && "pointer-events-none")}
      disabled={inactive}
      onChange={inactive ? undefined : onChange}
    />
  );
}
