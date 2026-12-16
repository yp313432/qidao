import { useApp } from "@/lib/store";
import { useDismissable } from "@/lib/dismiss-stack";
import { useEffect, useMemo, useRef, useState } from "react";
import type { summaryEntries } from "@/lib/summary-library";

import { MemoryUniverse } from "@/plugins/memory-universe/MemoryUniverse";
import { useConstellations } from "@/plugins/memory-universe/adapter/use-constellations";
import { matchSummaryStar } from "@/lib/summary-star";
import { nightSky, tear } from "../../../assets/nebula/orbit.mjs";
type Entry = ReturnType<typeof summaryEntries>[number];
function animated() {
  const mode = useApp.getState().settings.motion;
  return (
    mode === "on" || (mode !== "off" && !matchMedia("(prefers-reduced-motion: reduce)").matches)
  );
}
export function ReadingMoon() {
  return (
    <div className="sl-moon">
      <svg viewBox="0 0 320 104" aria-hidden="true">
        <defs>
          <radialGradient id="slPearl">
            <stop stopColor="#fff5e4" />
            <stop offset="1" stopColor="#d8c1b3" />
          </radialGradient>
          <radialGradient id="slHaze">
            <stop stopColor="#ffedce" stopOpacity=".44" />
            <stop offset="1" stopColor="#ead2f7" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="160" cy="53" r="49" fill="url(#slHaze)" />
        <g fill="none" stroke="#f8e4d1" strokeWidth=".65">
          <ellipse cx="160" cy="53" rx="81" ry="20" transform="rotate(-15 160 53)" opacity=".48" />
          <circle cx="160" cy="53" r="35" opacity=".52" />
          <circle cx="160" cy="53" r="41" strokeDasharray="1 4" />
          <path d="M0 75Q78 47 120 54M200 54Q246 61 320 22" opacity=".35" />
        </g>
        <circle cx="160" cy="53" r="22" fill="url(#slPearl)" />
        <path d="M157 31a22 22 0 0 1 0 44Q185 53 157 31" fill="#766889" opacity=".44" />
        <g fill="#f5e6d9">
          <path d="M96 42q1 9 7 10-6 1-7 10-1-9-7-10 6-1 7-10M224 42q1 9 7 10-6 1-7 10-1-9-7-10 6-1 7-10" />
          <circle cx="60" cy="58" r="2" />
          <circle cx="260" cy="48" r="2" />
          <circle cx="189" cy="24" r="2.3" />
        </g>
      </svg>
    </div>
  );
}
function stamp({ summary }: Entry) {
  const date = new Date(summary.updatedAt);
  return { title: summary.title || "旧摘要", month: date.getMonth() + 1, day: date.getDate() };
}
export function TicketList({
  daily,
  entries,
  onPick,
}: {
  daily: boolean;
  entries: Entry[];
  onPick: (id: string) => void;
}) {
  const task = useRef<AbortController | null>(null);
  const list = useRef<HTMLOListElement>(null);
  useEffect(
    () => () => {
      task.current?.abort();
      task.current = null;
    },
    [daily],
  );
  useEffect(() => {
    const el = list.current,
      root = el?.closest(".summary-library");
    if (!daily || !el || !root || !animated()) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const r = root.getBoundingClientRect();
      for (const button of el.querySelectorAll<HTMLElement>(".ticket")) {
        const rect = button.getBoundingClientRect(),
          dy = (rect.top + rect.height / 2 - r.top) / Math.max(r.height, 1) - 0.52;
        button.style.setProperty(
          "--size",
          String(0.984 + 0.03 * Math.max(0, 1 - Math.abs(dy) * 3.6)),
        );
        button.style.setProperty("--shift", Math.max(-3, Math.min(3, dy * 8)) + "px");
      }
    };
    const scroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    scroll();
    root.addEventListener("scroll", scroll, { passive: true });
    return () => {
      root.removeEventListener("scroll", scroll);
      cancelAnimationFrame(frame);
    };
  }, [entries, daily]);
  async function pick(button: HTMLButtonElement, id: string) {
    if (task.current) return;
    const controller = new AbortController();
    task.current = controller;
    try {
      if (daily && animated()) await tear(button, controller.signal);
    } finally {
      task.current = null;
      if (!controller.signal.aborted && button.isConnected) onPick(id);
    }
  }
  return (
    <ol ref={list} className={daily ? "sl-tickets" : "sl-timeline"}>
      {entries.map((entry, i) => {
        const { id, summary } = entry,
          { title, day, month } = stamp(entry);
        const time = new Date(summary.updatedAt);
        return (
          <li key={id} id={id}>
            <button
              type="button"
              className={daily ? "ticket" : "sl-story-card"}
              style={{ animationDelay: Math.min(i, 5) * 70 + "ms" }}
              onClick={(e) => void pick(e.currentTarget, id)}
            >
              <span className="copy">
                <small>
                  {daily ? time.getFullYear() + "　☽ ◐ ● ◑ ☾　" : time.toLocaleDateString("zh-CN")}{" "}
                  · {time.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
                </small>
                <strong>{title}</strong>
                <span>{summary.text.slice(0, 160)}</span>
                {!daily && <em>{entry.title} · 点开看全文</em>}
              </span>
              {daily && (
                <span className="stub" aria-hidden="true">
                  {String(day).padStart(2, "0")}
                  <em>{month} 月</em>
                  <span className="dial">✧</span>
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
export function StarLink({ entry, entries }: { entry: Entry; entries: Entry[] }) {
  const data = useConstellations();
  const match = useMemo(() => data.memories.find(star => star.summaryId === entry.id || star.steps?.some(step => step.summaryId === entry.id)) ?? matchSummaryStar(entry.summary, data.memories.filter(star => !star.summaryId)), [entry, data]);
  const dialog = useRef<HTMLDialogElement>(null);
  const task = useRef<AbortController | null>(null);
  const [cycle, nextCycle] = useState(0);
  const [phase, setPhase] = useState<"ready" | "flying" | "shown">("ready");
  function close() {
    task.current?.abort();
    task.current = null;
    dialog.current?.querySelector(".sl-flight")?.remove();
    dialog.current?.close();
    nextCycle((c) => c + 1);
    setPhase("ready");
  }
  useEffect(() => () => task.current?.abort(), []);
  useDismissable(phase !== "ready", close);
  async function open() {
    const el = dialog.current;
    if (!el || task.current) return;
    const controller = new AbortController();
    task.current = controller;
    el.showModal();
    setPhase("flying");
    if (animated()) {
      const deck = [entry, ...entries.filter((e) => e.id !== entry.id).slice(0, 3)].map(stamp);
      const layer = await nightSky().fly(el, deck, controller.signal);
      if (controller.signal.aborted) return;
      layer.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 205,
        easing: "ease-out",
        fill: "forwards",
      }).onfinish = () => layer.remove();
    }
    setPhase("shown");
  }
  return (
    <>
      <button type="button" className="sl-star-link" onClick={() => void open()}>
        ✦　{match ? "查看相关记忆 · " + match.title : "进入记忆星云"}
        <i />
      </button>
      <dialog
        ref={dialog}
        className="sl-galaxy"
        aria-label="记忆星云"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onClose={() => {
          if (task.current) close();
        }}
      >
        <MemoryUniverse
          key={cycle}
          memories={data.memories}
          relationships={data.relationships}
          paused={phase !== "shown"}
          focusId={match?.id}
          onBack={close}
        />
      </dialog>
    </>
  );
}
