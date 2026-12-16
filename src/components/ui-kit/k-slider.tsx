import { cn } from "@/lib/utils";
import { LockedRange } from "./locked-range";

/**
 * 滑杆行 —— `.k-field` + `.k-range`。
 *
 * 一行 = 左边名字、右边当前值、下面一根滑杆（热区撑到 44px，手指按得住）。
 *
 * 滑杆右侧使用标准锁定按钮。
 */
export function KSlider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  disabled,
  lockedByGroup,
  onChange,
  className,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** 值后面跟的单位：`px` / `%` / 空 */
  unit?: string;
  disabled?: boolean;
  lockedByGroup?: boolean;
  onChange: (value: number) => void;
  className?: string;
}) {
  /** 0.05 这种步长会算出 0.30000000000000004，四舍五入到两位再显示 */
  const shown = Math.round(value * 100) / 100;
  return (
    <div data-off={disabled || lockedByGroup ? "true" : undefined} className={cn("k-field", className)}>
      <span className="k-field__head">
        <span>{label}</span>
        <span className="k-field__val">
          {shown}
          {unit}
        </span>
      </span>
      <LockedRange
        label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        lockedByGroup={lockedByGroup}
        onChange={(e) => onChange(Number(e.target.value))}
        className="k-range"
      />
    </div>
  );
}
