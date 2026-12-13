import { useEffect, useRef } from "react";
import { attachWaterRipple } from "./water-ripple";

export function SolidChatRipple() {
  const surfaceRef = useRef<HTMLCanvasElement>(null);
  const fallbackRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const surface = surfaceRef.current;
    const fallback = fallbackRef.current;
    if (surface?.parentElement && fallback) {
      return attachWaterRipple(fallback, surface, surface.parentElement);
    }
  }, []);

  return (
    <>
      <canvas ref={surfaceRef} className="solid-chat-ripple" data-water-renderer="webgl" hidden aria-hidden="true" />
      <canvas ref={fallbackRef} className="solid-chat-ripple" data-water-renderer="canvas" hidden aria-hidden="true" />
    </>
  );
}
