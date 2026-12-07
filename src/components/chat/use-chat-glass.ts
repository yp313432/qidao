import { useEffect, type RefObject } from "react";

const GLASS_OVERSCAN_PX = 400;
const bubbleSelector = ".k-bubble:not(.k-bubble--ghost, .k-bubble--plain)";
const culled = "data-glass-culled";

/** 提前恢复即将进屏的气泡，只跳过远离视口的背景采样。 */
export function useChatGlass(scroller: RefObject<HTMLDivElement | null>, enabled: boolean) {
  useEffect(() => {
    const scroll = scroller.current;
    const list = scroll?.querySelector(":scope > ol");
    if (!enabled || !scroll || !list || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          if (list.contains(target)) target.toggleAttribute(culled, !isIntersecting);
        }
      },
      { root: scroll, rootMargin: `${GLASS_OVERSCAN_PX}px 0px` },
    );
    function visitBubbles(node: Node, visit: (bubble: Element) => void) {
      if (!(node instanceof Element)) return;
      if (node.matches(bubbleSelector)) {
        visit(node);
        return;
      }
      node.querySelectorAll(bubbleSelector).forEach(visit);
    }
    visitBubbles(list, (bubble) => observer.observe(bubble));

    const changes = new MutationObserver((records) => {
      for (const record of records) {
        // Text and Markdown churn inside an existing bubble cannot add another bubble.
        if (record.target instanceof Element && record.target.closest(".k-bubble")) continue;
        for (const node of record.removedNodes) visitBubbles(node, (bubble) => {
          if (list.contains(bubble)) return;
          observer.unobserve(bubble);
          bubble.removeAttribute(culled);
        });
        for (const node of record.addedNodes) visitBubbles(node, (bubble) => observer.observe(bubble));
      }
    });
    changes.observe(list, { childList: true, subtree: true });

    return () => {
      changes.disconnect();
      observer.disconnect();
      visitBubbles(list, (bubble) => bubble.removeAttribute(culled));
    };
  }, [scroller, enabled]);
}
