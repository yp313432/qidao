import { Link } from "@tanstack/react-router";
import { RotateCcw } from "lucide-react";
import type { CSSProperties } from "react";
import type { SpaceEntry } from "@/lib/space-motion";

export function SpaceReplayLink({ entry }: { entry: SpaceEntry }) {
  return (
    <Link to="/play/space" state={{ spaceReplay: entry }} replace className="space-motion-control">
      <RotateCcw size={14} aria-hidden="true" />
      重播动效
    </Link>
  );
}

export function SpaceEnvelope({
  landed = false, replay, style,
}: {
  landed?: boolean;
  replay: boolean;
  style?: CSSProperties;
}) {
  return (
    <div
      className="space-envelope-stage"
      style={style}
      data-landed={landed ? "" : undefined}
      data-motion-replay={replay ? "" : undefined}
      aria-hidden="true"
    >
      {!landed && <div className="space-envelope-shade" />}
      <div className="space-envelope-flight">
        <i className="space-envelope-front" />
        <i className="space-envelope-flap" />
        <i className="space-envelope-seal">♥</i>
      </div>
    </div>
  );
}
