import { useEffect, type RefObject } from "react";

const GLASS_OVERSCAN_PX = 400;
const messageRow = 'li[id^="msg-"]';
const culled = "data-glass-culled";

/** 提前恢复即将进屏的气泡，只跳过远离视口的背景采样。 */
export function useChatGlass(scroller: RefObject<HTMLDivElement | null>, enabled: boolean) {
  useEffect(() => {
    const scroll = scroller.current;
    const list = scroll?.querySelector(":scope > ol");
    if (!enabled || !scroll || !list || typeof IntersectionObserver === "undefined") return;

    const observe = (node: Node) => {
      if (node instanceof HTMLElement && node.matches(messageRow)) observer.observe(node);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          if (target.parentElement === list) target.toggleAttribute(culled, !isIntersecting);
        }
      },
      { root: scroll, rootMargin: `${GLASS_OVERSCAN_PX}px 0px` },
    );
    for (const child of list.children) observe(child);

    const changes = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.removedNodes) {
          if (!(node instanceof HTMLElement) || node.parentElement === list) continue;
          observer.unobserve(node);
          node.removeAttribute(culled);
        }
        for (const node of record.addedNodes) observe(node);
      }
    });
    changes.observe(list, { childList: true });

    return () => {
      changes.disconnect();
      observer.disconnect();
      for (const child of list.children) child.removeAttribute(culled);
    };
  }, [scroller, enabled]);
}
