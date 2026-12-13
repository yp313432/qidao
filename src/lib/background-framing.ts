import type { CSSProperties } from "react";

export type BackgroundCrop = { fit: "cover"; x: number; y: number; zoom: number };
export type BackgroundFraming = BackgroundCrop | { fit: "contain" };
export type ImageSize = { width: number; height: number };
type Point = { x: number; y: number };

export const MAX_BACKGROUND_ZOOM = 4;
export const CENTERED_BACKGROUND: BackgroundCrop = { fit: "cover", x: .5, y: .5, zoom: 1 };

function within(value: number, min: number, max: number, fallback: number) {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

export function normalizeBackgroundFraming(framing: BackgroundFraming | undefined, legacyZoom = 1): BackgroundFraming {
  if (framing?.fit === "contain") return { fit: "contain" };
  if (framing?.fit !== "cover") return { ...CENTERED_BACKGROUND, zoom: legacyZoom };
  return {
    fit: "cover",
    x: within(framing.x, 0, 1, .5),
    y: within(framing.y, 0, 1, .5),
    zoom: within(framing.zoom, 1, MAX_BACKGROUND_ZOOM, 1),
  };
}

export function backgroundFramingStyle(framing?: BackgroundFraming, legacyZoom = 1): CSSProperties {
  const placement = normalizeBackgroundFraming(framing, legacyZoom);
  if (placement.fit === "contain") return { objectFit: "contain" };
  const position = `${placement.x * 100}% ${placement.y * 100}%`;
  // The same anchor for object-fit and scale keeps the selected edge in view at any zoom.
  return {
    objectFit: "cover",
    objectPosition: position,
    transformOrigin: position,
    transform: placement.zoom === 1 ? undefined : `scale(${placement.zoom})`,
  };
}

export function backgroundImageRect(frame: ImageSize, image: ImageSize, framing: BackgroundFraming) {
  const ratios = [frame.width / image.width, frame.height / image.height];
  const scale = framing.fit === "contain" ? Math.min(...ratios) : Math.max(...ratios) * framing.zoom;
  const width = image.width * scale;
  const height = image.height * scale;
  return {
    width, height,
    x: (frame.width - width) * (framing.fit === "cover" ? framing.x : .5),
    y: (frame.height - height) * (framing.fit === "cover" ? framing.y : .5),
  };
}

export function moveBackgroundCrop(
  crop: BackgroundCrop,
  frame: ImageSize,
  image: ImageSize,
  from: Point,
  to: Point,
  zoom = crop.zoom,
): BackgroundCrop {
  const current = backgroundImageRect(frame, image, crop);
  const next = { ...crop, zoom: within(zoom, 1, MAX_BACKGROUND_ZOOM, crop.zoom) };
  const size = backgroundImageRect(frame, image, next);
  const freeX = size.width - frame.width;
  const freeY = size.height - frame.height;
  return {
    ...next,
    x: freeX > .001 ? within(((from.x - current.x) / current.width * size.width - to.x) / freeX, 0, 1, crop.x) : crop.x,
    y: freeY > .001 ? within(((from.y - current.y) / current.height * size.height - to.y) / freeY, 0, 1, crop.y) : crop.y,
  };
}
