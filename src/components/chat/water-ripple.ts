import { splashMotionEnabled } from "@/lib/splash-gate";

type Drop = {
  x: number;
  y: number;
  start: number;
  trail: boolean;
  duration: number;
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

const maxRadius = 315;
const maxDrops = 4;

export function attachWaterRipple(canvas: HTMLCanvasElement, host: HTMLElement) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  const context = ctx;
  const artwork = new Image();
  artwork.src = "/decor/solid-chat-water.webp";
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const drops: Drop[] = [];
  let frame: ImageData | undefined;
  let background: Uint8ClampedArray | undefined;
  let animation = 0;
  let gesture:
    | { id: number; x: number; y: number; at: number; from: Point; last: number; dragging: boolean }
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
  }

  function prepareWave(drop: Drop, now: number, scale: number, frame: ImageData) {
    const age = Math.max(0, (now - drop.start) / 1000);
    const travel = age * (drop.trail ? 118 : 133);
    const reach = Math.min(maxRadius, travel + 39);
    const release = Math.min(1, (drop.duration - age) / 0.4) * Math.min(1, age / 0.085);
    const rebound =
      (drop.trail ? 15 : 30) * Math.sin(age * 16 + 0.55) * Math.exp(-6 * age) * release;
    const spacing = drop.trail ? 39 : 47;

    // Each swell bends the background and adds a soft light and dark face.
    // A quiet gap between swells keeps the outward motion easy to follow.
    for (let radius = 0; radius <= Math.ceil(reach) + 1; radius++) {
      const centre = radius / 27;
      const press = rebound * centre * Math.exp(-centre * centre * 0.55);
      let slope = 0;
      let reflected = 0;
      for (let crest = 0; crest < 3; crest++) {
        const front = travel - crest * spacing;
        if (front <= 0) break;
        const band = (radius - front) / (drop.trail ? 17 : 20);
        if (Math.abs(band) >= 1) continue;
        const envelope = 1 - band * band;
        const strength = (1 - crest * 0.12) * Math.min(1, front / 24);
        slope += band * envelope * envelope * strength * 3.5;
        const lightFace = Math.max(0, 1 - Math.abs(band - 0.31) / 0.53);
        const shadowFace = Math.max(0, 1 - Math.abs(band + 0.37) / 0.58);
        reflected += (lightFace ** 2 - shadowFace ** 2 * 0.68) * strength;
      }
      const edge = Math.min(1, Math.max(0, (reach - radius) / 15));
      const wave = edge * release * Math.min(1, radius / 22) * Math.exp(-0.35 * age);
      drop.profile[radius] = (press * edge + slope * wave * (drop.trail ? 26 : 35)) * scale;
      drop.light[radius] = reflected * wave * (drop.trail ? 0.6 : 0.82);
    }
    drop.cx = drop.x * frame.width;
    drop.cy = drop.y * frame.height;
    drop.reach = reach;
    drop.extent = (reach + 16) * scale;
    drop.extentSquared = drop.extent * drop.extent;
    drop.tilt = Math.sin(age * 5 + drop.angle) * 3;
  }

  function refract(scale: number, frame: ImageData, background: Uint8ClampedArray) {
    const { width, height, data } = frame;
    const left = Math.max(0, Math.floor(Math.min(...drops.map((drop) => drop.cx - drop.extent))));
    const right = Math.min(
      width - 1,
      Math.ceil(Math.max(...drops.map((drop) => drop.cx + drop.extent))),
    );
    const top = Math.max(0, Math.floor(Math.min(...drops.map((drop) => drop.cy - drop.extent))));
    const bottom = Math.min(
      height - 1,
      Math.ceil(Math.max(...drops.map((drop) => drop.cy + drop.extent))),
    );

    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        let moveX = 0;
        let moveY = 0;
        let light = 0;
        for (const drop of drops) {
          const dx = x - drop.cx;
          const dy = y - drop.cy;
          const distanceSquared = dx * dx + dy * dy;
          if (distanceSquared > drop.extentSquared) continue;
          const distance = Math.sqrt(distanceSquared);
          const nx = dx / Math.max(1, distance);
          const ny = dy / Math.max(1, distance);
          const radius = distance / scale;
          const bend =
            (4 * (nx * nx - ny * ny) + 5 * nx * ny + drop.tilt * ny) * Math.min(1, radius / 48);
          const rad = Math.max(0, radius + bend);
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

        const movement = Math.abs(moveX) + Math.abs(moveY);
        const contrast = Math.min(0.6, Math.max(-0.33, light));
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
      if (now - drops[index].start >= drops[index].duration * 1000) drops.splice(index, 1);
    }
    if (!drops.length || document.hidden || !canvas.isConnected) {
      drops.length = 0;
      canvas.hidden = true;
      return;
    }
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    const scale = Math.min(0.6, 280 / width, 500 / height);
    prepareFrame(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    if (!frame || !background) return;
    frame.data.fill(0);
    for (const drop of drops) prepareWave(drop, now, scale, frame);
    refract(scale, frame, background);
    context.putImageData(frame, 0, 0);
    animation = requestAnimationFrame(draw);
  }

  function addRipple(point: Point, trail: boolean) {
    if (!artwork.naturalWidth || document.hidden ||
      !splashMotionEnabled(document.documentElement.dataset.motion, reducedMotion.matches)) return;
    const bounds = host.getBoundingClientRect();
    const x = (point.clientX - bounds.left) / bounds.width;
    const y = (point.clientY - bounds.top) / bounds.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    if (drops.length === maxDrops) drops.shift();
    const now = performance.now();
    drops.push({
      x,
      y,
      start: now - 76,
      trail,
      duration: trail ? 1.76 : 2.1,
      profile: new Float32Array(maxRadius + 2),
      light: new Float32Array(maxRadius + 2),
      angle: x * 9 + y * 4,
      cx: 0,
      cy: 0,
      reach: 0,
      extent: 0,
      extentSquared: 0,
      tilt: 0,
    });
    canvas.hidden = false;
    if (!animation) animation = requestAnimationFrame(draw);
  }

  function start(id: number, point: Point, at: number, target: EventTarget | null) {
    if (
      target instanceof Element &&
      target.closest("button, input, textarea, a, [contenteditable]")
    )
      return;
    gesture = {
      id,
      x: point.clientX,
      y: point.clientY,
      at,
      from: point,
      last: at,
      dragging: false,
    };
  }

  function move(id: number, point: Point, at: number) {
    if (!gesture || gesture.id !== id) return;
    if (!gesture.dragging && Math.hypot(point.clientX - gesture.x, point.clientY - gesture.y) <= 10)
      return;
    gesture.dragging = true;
    const distance = Math.hypot(
      point.clientX - gesture.from.clientX,
      point.clientY - gesture.from.clientY,
    );
    if (distance < 24 || (at - gesture.last < 115 && distance < 64)) return;
    addRipple(point, true);
    gesture.from = point;
    gesture.last = at;
  }

  function finish(id: number, point: Point, at: number) {
    if (!gesture || gesture.id !== id) return;
    if (gesture.dragging || Math.hypot(point.clientX - gesture.x, point.clientY - gesture.y) > 10) {
      move(id, point, at);
    } else if (at - gesture.at < 500) {
      addRipple(point, false);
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
      if (event.pointerType !== "touch") move(event.pointerId, event, event.timeStamp);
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
      for (const point of Array.from(event.changedTouches))
        move(point.identifier, point, event.timeStamp);
    },
    passive,
  );
  host.addEventListener(
    "touchend",
    (event) => {
      for (const point of Array.from(event.changedTouches))
        finish(point.identifier, point, event.timeStamp);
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
    cancelAnimationFrame(animation);
    canvas.hidden = true;
  };
}
