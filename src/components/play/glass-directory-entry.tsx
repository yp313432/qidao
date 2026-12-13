import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { useApp } from "@/lib/store";
import { attachDirectoryGlass } from "./directory-glass-renderer";

export function GlassDirectory({ children }: { children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const homeBackground = useApp((s) => s.settings.background);
  const diaryImage = useApp((s) => s.settings.diaryImage);
  const diaryFraming = useApp((s) => s.settings.diaryBackgroundFraming);
  const hasWallpaper = Boolean(diaryImage || homeBackground.image);

  useEffect(() => {
    if (!host.current || !canvas.current || !hasWallpaper) return;
    const wallpaper = document.querySelector<HTMLImageElement>("[data-backdrop=diary] > img")
      ?? document.querySelector<HTMLImageElement>("[data-backdrop=home] > img");
    if (wallpaper) return attachDirectoryGlass(host.current, canvas.current, wallpaper);
  }, [hasWallpaper, homeBackground, diaryImage, diaryFraming]);

  return (
    <div ref={host} className="glass-directory relative mt-4">
      {hasWallpaper && <canvas ref={canvas} className="glass-directory__surface pointer-events-none absolute inset-0 size-full" aria-hidden="true" />}
      <ul className="relative space-y-2.5">{children}</ul>
    </div>
  );
}

export function GlassDirectoryEntry({ to, title, hint, icon: Icon }: {
  to: LinkProps["to"];
  title: string;
  hint: string;
  icon: LucideIcon;
}) {
  return (
    <li>
      <Link to={to} className="lq-glass glass-directory__entry flex items-center gap-3 px-4 py-3.5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl border border-line bg-chip">
          <Icon size={18} className="text-accent" strokeWidth={1.7} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-serif text-[15px]">{title}</span>
          <span className="glass-directory__hint mt-1 block text-[11px] leading-4 text-subtle">{hint}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden="true" />
      </Link>
    </li>
  );
}
