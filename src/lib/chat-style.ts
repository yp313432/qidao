import type { ChatStyle, ChatSurface, ChatSurfaceStyle, MaterialId } from "./types";

export const SOLID_BUBBLE_OPACITY = 92;

export function solidBubbleOpacity(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(100, Math.max(0, value))
    : SOLID_BUBBLE_OPACITY;
}

export const CHAT_STYLE_CONTROLS = [
  { key: "radius", label: "圆角半径", max: 40, step: 1, unit: "px", liquidOnly: false },
  { key: "border", label: "白边宽度", max: 5, step: 0.1, unit: "px", liquidOnly: false },
  { key: "fill", label: "白底厚度", max: 100, step: 1, unit: "%", liquidOnly: true },
  { key: "blur", label: "模糊强度", max: 32, step: 1, unit: "px", liquidOnly: true },
  { key: "refraction", label: "边缘折射", max: 100, step: 1, unit: "%", liquidOnly: true },
] as const;

export const CHAT_STYLE_DEFAULTS = {
  solid: {
    bubble: { radius: 22, border: 1, blur: 0, fill: 100, refraction: 0 },
    composer: { radius: 26, border: 1, blur: 0, fill: 100, refraction: 0 },
  },
  liquid: {
    bubble: { radius: 22, border: 1, blur: 0, fill: 25, refraction: 0 },
    composer: { radius: 26, border: 1, blur: 24, fill: 65, refraction: 0 },
  },
} satisfies Record<MaterialId, Record<ChatSurface, Required<ChatSurfaceStyle>>>;

export const CHAT_REFRACTION_FILTERS = {
  bubble: "q-chat-bubble-refraction",
  composer: "q-chat-composer-refraction",
} satisfies Record<ChatSurface, string>;

export function supportsChatRefraction() {
  return (
    typeof CSS !== "undefined" &&
    CSS.supports("backdrop-filter", 'url("#q-chat-bubble-refraction")')
  );
}

export function chatStyleValue(style: ChatSurfaceStyle | undefined, key: keyof ChatSurfaceStyle) {
  const value = style?.[key];
  const control = CHAT_STYLE_CONTROLS.find((item) => item.key === key)!;
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(control.max, Math.max(0, value))
    : undefined;
}

export function applyChatStyle(
  root: HTMLElement,
  styles: ChatStyle | undefined,
  material: MaterialId,
) {
  const write = (name: string, value?: string) => {
    if (value === undefined) root.style.removeProperty(name);
    else root.style.setProperty(name, value);
  };
  const liquid = material === "liquid";
  const refractionSupported = liquid && supportsChatRefraction();
  for (const surface of ["bubble", "composer"] as const) {
    const style = styles?.[surface];
    const glass = liquid ? style : undefined;
    const radius = chatStyleValue(style, "radius");
    const border = chatStyleValue(style, "border");
    const blur = chatStyleValue(glass, "blur");
    const fill = chatStyleValue(glass, "fill");
    const refraction = refractionSupported && Boolean(chatStyleValue(glass, "refraction"));
    const prefix = `--k-chat-${surface}`;
    write(`${prefix}-radius`, radius === undefined ? undefined : `${radius}px`);
    write(`${prefix}-border`, border === undefined ? undefined : `${border}px`);
    write(
      `${prefix}-line`,
      liquid && border !== undefined ? "var(--k-chat-white-edge)" : undefined,
    );
    write(
      `${prefix}-filter`,
      blur === undefined ? undefined : blur === 0 && !refraction ? "none" : `blur(${blur}px)`,
    );
    write(
      `${prefix}-refraction`,
      refraction ? `url("#${CHAT_REFRACTION_FILTERS[surface]}")` : undefined,
    );
    write(`${prefix}-zero-blur`, refraction ? "blur(0px)" : undefined);
    if (fill === undefined) {
      write(`${prefix}-fill`);
      write(`${prefix}-fill-contrast`);
      write(`${prefix}-fill-glow`);
      continue;
    }
    const baseFill = CHAT_STYLE_DEFAULTS.liquid[surface].fill;
    // 中档沿用原有渐变，两端分别收平到全透与全白。
    const contrast = Math.min(fill / baseFill, (100 - fill) / (100 - baseFill));
    write(`${prefix}-fill`, `${fill}%`);
    write(`${prefix}-fill-contrast`, String(contrast));
    write(`${prefix}-fill-glow`, String(Math.min(1, fill / baseFill)));
  }
}
