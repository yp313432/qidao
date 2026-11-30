import { pullInsets } from "./shell";
import { keyboardViewport } from "./keyboard-viewport";

export type ViewportMetrics = {
  /** 布局视口高度（`window.innerHeight`） */
  innerHeight: number;
  /** 可视视口高度（`visualViewport.height`）—— 键盘弹起时会变小 */
  vvHeight: number;
  /** 可视视口顶端相对布局视口的偏移（iOS 上会被顶起来） */
  vvTop: number;
};

/**
 * 键盘占了多高（像素）。
 *
 * 纯函数，方便单测/验收：负数、NaN 一律归 0（宁可不让位，也不许把输入框顶出屏幕）。
 */
export function imeInsetOf(m: ViewportMetrics): number {
  const raw = m.innerHeight - m.vvHeight - m.vvTop;
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.round(raw);
}

const VIEWPORT_HEIGHT_VAR = "--q-viewport-height";
const VIEWPORT_TOP_VAR = "--q-viewport-top";

function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.matches(
      "textarea:not([readonly]), input:not([readonly]):is(:not([type]), [type=text], [type=search], [type=email], [type=url], [type=tel], [type=number], [type=password])",
    )
  );
}

/** 决定键盘弹起时 App 外壳的可见边界。Android 原生推 IME 高度，浏览器读取可视视口。 */
export function installKeyboardInset(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  const root = document.documentElement;
  root.classList.add("q-app-viewport");
  const vv = window.visualViewport;
  let fullWidth = window.innerWidth;
  let fullHeight = root.clientHeight || window.innerHeight;
  let lastHeight: number | undefined;
  let lastTop = 0;

  const nativeValue = (name: string) => {
    const value = Number.parseFloat(root.style.getPropertyValue(name));
    return Number.isFinite(value) ? value : undefined;
  };
  let nativeInset = nativeValue("--q-ime-bottom-native") ?? 0;
  let nativeHeight = nativeValue("--q-ime-height-native");

  const sync = () => {
    const typing = isTextInput(document.activeElement);
    const innerWidth = window.innerWidth;
    const layoutHeight = root.clientHeight || window.innerHeight;
    if ((!typing && nativeInset <= 0) || fullWidth !== innerWidth || layoutHeight > fullHeight) {
      fullHeight = layoutHeight;
      fullWidth = innerWidth;
    }
    const viewport = keyboardViewport({
      restingHeight: fullHeight,
      layoutHeight,
      visualHeight: vv?.height ?? layoutHeight,
      visualTop: vv?.offsetTop ?? 0,
      nativeInset,
      nativeHeight,
      typing,
    });
    const height = viewport?.height;
    if (height !== lastHeight) {
      lastHeight = height;
      if (height === undefined) root.style.removeProperty(VIEWPORT_HEIGHT_VAR);
      else root.style.setProperty(VIEWPORT_HEIGHT_VAR, `${height}px`);
    }
    const viewportTop = viewport?.top ?? 0;
    if (viewportTop !== lastTop) {
      lastTop = viewportTop;
      root.style.setProperty(VIEWPORT_TOP_VAR, `${viewportTop}px`);
    }
    const keyboard = viewport ? "up" : "down";
    if (root.dataset.keyboard !== keyboard) root.dataset.keyboard = keyboard;
  };

  let frame = 0;
  const scheduleSync = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      sync();
    });
  };
  sync();
  vv?.addEventListener("resize", scheduleSync);
  vv?.addEventListener("scroll", scheduleSync);
  window.addEventListener("resize", scheduleSync);
  const observer = new MutationObserver(() => {
    const inset = nativeValue("--q-ime-bottom-native") ?? 0;
    const height = nativeValue("--q-ime-height-native");
    if (inset === nativeInset && height === nativeHeight) return;
    nativeInset = inset;
    nativeHeight = height;
    scheduleSync();
  });
  observer.observe(root, { attributes: true, attributeFilter: ["style"] });

  // 有些 Android 机型会延迟或漏掉原生 insets 推送，焦点变化时补拉一次。
  const timers: number[] = [];
  const clearTimers = () => {
    for (const timer of timers.splice(0)) window.clearTimeout(timer);
  };
  const onFocus = (event: FocusEvent) => {
    if (!isTextInput(event.target)) return;
    scheduleSync();
    clearTimers();
    void pullInsets();
    for (const delay of [120, 320, 620, 950]) {
      timers.push(window.setTimeout(() => void pullInsets(), delay));
    }
  };
  const onBlur = (event: FocusEvent) => {
    if (!isTextInput(event.target)) return;
    scheduleSync();
    clearTimers();
    timers.push(window.setTimeout(() => void pullInsets(), 260));
  };
  document.addEventListener("focusin", onFocus);
  document.addEventListener("focusout", onBlur);

  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    vv?.removeEventListener("resize", scheduleSync);
    vv?.removeEventListener("scroll", scheduleSync);
    window.removeEventListener("resize", scheduleSync);
    document.removeEventListener("focusin", onFocus);
    document.removeEventListener("focusout", onBlur);
    clearTimers();
    root.style.removeProperty(VIEWPORT_HEIGHT_VAR);
    root.style.removeProperty(VIEWPORT_TOP_VAR);
    root.classList.remove("q-app-viewport");
    delete root.dataset.keyboard;
  };
}
