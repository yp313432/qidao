import { useEffect, type RefObject } from "react";

const GLASS_OVERSCAN_PX = 400;
const LONG_BUBBLE_PX = 300;
const bubbleSelector = ".k-bubble:not(.k-bubble--ghost, .k-bubble--plain)";
const culled = "data-glass-culled";
const lightweight = "data-glass-light";

/** Observe each bubble separately so a stack of short bubbles keeps its full material. */
export function useChatGlass(scroller: RefObject<HTMLDivElement | null>, enabled: boolean, measureStories = false) {
  useEffect(() => {
    const scroll = scroller.current;
    const list = scroll?.querySelector(":scope > ol");
    if (!scroll || !list || (!enabled && !measureStories)) return;

    const viewportObserver = enabled && typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver((entries) => {
          for (const { target, isIntersecting } of entries) {
            if (list.contains(target)) target.toggleAttribute(culled, !isIntersecting);
          }
        }, { root: scroll, rootMargin: `${GLASS_OVERSCAN_PX}px 0px` })
      : undefined;

    const sizeObserver = measureStories && typeof ResizeObserver !== "undefined"
      ? new ResizeObserver((entries) => {
          for (const { target, borderBoxSize, contentRect } of entries) {
            if (!list.contains(target)) continue;
            const height = borderBoxSize?.[0]?.blockSize ?? contentRect.height;
            target.toggleAttribute(lightweight, height >= LONG_BUBBLE_PX);
          }
        })
      : undefined;
    if (!viewportObserver && !sizeObserver) return;

    function observe(bubble: Element) {
      viewportObserver?.observe(bubble);
      sizeObserver?.observe(bubble);
    }
    function release(bubble: Element) {
      viewportObserver?.unobserve(bubble);
      sizeObserver?.unobserve(bubble);
      bubble.removeAttribute(culled);
      bubble.removeAttribute(lightweight);
    }
    function visit(node: Node, action: (bubble: Element) => void) {
      if (!(node instanceof Element)) return;
      if (node.matches(bubbleSelector) || node.hasAttribute(culled) || node.hasAttribute(lightweight)) action(node);
      else node.querySelectorAll(bubbleSelector).forEach(action);
    }

    visit(list, observe);
    const changes = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") {
          const element = record.target as Element;
          if (!element.classList.contains("k-bubble")) continue;
          if (element.matches(bubbleSelector)) observe(element);
          else release(element);
          continue;
        }
        if (record.target instanceof Element && record.target.closest(".k-bubble")) continue;
        for (const node of record.removedNodes) visit(node, (bubble) => { if (!list.contains(bubble)) release(bubble); });
        for (const node of record.addedNodes) visit(node, observe);
      }
    });
    changes.observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });

    return () => {
      changes.disconnect();
      viewportObserver?.disconnect();
      sizeObserver?.disconnect();
      list.querySelectorAll(`[${culled}], [${lightweight}]`).forEach(release);
    };
  }, [scroller, enabled, measureStories]);
}
