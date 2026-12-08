import { useEffect, useMemo, useRef, useState, type HTMLAttributes } from "react";
import { Markdown } from "@/components/shared/markdown";
import { cn } from "@/lib/utils";
import { chatModeSettings } from "@/lib/chat-mode-settings";
import { useApp } from "@/lib/store";
import { BubbleDelivery, typingDelay } from "@/lib/segment";

type Props = {
  plain?: boolean;
  story?: boolean;
  parts: string[]; liveTail?: boolean; delay?: number; fresh: boolean; deliveryKey?: string;
  cleanPart: (raw: string) => string; cleanTail: (raw: string) => string;
  press?: (raw: string) => Record<string, unknown>;
  hideIfEmpty?: (el: HTMLDivElement | null) => void;
};
const seen = new Set<string>();
export function SegmentBubbles({ plain, story, parts, liveTail = false, delay, fresh, deliveryKey, cleanPart, press, hideIfEmpty }: Props) {
  const settings = useApp((s) => chatModeSettings(s.settings, story));
  const smart = settings.segmentSmartDelay !== false;
  const pacing = settings.segmentPacing !== false;
  const charDelayMs = settings.segmentCharDelayMs ?? 60;
  const pace = useRef({ smart, charDelayMs, delayMs: delay });
  pace.current = { smart, charDelayMs, delayMs: delay };
  const animate = useRef(fresh && (!deliveryKey || !seen.has(deliveryKey)));
  const model = useRef(new BubbleDelivery((text) => typingDelay(text, pace.current)));
  const [shown, setShown] = useState<string[]>([]);
  const clean = useMemo(() => parts.map(cleanPart).filter((s) => s.trim().length > 0), [parts, cleanPart]);
  const paced = animate.current && pacing;
  const signature = paced ? JSON.stringify(clean) : "[]";
  const unfinished = liveTail && !/[。！？!?….][”’"'」』）)\]}]*$|```\s*$|~~~\s*$/.test(clean.at(-1) ?? "");
  useEffect(() => {
    if (deliveryKey) seen.add(deliveryKey);
    if (!paced) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const queue = model.current;
    queue.update(JSON.parse(signature), unfinished, Date.now());
    const tick = () => {
      queue.tick(Date.now());
      setShown([...queue.visible]);
      if (queue.dueAt) timer = setTimeout(tick, Math.max(1, queue.dueAt - Date.now()));
    };
    tick();
    return () => clearTimeout(timer);
  }, [signature, unfinished, deliveryKey, smart, charDelayMs, delay, paced]);
  const pending = paced && (shown.length < clean.length || unfinished);
  return <div className="space-y-1.5">
    {(paced ? shown : clean).map((part, index) => <div key={index} ref={hideIfEmpty}
      {...(!press ? {} : press(part) as HTMLAttributes<HTMLDivElement>)} data-role="ai"
      className={cn("k-bubble w-max min-w-0 max-w-full select-none [-webkit-touch-callout:none] [touch-action:manipulation]", plain && "k-bubble--plain", animate.current && "bubble-in")}>
      <Markdown text={part} />
    </div>)}
    {pending && <p className={cn("k-bubble k-bubble--ghost text-subtle", plain && "k-bubble--plain")} role="status">正在输入…</p>}
  </div>;
}
