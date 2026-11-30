import { useEffect, type RefObject } from "react";

/** 外壳随键盘改变高度时，让正在跟读最新消息的列表继续贴底。 */
export function useStickToBottom(
  scroller: RefObject<HTMLElement | null>,
  stickBottom: RefObject<boolean>,
) {
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const stick = () => {
      if (!stickBottom.current || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (stickBottom.current) el.scrollTop = el.scrollHeight;
      });
    };
    stick();
    const observer = new ResizeObserver(stick);
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [scroller, stickBottom]);
}
