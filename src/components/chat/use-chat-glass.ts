import { useEffect, type RefObject } from "react";

const GLASS_SETTLE_MS = 150;

/** 玻璃只采样可见的消息，滚动和键盘改变布局时使用轻量样式。 */
export function useChatGlass(
  scroller: RefObject<HTMLDivElement | null>,
  liquid: boolean,
  trackBubbles: boolean,
  empty: boolean,
) {
  useEffect(() => {
    const scroll = scroller.current;
    const view = scroll?.closest<HTMLElement>(".k-chat-view");
    if (!liquid || !scroll || !view) return;

    let timer = 0;
    const refreshMotion = () => {
      if (!view.hasAttribute("data-glass-moving")) view.setAttribute("data-glass-moving", "");
      window.clearTimeout(timer);
      timer = window.setTimeout(() => view.removeAttribute("data-glass-moving"), GLASS_SETTLE_MS);
    };
    scroll.addEventListener("scroll", refreshMotion, { passive: true });
    let height = scroll.clientHeight;
    const sizes = new ResizeObserver(() => {
      if (scroll.clientHeight === height) return;
      height = scroll.clientHeight;
      refreshMotion();
    });
    sizes.observe(scroll);

    const list = trackBubbles && !empty ? scroll.querySelector("ol") : null;
    let visibility: IntersectionObserver | undefined;
    let changes: MutationObserver | undefined;
    if (list && typeof IntersectionObserver !== "undefined") {
      view.setAttribute("data-glass-observing", "");
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            entry.target.toggleAttribute(
              "data-glass-visible",
              entry.isIntersecting && entry.intersectionRatio > 0,
            );
          }
        },
        { root: scroll },
      );
      const observe = (node: Node) => {
        if (node instanceof HTMLElement && node.matches('li[id^="msg-"]')) observer.observe(node);
      };
      for (const child of list.children) observe(child);
      changes = new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.removedNodes)
            if (node instanceof HTMLElement) observer.unobserve(node);
          for (const node of record.addedNodes) observe(node);
        }
      });
      changes.observe(list, { childList: true });
      visibility = observer;
    }

    return () => {
      window.clearTimeout(timer);
      scroll.removeEventListener("scroll", refreshMotion);
      sizes.disconnect();
      changes?.disconnect();
      visibility?.disconnect();
      view.removeAttribute("data-glass-moving");
      view.removeAttribute("data-glass-observing");
    };
  }, [scroller, liquid, trackBubbles, empty]);
}
