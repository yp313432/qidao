import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRight, type LucideIcon } from "lucide-react";

export function GlassDirectoryEntry({ to, title, hint, icon: Icon }: {
  to: LinkProps["to"];
  title: string;
  hint: string;
  icon: LucideIcon;
}) {
  return (
    <li>
      <Link to={to} className="lq-glass flex items-center gap-3 px-4 py-3.5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl border border-line bg-chip">
          <Icon size={18} className="text-accent" strokeWidth={1.7} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-serif text-[15px]">{title}</span>
          <span className="mt-1 block text-[11px] leading-4 text-subtle">{hint}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden="true" />
      </Link>
    </li>
  );
}
