import { useEffect, type RefObject } from "react";

const GLASS_OVERSCAN_PX = 400;
const LARGE_STORY_ROW_PX = 300;
const bubbleSelector = ".k-bubble:not(.k-bubble--ghost, .k-bubble--plain)";
const storyRow = "li[id^='msg-']";
const culled = "data-glass-culled";
const lightweight = "data-glass-light";

/** Disable background sampling offscreen and use a cheaper surface for tall story rows. */
export function useChatGlass(scroller: RefObject<HTMLDivElement | null>, enabled: boolean, measureStories = false) {
  useEffect(() => {
    const scroll = scroller.current;
    const list = scroll?.querySelector(":scope > ol");
    if (!scroll || !list || (!enabled && !measureStories)) return;

    const observer = enabled && typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver((entries) => {
          for (const { target, isIntersecting } of entries) {
            if (list.contains(target)) target.toggleAttribute(culled, !isIntersecting);
          }
        }, { root: scroll, rootMargin: `${GLASS_OVERSCAN_PX}px 0px` })
      : undefined;

    // A single story reply may contain many individually short bubbles.
    const sizeObserver = measureStories && typeof ResizeObserver !== "undefined"
      ? new ResizeObserver((entries) => {
          for (const { target, borderBoxSize, contentRect } of entries) {
            if (target.parentElement === list) {
              const height = borderBoxSize?.[0]?.blockSize ?? contentRect.height;
              target.toggleAttribute(lightweight, height >= LARGE_STORY_ROW_PX);
            }
          }
        })
      : undefined;

    function visitBubbles(node: Node, visit: (bubble: Element) => void) {
      if (!observer || !(node instanceof Element)) return;
      if (node.matches(bubbleSelector)) visit(node);
      else node.querySelectorAll(bubbleSelector).forEach(visit);
    }

    visitBubbles(list, (bubble) => observer?.observe(bubble));
    if (sizeObserver) list.querySelectorAll(`:scope > ${storyRow}`).forEach((row) => sizeObserver.observe(row));

    const changes = new MutationObserver((records) => {
      for (const record of records) {
        if (record.target === list && sizeObserver) {
          for (const node of record.removedNodes) {
            if (!(node instanceof Element) || node.parentElement === list) continue;
            sizeObserver.unobserve(node);
            node.removeAttribute(lightweight);
          }
          for (const node of record.addedNodes) {
            if (node instanceof Element && node.matches(storyRow)) sizeObserver.observe(node);
          }
        }
        // Text and Markdown churn inside an existing bubble cannot add another bubble.
        if (record.target instanceof Element && record.target.closest(".k-bubble")) continue;
        for (const node of record.removedNodes) visitBubbles(node, (bubble) => {
          if (list.contains(bubble)) return;
          observer?.unobserve(bubble);
          bubble.removeAttribute(culled);
        });
        for (const node of record.addedNodes) visitBubbles(node, (bubble) => observer?.observe(bubble));
      }
    });
    changes.observe(list, { childList: true, subtree: Boolean(observer) });

    return () => {
      changes.disconnect();
      observer?.disconnect();
      sizeObserver?.disconnect();
      visitBubbles(list, (bubble) => bubble.removeAttribute(culled));
      if (sizeObserver) list.querySelectorAll(`:scope > [${lightweight}]`).forEach((row) => row.removeAttribute(lightweight));
    };
  }, [scroller, enabled, measureStories]);
}
