import { useEffect, useRef } from "react";
import { attachWaterRipple } from "./water-ripple";

export function SolidChatRipple() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas?.parentElement) return attachWaterRipple(canvas, canvas.parentElement);
  }, []);

  return <canvas ref={canvasRef} className="solid-chat-ripple" hidden aria-hidden="true" />;
}
