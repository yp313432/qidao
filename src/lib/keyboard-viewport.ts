const IME_MIN_PX = 80;

/** 可视区域和原生键盘上沿都是绝对尺寸，取交集即可避免重复扣掉键盘高度。 */
export function keyboardViewport({
  restingHeight,
  layoutHeight,
  visualHeight,
  visualTop,
  nativeInset,
  nativeHeight,
  typing,
}: {
  restingHeight: number;
  layoutHeight: number;
  visualHeight: number;
  visualTop: number;
  nativeInset: number;
  /** 从 WebView 可视顶部到键盘上沿的距离，旧桥接层可能没有这个值。 */
  nativeHeight?: number;
  typing: boolean;
}): { top: number; height: number } | null {
  const top = Math.max(0, visualTop);
  const visible = Math.min(visualHeight, layoutHeight - top);
  const reduced = restingHeight - visible >= IME_MIN_PX;
  const nativeUp = nativeInset >= IME_MIN_PX;
  const nativeBound =
    nativeUp && nativeHeight !== undefined && nativeHeight >= 0 ? nativeHeight : undefined;
  if (nativeBound === undefined && !(typing && (reduced || nativeUp))) return null;
  const visibleBottom = top + visible;
  const keyboardBottom = nativeBound ?? (nativeUp && !reduced ? restingHeight - nativeInset : visibleBottom);
  return {
    top: Math.round(top),
    height: Math.max(0, Math.round(Math.min(visibleBottom, keyboardBottom) - top)),
  };
}
