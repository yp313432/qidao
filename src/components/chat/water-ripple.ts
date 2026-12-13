import { splashMotionEnabled } from "@/lib/splash-gate";
import { createWaterSurface, type WaterPoint as Position } from "./water-surface";

type Drop = {
  x: number;
  y: number;
  start: number;
  profile: Float32Array;
  light: Float32Array;
  angle: number;
  cx: number;
  cy: number;
  reach: number;
  extent: number;
  extentSquared: number;
  tilt: number;
};

type Point = { clientX: number; clientY: number };

type WakeSegment = {
  from: Position;
  to: Position;
  start: number;
  end: number;
};

type PreparedSegment = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  inverseLengthSquared: number;
  ageFrom: number;
  ageTo: number;
  radiusSquared: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
};

type WaveSample = { shift: number; light: number };
type Bounds = { left: number; top: number; right: number; bottom: number };
const tileSize = 24;

const tapDuration = 1.62;
const wakeDuration = 1.48;
const tapSpeed = 116;
const wakeSpeed = 110;
const crestCount = 7;
const maxTapReach = Math.ceil(tapSpeed * tapDuration) + 15;
const maxDrops = 4;
const maxWakeSegments = 18;

function sampleWave(
  sample: WaveSample,
  radius: number,
  travel: number,
  spacing: number,
  halfWidth: number,
  strength: number,
) {
  // The crests are narrower than their spacing, so only the nearest one can contribute.
  const crest = Math.round((travel - radius) / spacing);
  const front = travel - crest * spacing;
  const band = (radius - front) / halfWidth;
  if (crest < 0 || crest >= crestCount || front <= 0 || Math.abs(band) >= 1) {
    sample.shift = 0;
    sample.light = 0;
    return;
  }
  const envelope = 1 - band * band;
  const amplitude = (1 - crest * 0.09) * Math.min(1, front / 24) * strength;
  const lightFace = Math.max(0, 1 - Math.abs(band - 0.31) / 0.53);
  const shadowFace = Math.max(0, 1 - Math.abs(band + 0.37) / 0.58);
  sample.shift = band * envelope * envelope * amplitude * 3.5;
  sample.light = (lightFace ** 2 - shadowFace ** 2 * 0.68) * amplitude;
}

