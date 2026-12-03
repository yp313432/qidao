import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { RotateCcw } from "lucide-react";
import { PlayHeader } from "@/components/views/play-header";
import { useDismissable } from "@/lib/dismiss-stack";
import { printOrigin, spaceMotionEnabled, type SpaceEntry } from "@/lib/space-motion";
import { useApp } from "@/lib/store";
import { formatDay } from "@/lib/utils";
import { recallUiState, rememberUiState } from "@/lib/ux";
import { SpaceEnvelope } from "./space-motion-controls";

const targets = {
  moments: "/play/space/moments",
  letters: "/play/space/letters",
  diary: "/play/space/diary",
} as const;

type PaperFlight = {
  entry: "letters" | "diary";
  run: number;
  replay: boolean;
  style?: CSSProperties;
};

const REPLAY_KEY = "space-replay-entry";

export function SolidSpaceHome() {
  const navigate = useNavigate();
  const requested = useRouterState({ select: (s) => s.location.state.spaceReplay });
  const latest = useApp((s) => s.moments[0]);
  const cover = useApp((s) => s.settings.momentsCover);
  const [lastEntry, setLastEntry] = useState<SpaceEntry>("letters");
  const [flight, setFlight] = useState<PaperFlight | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const replayHandled = useRef(false);
  const serial = useRef(0);
  const stage = useRef<HTMLDivElement>(null);
  const photo = useRef<HTMLSpanElement>(null);
  const letter = useRef<HTMLSpanElement>(null);
  const diary = useRef<HTMLButtonElement>(null);

  function cancel() {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setFlight(null);
  }

  useDismissable(flight !== null, cancel);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    const prior = recallUiState(REPLAY_KEY);
    if (prior === "letters" || prior === "diary" || prior === "moments") setLastEntry(prior);
  }, []);

  function enter(entry: SpaceEntry, replay = false, replace = false) {
    cancel();
    setLastEntry(entry);
    rememberUiState(REPLAY_KEY, entry);
    const motion = spaceMotionEnabled(useApp.getState().settings.motion, replay);

    function open() {
      timer.current = undefined;
      void navigate({
        to: targets[entry],
        replace,
        state: {
          spaceReplay: undefined,
          spaceArrival: motion ? {
            entry,
            replay,
            origin: entry === "moments" && photo.current ? printOrigin(photo.current) : undefined,
          } : undefined,
        },
      });
    }

    if (!motion || entry === "moments") {
      open();
      return;
    }

    let style: CSSProperties | undefined;
    if (entry === "letters" && letter.current && stage.current) {
      letter.current.scrollIntoView({ block: "nearest" });
      const origin = letter.current.getBoundingClientRect();
      const field = stage.current.getBoundingClientRect();
      style = {
        "--flight-x": `${origin.left + origin.width / 2 - field.left - field.width / 2}px`,
        "--flight-y": `${origin.top + origin.height * .64 - field.top - field.height / 2}px`,
      } as CSSProperties;
    } else if (entry === "diary") {
      diary.current?.scrollIntoView({ block: "nearest" });
    }

    setFlight({ entry, run: ++serial.current, replay, style });
    timer.current = window.setTimeout(open, entry === "letters" ? 1910 : 1110);
  }

  useEffect(() => {
    if (!requested || replayHandled.current) return;
    replayHandled.current = true;
    enter(requested, true, true);
    // A replay link starts one sequence as the directory route mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested]);

  return (
    <div className="solid-space-page solid-space-home" ref={stage} onKeyDown={(e) => {
      if (e.key === "Escape" && flight) cancel();
    }}>
      <div className="solid-space-header">
        <PlayHeader title="Moments" extra={
          <button type="button" className="space-motion-control" onClick={() => enter(lastEntry, true, Boolean(requested))}>
            <RotateCcw size={14} aria-hidden="true" />重播动效
          </button>
        } />
      </div>
      <div className="solid-space-scroll">
        <div className="solid-space-directory">
          <button
            type="button"
            className="space-print-stack"
            aria-label="打开朋友圈"
            onClick={() => enter("moments")}
            disabled={Boolean(flight)}
          >
            <span className="space-print space-print-cover" ref={photo}>
              <span className="space-print-window">
                {cover && <img src={cover} alt="" className="space-print-photo" />}
                <span>{latest?.text || (cover ? "" : "还没有动态")}</span>
              </span>
              <span className="space-print-caption">
                <strong>朋友圈</strong>
                {latest && <small>{formatDay(latest.at)}</small>}
              </span>
            </span>
          </button>

          <div className="solid-space-objects">
            <button
              type="button"
              className="space-object space-mailbox"
              onClick={() => enter("letters")}
              disabled={Boolean(flight)}
            >
              <span className="space-mailbox-art" ref={letter} aria-hidden="true">
                {flight?.entry === "letters" && (
                  <span key={flight.run} className="space-mailbox-opening" data-motion-replay={flight.replay ? "" : undefined}>
                    <i className="space-mailbox-hidden-letter" />
                    <i className="space-mailbox-recess" />
                    <i className="space-mailbox-door" />
                  </span>
                )}
              </span>
              <strong>信箱</strong>
            </button>

            <button
              ref={diary}
              type="button"
              className="space-object space-diary"
              onClick={() => enter("diary")}
              disabled={Boolean(flight)}
            >
              <span
                className="space-diary-art"
                aria-hidden="true"
                key={flight?.entry === "diary" ? flight.run : "still"}
                data-writing={flight?.entry === "diary" ? "" : undefined}
                data-motion-replay={flight?.entry === "diary" && flight.replay ? "" : undefined}
              >
                <i className="space-diary-rose" />
                <i className="space-diary-ink" />
              </span>
              <strong>日记</strong>
            </button>
          </div>
        </div>
      </div>

      {flight?.entry === "letters" && (
        <SpaceEnvelope key={flight.run} replay={flight.replay} style={flight.style} />
      )}
    </div>
  );
}
