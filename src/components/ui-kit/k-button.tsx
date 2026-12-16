import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** 执行操作的标准按钮：普通、主要和纯图标。 */
export function KButton({
  variant = "default",
  block,
  className,
  type = "button",
  ...rest
}: ComponentProps<"button"> & {
  variant?: "default" | "primary" | "icon";
  /** 撑满一行 */
  block?: boolean;
}) {
  return (
    <button
      type={type}
      className={cn(
        "k-btn",
        variant === "primary" && "k-btn--primary",
        variant === "icon" && "k-btn--icon",
        block && "k-btn--block",
        className,
      )}
      {...rest}
    />
  );
}