export function attachWaterRipple(canvas: HTMLCanvasElement, surfaceCanvas: HTMLCanvasElement, host: HTMLElement) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  const context = ctx;
  const artwork = new Image();
  artwork.src = "/decor/solid-chat-water.webp";
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const drops: Drop[] = [];
  const wake: WakeSegment[] = [];
  const sample: WaveSample = { shift: 0, light: 0 };
  let frame: ImageData | undefined;
  let background: Uint8ClampedArray | undefined;
  let animation = 0;
  let surface: ReturnType<typeof createWaterSurface>;
  let triedSurface = false;
  let activeUntil = 0;
  let previousBounds: Bounds | undefined;
  let pixels: Uint32Array | undefined;
  let width = 0;
  let height = 0;
  let warmup = 0;
  const usesIdleCallback = typeof window.requestIdleCallback === "function";
  let gesture:
    | { id: number; origin: Point; at: number; from: Point; last: number; dragging: boolean }
    | undefined;

  function prepareFrame(width: number, height: number) {
    if (frame && canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    context.fillStyle = "#f6f3ee";
    context.fillRect(0, 0, width, height);
    // Match CSS background-size: cover and background-position: center.
    const coverScale = Math.max(width / artwork.naturalWidth, height / artwork.naturalHeight);
    const artworkWidth = artwork.naturalWidth * coverScale;
    const artworkHeight = artwork.naturalHeight * coverScale;
    context.drawImage(
      artwork,
      (width - artworkWidth) / 2,
      (height - artworkHeight) / 2,
      artworkWidth,
      artworkHeight,
    );
    background = context.getImageData(0, 0, width, height).data;
    frame = context.createImageData(width, height);
    pixels = new Uint32Array(frame.data.buffer);
    previousBounds = undefined;
    context.clearRect(0, 0, width, height);
  }

  function prepareWave(drop: Drop, now: number, scale: number, frame: ImageData) {
    const age = Math.max(0, (now - drop.start) / 1000);
    const travel = age * tapSpeed;
    const reach = travel + 15;
    const release = Math.min(1, (tapDuration - age) / 0.35) * Math.min(1, age / 0.085);
    const rebound = 7 * Math.sin(age * 16 + 0.55) * Math.exp(-6 * age) * release;

    for (let radius = 0; radius <= Math.ceil(reach) + 1; radius++) {
      const centre = radius / 19;
      const press = rebound * centre * Math.exp(-centre * centre * 0.55);
      const edge = Math.max(0, Math.min(1, (reach - radius) / 8));
      const strength = edge * release * Math.min(1, radius / 22) * Math.exp(-0.35 * age);
      sampleWave(sample, radius, travel, 18, 6.5, strength);
      drop.profile[radius] = (press * edge + sample.shift * 11.5) * scale;
      drop.light[radius] = sample.light * 0.31;
    }
    drop.cx = drop.x * frame.width;
    drop.cy = drop.y * frame.height;
    drop.reach = reach;
    drop.extent = (reach * 1.18 + 9) * scale;
    drop.extentSquared = drop.extent * drop.extent;
    drop.tilt = Math.sin(age * 3 + drop.angle);
  }

  function prepareWake(now: number, scale: number, frame: ImageData): PreparedSegment[] {
    return wake.map((segment) => {
      const x = segment.from.x * frame.width;
      const y = segment.from.y * frame.height;
      const vx = segment.to.x * frame.width - x;
      const vy = segment.to.y * frame.height - y;
      const ageFrom = (now - segment.start) / 1000;
      const margin = (Math.min(wakeDuration, ageFrom) * wakeSpeed + 22) * scale;
      return {
        x, y, vx, vy, ageFrom,
        inverseLengthSquared: 1 / Math.max(0.001, vx * vx + vy * vy),
        ageTo: (now - segment.end) / 1000,
        radiusSquared: margin * margin,
        left: x + Math.min(0, vx) - margin,
        right: x + Math.max(0, vx) + margin,
        top: y + Math.min(0, vy) - margin,
        bottom: y + Math.max(0, vy) + margin,
      };
    });
  }

  function waveBounds(frame: ImageData, segments: PreparedSegment[]): Bounds {
    let left = frame.width;
    let right = 0;
    let top = frame.height;
    let bottom = 0;
    for (const drop of drops) {
      left = Math.min(left, drop.cx - drop.extent);
      right = Math.max(right, drop.cx + drop.extent);
      top = Math.min(top, drop.cy - drop.extent);
      bottom = Math.max(bottom, drop.cy + drop.extent);
    }
    for (const segment of segments) {
      left = Math.min(left, segment.left);
      right = Math.max(right, segment.right);
      top = Math.min(top, segment.top);
      bottom = Math.max(bottom, segment.bottom);
    }
    return {
      left: Math.max(0, Math.floor(left)),
      top: Math.max(0, Math.floor(top)),
      right: Math.min(frame.width, Math.ceil(right) + 1),
      bottom: Math.min(frame.height, Math.ceil(bottom) + 1),
    };
  }

  function refract(
    scale: number,
    frame: ImageData,
    background: Uint8ClampedArray,
    segments: PreparedSegment[],
    area: Bounds,
  ) {
    const tileDrops: Drop[] = [];
    const tileSegments: PreparedSegment[] = [];
    const rowSegments: PreparedSegment[] = [];
    // Most tiles only intersect one part of a swipe. Keep the original sample order within each tile.
    for (let top = area.top; top < area.bottom; top += tileSize) {
      const bottom = Math.min(top + tileSize, area.bottom);
      for (let left = area.left; left < area.right; left += tileSize) {
        const right = Math.min(left + tileSize, area.right);
        tileDrops.length = 0;
        tileSegments.length = 0;
        for (const drop of drops) {
          const dx = Math.max(0, left - drop.cx, drop.cx - (right - 1));
          const dy = Math.max(0, top - drop.cy, drop.cy - (bottom - 1));
          if (dx * dx + dy * dy <= drop.extentSquared) tileDrops.push(drop);
        }
        for (const segment of segments) {
          if (segment.left <= right - 1 && segment.right >= left && segment.top <= bottom - 1 && segment.bottom >= top) {
            tileSegments.push(segment);
          }
        }
        if (tileDrops.length || tileSegments.length) {
          refractTile(scale, frame, background, tileDrops, tileSegments, rowSegments, left, top, right, bottom);
        }
      }
    }
  }

  function refractTile(
    scale: number, frame: ImageData, background: Uint8ClampedArray,
    tileDrops: Drop[], segments: PreparedSegment[], rowSegments: PreparedSegment[],
    left: number, top: number, right: number, bottom: number,
  ) {
    const { width, height, data } = frame;
    for (let y = top; y < bottom; y++) {
      rowSegments.length = 0;
      for (const segment of segments) {
        if (y >= segment.top && y <= segment.bottom) rowSegments.push(segment);
      }
      for (let x = left; x < right; x++) {
        let moveX = 0;
        let moveY = 0;
        let light = 0;
        for (const drop of tileDrops) {
          const dx = x - drop.cx;
          const dy = y - drop.cy;
          const distanceSquared = dx * dx + dy * dy;
          if (distanceSquared > drop.extentSquared) continue;
          const distance = Math.sqrt(distanceSquared);
          const nx = dx / Math.max(1, distance);
          const ny = dy / Math.max(1, distance);
          const radius = distance / scale;
          // Vary the shape with angle and radius so the fronts don't share a circular outline.
          const skew = nx * nx - ny * ny;
          const lobe = (4 * nx * nx - 3) * nx;
          const bend = radius * (0.07 * skew + 0.07 * lobe * drop.tilt - 0.10 * nx * ny)
            + 5 * ny * Math.sin(radius * 0.055 + drop.angle);
          const rad = Math.max(0, radius + bend * Math.min(1, radius / 36));
          if (rad >= drop.reach) continue;
          const index = Math.floor(rad);
          const mix = rad - index;
          const shift = drop.profile[index] + (drop.profile[index + 1] - drop.profile[index]) * mix;
          const lighting = drop.light[index] + (drop.light[index + 1] - drop.light[index]) * mix;
          light += lighting * (0.78 - nx * 0.12 - ny * 0.27);
          const sideways = shift * 0.21 * (nx - ny);
          moveX += nx * shift - ny * sideways;
          moveY += ny * shift + nx * sideways;
        }

        // Sample the closest point on the swipe itself. Adjacent segments share endpoint
        // positions and times, so a straight swipe creates one wake that bends at turns.
        let nearestSq = Infinity;
        let dx = 0;
        let dy = 0;
        let age = 0;
        for (const segment of rowSegments) {
          if (x < segment.left || x > segment.right) continue;
          const px = x - segment.x;
          const py = y - segment.y;
          const along = Math.min(1, Math.max(0,
            (px * segment.vx + py * segment.vy) * segment.inverseLengthSquared,
          ));
          const offsetX = px - along * segment.vx;
          const offsetY = py - along * segment.vy;
          const distanceSq = offsetX * offsetX + offsetY * offsetY;
          if (distanceSq >= nearestSq || distanceSq >= segment.radiusSquared) continue;
          nearestSq = distanceSq;
          dx = offsetX;
          dy = offsetY;
          age = segment.ageFrom + along * (segment.ageTo - segment.ageFrom);
        }
        if (age > 0 && age < wakeDuration && nearestSq > 0) {
          const distance = Math.sqrt(nearestSq);
          const radius = distance / scale;
          const travel = age * wakeSpeed;
          if (radius <= travel + 21) {
            const anchorX = (x - dx) / scale;
            const anchorY = (y - dy) / scale;
            const warp = 8 * Math.sin(anchorX * 0.043 + anchorY * 0.032 + radius * 0.052)
              + 4 * Math.sin(anchorY * 0.094 - anchorX * 0.039 - radius * 0.071)
              + 4 * (dx - dy) / distance;
            const rad = Math.max(0, radius + warp * Math.min(1, radius / 24));
            const release = Math.min(1, (wakeDuration - age) / 0.30, age / 0.08);
            sampleWave(sample, rad, travel, 16, 5.5, release * Math.min(1, radius / 18));
            moveX += dx / distance * sample.shift * 8 * scale;
            moveY += dy / distance * sample.shift * 8 * scale;
            light += sample.light * 0.21 * (0.82 - dy / distance * 0.25);
          }
        }

        const movement = Math.abs(moveX) + Math.abs(moveY);
        const contrast = Math.min(0.25, Math.max(-0.17, light));
        if (movement < 0.1 && Math.abs(contrast) < 0.006) continue;
        const sx = Math.min(width - 1, Math.max(0, x + moveX));
        const sy = Math.min(height - 1, Math.max(0, y + moveY));
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const fx = sx - x0;
        const fy = sy - y0;
        const start = (y0 * width + x0) * 4;
        const rightOffset = x0 < width - 1 ? 4 : 0;
        const downOffset = y0 < height - 1 ? width * 4 : 0;
        const target = (y * width + x) * 4;
        for (let channel = 0; channel < 3; channel++) {
          const source = start + channel;
          const upper = background[source] * (1 - fx) + background[source + rightOffset] * fx;
          const lower =
            background[source + downOffset] * (1 - fx) +
            background[source + downOffset + rightOffset] * fx;
          const sample = upper * (1 - fy) + lower * fy;
          data[target + channel] = sample + contrast * (contrast > 0 ? 255 - sample : sample);
        }
        data[target + 3] = Math.min(1, movement * 0.7 + Math.abs(contrast) * 6) * 255;
      }
    }
  }

  function draw(now: number) {
    animation = 0;
    for (let index = drops.length - 1; index >= 0; index--) {
      if (now - drops[index].start >= tapDuration * 1000) drops.splice(index, 1);
    }
    for (let index = wake.length - 1; index >= 0; index--) {
      if (now - wake[index].end >= wakeDuration * 1000) wake.splice(index, 1);
    }
    if ((!drops.length && !wake.length) || !canAnimate() || !canvas.isConnected) {
      drops.length = 0;
      wake.length = 0;
      activeUntil = 0;
      canvas.hidden = true;
      surfaceCanvas.hidden = true;
      surface?.reset();
      return;
    }
    if (!sizeObserver) measure();
    if (!width || !height) {
      canvas.hidden = true;
      surfaceCanvas.hidden = true;
      return;
    }
    const fade = Math.max(0, Math.min(1, (activeUntil - now) / 300));
    if (prepareSurface()?.paint(now, fade)) {
      canvas.hidden = true;
      surfaceCanvas.hidden = false;
      animation = requestAnimationFrame(draw);
      return;
    }
    surfaceCanvas.hidden = true;
    const scale = prepareAtSize();
    if (!frame || !background || !pixels) return;
    canvas.hidden = false;
    for (const drop of drops) prepareWave(drop, now, scale, frame);
    const segments = prepareWake(now, scale, frame);
    const bounds = waveBounds(frame, segments);
    const area = bounds.right > bounds.left && bounds.bottom > bounds.top ? bounds : undefined;
    let dirty = area;
    // Clear where the last frame could have drawn, including parts the wave has since left.
    if (previousBounds) {
      const { left, top, right, bottom } = previousBounds;
      for (let y = top; y < bottom; y++) pixels.fill(0, y * frame.width + left, y * frame.width + right);
      dirty = area ? {
        left: Math.min(area.left, left), top: Math.min(area.top, top),
        right: Math.max(area.right, right), bottom: Math.max(area.bottom, bottom),
      } : previousBounds;
    }
    if (area) refract(scale, frame, background, segments, area);
    if (dirty) context.putImageData(frame, 0, 0, dirty.left, dirty.top, dirty.right - dirty.left, dirty.bottom - dirty.top);
    previousBounds = area;
    animation = requestAnimationFrame(draw);
  }

  function canAnimate() {
    return artwork.naturalWidth && !document.hidden &&
      splashMotionEnabled(document.documentElement.dataset.motion, reducedMotion.matches);
  }

  function prepareAtSize() {
    const scale = Math.min(0.6, 280 / width, 500 / height);
    prepareFrame(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    return scale;
  }

  function prepareSurface() {
    try {
      if (!triedSurface) {
        triedSurface = true;
        surface = createWaterSurface(surfaceCanvas);
      }
      if (surface?.resize(width, height, artwork)) return surface;
    } catch {
      // A renderer or texture upload that fails leaves the separate Canvas fallback available.
    }
    surface?.dispose();
    surface = undefined;
  }

  function cancelWarmup() {
    if (!warmup) return;
    if (usesIdleCallback) window.cancelIdleCallback(warmup);
    else window.clearTimeout(warmup);
    warmup = 0;
  }

  function measure() {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (w === width && h === height) return;
    width = w;
    height = h;
    scheduleWarmup();
  }

  function scheduleWarmup() {
    if (warmup || animation || !width || !height || !canAnimate()) return;
    const prepare = () => {
      warmup = 0;
      if (!animation && width && height && canAnimate() && !prepareSurface()) prepareAtSize();
    };
    warmup = usesIdleCallback ? window.requestIdleCallback(prepare, { timeout: 600 }) : window.setTimeout(prepare, 100);
  }

  const sizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : undefined;
  sizeObserver?.observe(host);
  measure();
  artwork.addEventListener("load", scheduleWarmup);

  function normalize(point: Point, bounds: DOMRect): Position {
    return {
      x: (point.clientX - bounds.left) / bounds.width,
      y: (point.clientY - bounds.top) / bounds.height,
    };
  }

  function show() {
    cancelWarmup();
    if (!animation) animation = requestAnimationFrame(draw);
  }

  function addRipple(point: Point) {
    if (!canAnimate()) return;
    const bounds = host.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const position = normalize(point, bounds);
    const { x, y } = position;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    if (drops.length === maxDrops) drops.shift();
    const now = performance.now();
    activeUntil = Math.max(activeUntil, now + tapDuration * 1000 - 68);
    if (width && height) prepareSurface()?.tap(position, now);
    drops.push({
      x,
      y,
      start: now - 68,
      profile: new Float32Array(maxTapReach + 2),
      light: new Float32Array(maxTapReach + 2),
      angle: x * 9 + y * 4,
      cx: 0,
      cy: 0,
      reach: 0,
      extent: 0,
      extentSquared: 0,
      tilt: 0,
    });
    show();
  }

  function start(id: number, point: Point, at: number, target: EventTarget | null) {
    gesture = undefined;
    if (target instanceof Element && target.closest("button, input, textarea, a, [contenteditable]"))
      return;
    gesture = { id, origin: point, at, from: point, last: performance.now() - 32, dragging: false };
  }

  function move(id: number, point: Point, flush = false) {
    if (!gesture || gesture.id !== id) return;
    const distance = Math.hypot(point.clientX - gesture.from.clientX,
      point.clientY - gesture.from.clientY);
    if (distance < (gesture.dragging ? (flush ? 1 : surface ? 8 : 17) : 10)) return;
    const wasDragging = gesture.dragging;
    gesture.dragging = true;
    const now = performance.now() - 32;
    if (wasDragging && !flush && now - gesture.last < (surface ? 13 : 30) && distance < 36) return;
    const from = gesture.from;
    const start = wasDragging ? Math.max(gesture.last, now - 120) : now - Math.min(80, distance * 1.2);
    gesture.from = point;
    gesture.last = now;
    if (!canAnimate()) return;
    const bounds = host.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    if (wake.length === maxWakeSegments) wake.shift();
    const fromPosition = normalize(from, bounds);
    const toPosition = normalize(point, bounds);
    activeUntil = Math.max(activeUntil, now + wakeDuration * 1000);
    if (width && height) prepareSurface()?.trail(fromPosition, toPosition);
    wake.push({ from: fromPosition, to: toPosition, start, end: now });
    show();
  }

  function finish(id: number, point: Point, at: number) {
    if (!gesture || gesture.id !== id) return;
    const travel = Math.hypot(point.clientX - gesture.origin.clientX,
      point.clientY - gesture.origin.clientY);
    if (gesture.dragging || travel >= 10) {
      move(id, point, true);
    } else if (at - gesture.at < 500) {
      addRipple(point);
    }
    gesture = undefined;
  }

  const events = new AbortController();
  const passive = { passive: true, signal: events.signal };
  host.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType !== "touch" && event.isPrimary && event.button === 0) {
        start(event.pointerId, event, event.timeStamp, event.target);
      }
    },
    passive,
  );
  host.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType !== "touch") move(event.pointerId, event);
    },
    passive,
  );
  window.addEventListener(
    "pointerup",
    (event) => {
      if (event.pointerType !== "touch") finish(event.pointerId, event, event.timeStamp);
    },
    passive,
  );
  window.addEventListener(
    "pointercancel",
    (event) => {
      if (event.pointerType !== "touch") gesture = undefined;
    },
    passive,
  );
  // Passive touch events continue during native scrolling even when Pointer Events are cancelled.
  host.addEventListener(
    "touchstart",
    (event) => {
      if (event.touches.length !== 1) {
        gesture = undefined;
        return;
      }
      const point = event.changedTouches[0];
      start(point.identifier, point, event.timeStamp, point.target);
    },
    passive,
  );
  host.addEventListener(
    "touchmove",
    (event) => {
      for (let i = 0; i < event.changedTouches.length; i++) {
        const point = event.changedTouches[i];
        move(point.identifier, point);
      }
    },
    passive,
  );
  host.addEventListener(
    "touchend",
    (event) => {
      for (let i = 0; i < event.changedTouches.length; i++) {
        const point = event.changedTouches[i];
        finish(point.identifier, point, event.timeStamp);
      }
    },
    passive,
  );
  host.addEventListener(
    "touchcancel",
    () => {
      gesture = undefined;
    },
    passive,
  );

  return () => {
    events.abort();
    sizeObserver?.disconnect();
    artwork.removeEventListener("load", scheduleWarmup);
    cancelWarmup();
    cancelAnimationFrame(animation);
    surface?.dispose();
    canvas.hidden = true;
    surfaceCanvas.hidden = true;
  };
}
