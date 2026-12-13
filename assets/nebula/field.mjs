export function mountUniverse(canvas, options) {
  const controller = new AbortController(),
    signal = controller.signal;
  let running = false;
  ("use strict");
  const { drawEdge, hash32, labelOf } = options;
  const ctx = canvas.getContext("2d");
  let seed = 732;
  function rand() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function gaussian() {
    return Math.sqrt(-2 * Math.log(Math.max(0.0001, rand()))) * Math.cos(6.283 * rand());
  }
  const vertices = [];
  function add(x, y, z, r, g, b, s, o) {
    vertices.push(x, y, z, r, g, b, s, o);
  }
  // A continuous color field blends gold, violet and blue-gray through every spiral arm.
  for (let i = 0; i < 19000; i++) {
    const arm = i % 3;
    const t = Math.pow(rand(), 0.65);
    const a = t * 5.1 + arm * 2.094;
    const radius = 0.3 + t * 2.8;
    const spread = 0.1 + t * 0.16;
    const x = Math.cos(a) * radius + gaussian() * spread;
    const z = Math.sin(a) * radius * 0.72 + gaussian() * spread;
    const y = gaussian() * (0.045 + 0.105 * t) + Math.sin(a * 1.5) * 0.15;
    const gold = 0.34 + 0.19 * Math.sin(x * 1.5 + z * 0.85 + y * 0.6);
    const violet = 0.4 + 0.18 * Math.sin(z * 1.7 - x * 0.7 + 1.2);
    const blue = 0.2 + 0.06 * Math.cos(x + z * 1.3);
    const total = gold + violet + blue;
    const color = [0, 1, 2].map(
      (k) =>
        (gold * [0.76, 0.67, 0.5][k] +
          violet * [0.65, 0.55, 0.75][k] +
          blue * [0.46, 0.48, 0.58][k]) /
        total,
    );
    add(x, y, z, ...color, 2 + rand() * 5, 0.026 + rand() * 0.032);
  }
  for (let i = 0; i < 2200; i++) {
    const a = rand() * 6.283;
    const r = Math.pow(rand(), 0.55) * 2.8;
    add(
      Math.cos(a) * r,
      gaussian() * 0.34,
      Math.sin(a) * r * 0.75,
      0.91,
      0.86,
      0.82,
      0.6 + rand() * 1.9,
      0.24 + rand() * 0.53,
    );
  }
  for (let i = 0; i < 650; i++)
    add(
      (rand() - 0.5) * 22,
      (rand() - 0.5) * 15,
      (rand() - 0.5) * 15,
      0.69,
      0.67,
      0.74,
      0.6 + rand() * 1.5,
      0.17 + rand() * 0.5,
    );

  let memories = [],
    links = [],
    search = "",
    visibleLabels = [],
    edges = [],
    dirty = true;
  function setData(items, relationships) {
    const previous = memories[selected]?.id;
    memories = items.map((m) => {
      const n = hash32(m.id),
        t = 0.07 + 0.93 * ((n & 65535) / 65536) ** 0.64;
      const a = t * 5.1 + (n % 3) * 2.094 + ((n >>> 16) / 65536 - 0.5) * 0.65,
        r = 0.32 + t * 2.85;
      return { ...m, p: [Math.cos(a) * r, 0.42 * Math.sin(n), Math.sin(a) * r * 0.72], glow: 0 };
    });
    const byId = new Map(memories.map((m, i) => [m.id, i]));
    links = relationships
      .map((r) => ({ ...r, a: byId.get(r.sourceId), b: byId.get(r.targetId) }))
      .filter((r) => r.a != null && r.b != null)
      .sort((a, b) => b.strength - a.strength);
    velocity = new Float64Array(7 + memories.length);
    if (previous) {
      if (byId.has(previous)) {
        selected = byId.get(previous);
        options.onSelect(memories[selected]);
      } else closeMemory();
    }
    dirty = true;
  }
  let width, height, ratio;
  function resize() {
    dirty = true;
    width = canvas.clientWidth || innerWidth;
    height = canvas.clientHeight || innerHeight;
    ratio = Math.min(devicePixelRatio || 1, 1.6);
    canvas.width = width * ratio;
    canvas.height = height * ratio;
  }
  addEventListener("resize", resize, { signal });
  resize();
  let yaw = 0.26,
    pitch = 0.66,
    targetYaw = yaw,
    targetPitch = pitch,
    distance = 7.8,
    targetDistance = distance,
    flow = true,
    selected = -1,
    last = 0,
    elapsed = 0,
    matrix;

  let center = [0, 0, 0],
    targetCenter = [0, 0, 0],
    lift = 0,
    targetLift = 0,
    savedView = null;
  function makeMatrix() {
    const a = width / height,
      f = 1 / Math.tan(0.59),
      c = Math.cos(yaw),
      s = Math.sin(yaw),
      cx = Math.cos(pitch),
      sx = Math.sin(pitch);
    const rot = [c, s * sx, -s * cx, 0, 0, cx, sx, 0, s, -c * sx, c * cx, 0, 0, 0, -distance, 1];
    rot[12] = -(rot[0] * center[0] + rot[4] * center[1] + rot[8] * center[2]);
    rot[13] = -(rot[1] * center[0] + rot[5] * center[1] + rot[9] * center[2]) + lift;
    rot[14] -= rot[2] * center[0] + rot[6] * center[1] + rot[10] * center[2];
    const proj = [f / a, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.002, -1, 0, 0, -0.2002, 0];
    const out = new Float32Array(16);
    for (let j = 0; j < 4; j++)
      for (let i = 0; i < 4; i++)
        for (let k = 0; k < 4; k++) out[j * 4 + i] += proj[k * 4 + i] * rot[j * 4 + k];
    return out;
  }
  function project(p) {
    const x = matrix[0] * p[0] + matrix[4] * p[1] + matrix[8] * p[2] + matrix[12],
      y = matrix[1] * p[0] + matrix[5] * p[1] + matrix[9] * p[2] + matrix[13],
      w = matrix[3] * p[0] + matrix[7] * p[1] + matrix[11] * p[2] + matrix[15];
    return [((x / w) * 0.5 + 0.5) * width, ((-y / w) * 0.5 + 0.5) * height];
  }
  // Exact critically damped motion. Keep velocity even when a flight is interrupted.
  let velocity = new Float64Array(7 + memories.length);
  function glide(i, value, goal, dt, rate) {
    if (!flow) {
      velocity[i] = 0;
      return goal;
    }
    const gap = value - goal,
      slope = velocity[i] + rate * gap,
      decay = Math.exp(-rate * dt);
    velocity[i] = (velocity[i] - rate * slope * dt) * decay;
    return goal + (gap + slope * dt) * decay;
  }
  function frame(t) {
    if (!running) return;
    requestAnimationFrame(frame);
    if (document.hidden || (!dirty && (!flow || t - last < (pointers.size ? 0 : 30)))) return;
    dirty = false;
    const dt = Math.min((t - last) / 1000, 0.064);
    last = t;
    if (flow) elapsed += dt;
    if (flow && selected < 0 && !pointers.size) targetYaw += dt * 0.026;
    const rate = pointers.size && moved ? 60 : 7;
    yaw = pointers.size && moved ? targetYaw : glide(0, yaw, targetYaw, dt, rate);
    pitch = pointers.size && moved ? targetPitch : glide(1, pitch, targetPitch, dt, rate);
    distance = glide(
      2,
      distance,
      targetDistance,
      dt,
      pointers.size && moved ? 23 : selected >= 0 ? 3.85 : 5.9,
    );
    center = center.map((v, i) => glide(i + 3, v, targetCenter[i], dt, 5.6));
    lift = glide(6, lift, targetLift, dt, 5.2);
    matrix = makeMatrix();
    renderCanvas(dt);
    if (selected >= 0) {
      const xy = project(memories[selected].p);
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = "rgba(255,240,210,.65)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(xy[0], xy[1], 16, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Perspective projection keeps depth and rotation consistent across mobile browsers.
  const sprites = new Map();
  function sprite(r, g, b) {
    const key = [r, g, b].map((v) => Math.round(v * 32)).join(",");
    if (sprites.has(key)) return sprites.get(key);
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const c2 = c.getContext("2d"),
      grad = c2.createRadialGradient(32, 32, 0, 32, 32, 32);
    const rgb = [r, g, b].map((v) => Math.round(v * 255)).join(",");
    grad.addColorStop(0, "rgba(" + rgb + ",1)");
    grad.addColorStop(0.3, "rgba(" + rgb + ",.48)");
    grad.addColorStop(1, "rgba(" + rgb + ",0)");
    c2.fillStyle = grad;
    c2.fillRect(0, 0, 64, 64);
    sprites.set(key, c);
    return c;
  }
  const softPoints = [];
  for (let i = 0; i < vertices.length; i += 8) {
    if (i < 19000 * 8 && (i / 8) % 40) continue;
    softPoints.push({
      p: vertices.slice(i, i + 3),
      image: sprite(...vertices.slice(i + 3, i + 6)),
      size: vertices[i + 6],
      alpha: vertices[i + 7],
      dust: i < 19000 * 8,
    });
  }
  // Bake translucent, irregular dust filaments once, then project them at different depths.
  function veil(rgb) {
    const c = document.createElement("canvas");
    c.width = c.height = 192;
    const g = c.getContext("2d"),
      pixels = g.createImageData(192, 192);
    const grid = Float32Array.from({ length: 16384 }, rand);
    function noise(x, y) {
      const i = Math.floor(x),
        j = Math.floor(y),
        k = (i + 127 * j) & 8191;
      let u = x - i,
        v = y - j;
      u *= u * (3 - 2 * u);
      v *= v * (3 - 2 * v);
      return (
        (1 - v) * (grid[k] * (1 - u) + grid[k + 1] * u) +
        v * (grid[k + 127] * (1 - u) + grid[k + 128] * u)
      );
    }
    for (let j = 0; j < 192; j++)
      for (let i = 0; i < 192; i++) {
        const x = i / 96 - 1,
          y = j / 96 - 1,
          k = (j * 192 + i) * 4;
        const bend = noise(x * 2 + 4, y * 2 + 4);
        let f = 0;
        for (let n = 3, w = 0.53; n < 110; n *= 2, w *= 0.59)
          f += w * noise((x + 2) * n, (y + 2 + bend * 0.48) * n);
        pixels.data.set(rgb, k);
        pixels.data[k + 3] = 255 * Math.max(0, 1 - x * x - y * y) ** 2 * Math.pow(f, 3);
      }
    g.putImageData(pixels, 0, 0);
    return c;
  }
  const mist = [
    [172, 145, 226],
    [255, 206, 148],
    [199, 168, 231],
    [139, 151, 211],
    [255, 222, 193],
  ].map(veil);
  const pearl = sprite(1, 0.84, 0.62);
  function sparkle(x, y, r, intensity) {
    ctx.globalAlpha = 0.36 * intensity;
    ctx.drawImage(pearl, x - r * 2, y - r * 2, 4 * r, 4 * r);
    ctx.globalAlpha = intensity;
    ctx.fillStyle = "#fff5dc";
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    for (const [a, b] of [
      [0.09, -0.09],
      [0.76, 0],
      [0.09, 0.09],
      [0, 1],
      [-0.09, 0.09],
      [-0.76, 0],
      [-0.09, -0.09],
    ])
      ctx.lineTo(x + a * r, y + b * r);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.15, 0, Math.PI * 2);
    ctx.fill();
  }
  // A distant, cached sky moves more slowly than the nearby dust.
  let sky,
    flight = Infinity;
  function paintSky() {
    const margin = 42;
    if (!sky || sky.width !== width + margin * 2 || sky.height !== height + margin * 2) {
      sky = document.createElement("canvas");
      sky.width = width + margin * 2;
      sky.height = height + margin * 2;
      const g = sky.getContext("2d"),
        w = sky.width,
        h = sky.height;
      g.fillStyle = "#0d0c20";
      g.fillRect(0, 0, w, h);
      for (const [x, y, c] of [
        [0.08, 0.7, "#673d783d"],
        [0.88, 0.23, "#51498149"],
        [0.5, 0.49, "#9c6e9140"],
      ]) {
        const glow = g.createRadialGradient(w * x, h * y, 0, w * x, h * y, Math.max(w, h) * 0.58);
        glow.addColorStop(0, c);
        glow.addColorStop(1, "transparent");
        g.fillStyle = glow;
        g.fillRect(0, 0, w, h);
      }
      for (let k = 0; k < 36; k++) {
        const x = rand() * w,
          y = h * (0.86 - (0.7 * x) / w + gaussian() * 0.19),
          r = h * (0.18 + rand() * 0.47);
        g.globalAlpha = 0.08;
        g.drawImage(mist[k % 5], x - r / 2, y - r / 2, r, r);
      }
      for (let k = 0; k < (w * h) / 700; k++) {
        const r = 0.4 + rand() ** 4 * 1.2;
        g.fillStyle = k % 3 ? "#e3dafa" : "#ffe0ad";
        g.globalAlpha = 0.12 + rand() * 0.48;
        g.fillRect(rand() * w, rand() * h, r, r);
      }
    }
    ctx.drawImage(
      sky,
      -margin + 19 * Math.sin(yaw) - center[0] * 6,
      -margin + 15 * Math.sin(pitch) - center[1] * 6,
    );
  }
  const sparks = Array.from({ length: 290 }, (_, k) => {
    const a = rand() * Math.PI * 2,
      r = 0.45 + rand() * 3.75;
    return {
      p: [r * Math.cos(a), gaussian() * 0.84, r * Math.sin(a) * 0.84],
      phase: k * 2.39,
      speed: 0.7 + rand() * 1.7,
    };
  });
  const shower = Array.from({ length: 17 }, (_, i) => ({
    x: ((i * 0.618) % 1) * 0.96 + 0.04,
    y: 0.08 + rand() * 0.57,
    start: 0.09 + rand() * 0.36,
    duration: 0.36 + rand() * 0.29,
    span: 0.26 + rand() * 0.38,
    angle: 0.52 + rand() * 0.2,
  }));
  function paintLights(dt) {
    const near = Math.max(0, Math.min(1, (8 - distance) / 3));
    for (const s of sparks) {
      const [x, y] = project(s.p),
        w = matrix[3] * s.p[0] + matrix[7] * s.p[1] + matrix[11] * s.p[2] + matrix[15];
      if (w < 0.8 || x < 0 || x > width || y < 0 || y > height) continue;
      const flicker = (0.5 + 0.5 * Math.sin(elapsed * s.speed + s.phase)) ** 5;
      const r = Math.min(7, 22 / w) * (0.75 + flicker);
      ctx.globalAlpha = (0.2 + 0.63 * flicker) * (0.78 + 0.22 * near);
      ctx.drawImage(pearl, x - r, y - r, r * 2, r * 2);
      if (flicker > 0.62) sparkle(x, y, r * 0.68, (flicker - 0.62) * 2.1);
    }
    flight += dt / 1.25;
    if (!flow || flight > 1.12) return;
    for (const m of shower) {
      const t = (flight - m.start) / m.duration;
      if (t <= 0 || t >= 1) continue;
      const len = m.span * Math.min(width, height),
        dx = Math.cos(m.angle) * len,
        dy = Math.sin(m.angle) * len;
      const x = m.x * width - dx * (t - 0.52),
        y = m.y * height + dy * (t - 0.52);
      const fade = Math.sin(Math.PI * t) ** 1.4,
        tail = 0.42 * fade;
      const tx = x + dx * tail,
        ty = y - dy * tail;
      const trail = ctx.createLinearGradient(tx, ty, x, y);
      trail.addColorStop(0, "rgba(206,172,255,0)");
      trail.addColorStop(0.72, "#efccf999");
      trail.addColorStop(1, "#fff3ca");
      ctx.globalAlpha = fade * 0.85;
      ctx.strokeStyle = trail;
      ctx.lineWidth = m.span * 2.3;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(x, y);
      ctx.stroke();
      sparkle(x, y, 3 + 4 * m.span, fade);
    }
  }

  function renderCanvas(frameTime) {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    paintSky();
    ctx.globalCompositeOperation = "source-over";
    let i = 0,
      drawingDust = true;
    for (const p of softPoints) {
      if (drawingDust && !p.dust) {
        drawingDust = false;
        ctx.globalCompositeOperation = "lighter";
      }
      i++;
      const w = matrix[3] * p.p[0] + matrix[7] * p.p[1] + matrix[11] * p.p[2] + matrix[15];
      if (w <= 0.3) continue;
      const [x, y] = project(p.p);
      if (p.dust) {
        const size = Math.min(height, (p.size * height * 0.232) / w);
        if (x < -size || x > width + size || y < -size || y > height + size) continue;
        ctx.globalAlpha = p.alpha * 0.55;
        ctx.drawImage(p.image, x - size / 2, y - size / 2, size, size);
        ctx.globalAlpha = p.alpha * 2.7;
        ctx.drawImage(mist[i % 5], x - size * 0.36, y - size * 0.36, size * 0.72, size * 0.72);
      } else {
        if (x < 0 || x > width || y < 0 || y > height) continue;
        const size = Math.min(9, Math.max(1.7, (p.size * 9.5) / w));
        const pulse = 0.84 + 0.16 * Math.sin(elapsed * (0.7 + (i % 7) * 0.13) + i);
        if (i % 97 === 0) sparkle(x, y, 5 * pulse, 0.65 * pulse);
        ctx.globalAlpha = Math.min(1, p.alpha * pulse * (1 + Math.max(0, 8 - distance) * 0.14));
        ctx.drawImage(i % 4 ? p.image : pearl, x - size / 2, y - size / 2, size, size);
      }
    }
    paintLights(frameTime);
    const points = memories.map((m) => project(m.p));
    edges =
      selected < 0 ? [] : links.filter((r) => r.a === selected || r.b === selected).slice(0, 4);
    ctx.globalAlpha = 1;
    for (const edge of edges)
      drawEdge(ctx, ...points[edge.a], ...points[edge.b], 1, edge.a + edge.b, flow ? elapsed : 0);
    const labels = [];
    ctx.globalCompositeOperation = "source-over";
    memories.forEach((m, j) => {
      const [x, y] = project(m.p);
      m.glow = glide(7 + j, m.glow || 0, j === selected ? 1 : 0, frameTime, 7);

      if (x < 0 || x > width || y < 0 || y > height) return;
      const hit = matches(m);
      const related = edges.some((e) => e.a === j || e.b === j);
      const power = m.importance ?? 0.55;
      const size = Math.min(1, Math.sqrt(28 / Math.max(1, memories.length)));
      sparkle(
        x,
        y,
        (2.8 + 3.2 * power + 0.5 * Math.sin(elapsed * 1.5 + j)) * size +
          5 * m.glow +
          (search && hit ? 4 : 0),
        hit ? (j === selected ? 0.9 : 0.52) : 0.06,
      );
      if (hit && (selected === j || related || search || selected < 0))
        labels.push({ x, y, m, score: selected === j ? 3 : related ? 2 : power });
    });
    visibleLabels = [];
    ctx.globalCompositeOperation = "source-over";
    ctx.font = "11px serif";
    ctx.textAlign = "center";
    ctx.shadowColor = "#0f0c20";
    ctx.shadowBlur = 4;
    for (const v of labels.sort((a, b) => b.score - a.score)) {
      if (visibleLabels.length === 8) break;
      if (
        v.y < 86 ||
        v.y > height * (selected < 0 ? 0.79 : 0.63) ||
        v.x < 20 ||
        v.x > width - 20 ||
        visibleLabels.some((l) => Math.abs(l.x - v.x) < 42 && Math.abs(l.y - v.y) < 24)
      )
        continue;
      ctx.globalAlpha = v.score >= 2 || search ? 1 : 0.66;
      ctx.fillStyle = "#f9ecd8";
      ctx.fillText(labelOf(v.m.title), v.x, v.y + 18);
      visibleLabels.push(v);
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }
  function matches(m) {
    return (
      !search || [m.title, m.content, ...(m.tags ?? [])].join(" ").toLowerCase().includes(search)
    );
  }
  function pointer(e) {
    const box = canvas.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  }
  const listen = (event, fn, opts) => canvas.addEventListener(event, fn, { ...opts, signal });
  const pointers = new Map();
  let start,
    moved = false,
    pinch = 0;
  listen("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    start = [e.clientX, e.clientY];
    moved = pointers.size > 1;
    if (pointers.size === 2) {
      const p = [...pointers.values()];
      pinch = Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]);
    }
  });
  listen("pointermove", (e) => {
    const previous = pointers.get(e.pointerId);
    if (!previous) return;
    dirty = true;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 5) moved = true;
    if (pointers.size === 2) {
      const p = [...pointers.values()],
        next = Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]);
      zoom((pinch - next) * 0.012);
      pinch = next;
    } else {
      targetYaw += (e.clientX - previous[0]) * 0.006;
      targetPitch = Math.max(-1.2, Math.min(1.2, targetPitch + (e.clientY - previous[1]) * 0.005));
    }
  });
  listen("pointerup", (e) => {
    pointers.delete(e.pointerId);
    if (moved) return;
    const [px, py] = pointer(e);
    let best = 0,
      dist = Infinity;
    memories.forEach((m, i) => {
      if (!matches(m)) return;
      const p = project(m.p),
        d = Math.hypot(p[0] - px, p[1] - py);
      if (d < dist) {
        dist = d;
        best = i;
      }
    });
    if (dist < 32) openMemory(best);
    else closeMemory();
  });
  listen("pointercancel", (e) => pointers.delete(e.pointerId));
  function zoom(delta) {
    targetDistance = Math.max(3.6, Math.min(12, targetDistance + delta));
    dirty = true;
  }
  listen(
    "wheel",
    (e) => {
      e.preventDefault();
      zoom(e.deltaY * 0.005);
    },
    { passive: false },
  );
  function openMemory(i) {
    if (i === selected) return;
    flight = flow ? 0 : Infinity;
    if (selected < 0)
      savedView = {
        yaw: targetYaw,
        pitch: targetPitch,
        distance: targetDistance,
        center: [...targetCenter],
        lift: targetLift,
      };
    selected = i;
    const m = memories[i];
    dirty = true;
    targetCenter = [...m.p];
    targetDistance = Math.max(3.6, Math.min(4.8, savedView.distance * 0.64));
    targetLift = targetDistance * 0.13;
    targetYaw = savedView.yaw + m.p[0] * 0.14;
    targetPitch = savedView.pitch + m.p[2] * 0.09;

    options.onSelect(m);
  }
  function closeMemory() {
    dirty = true;
    flight = Infinity;
    selected = -1;
    options.onSelect(null);
    if (savedView) {
      targetYaw = savedView.yaw;
      targetPitch = savedView.pitch;
      targetDistance = savedView.distance;
      targetCenter = [...savedView.center];
      targetLift = savedView.lift;
      savedView = null;
    }
  }
  function select(id) {
    const i = memories.findIndex((m) => m.id === id);
    if (i >= 0) openMemory(i);
    else closeMemory();
  }
  flow = !options.reducedMotion;
  setData(options.memories, options.relationships);
  matrix = makeMatrix();
  renderCanvas(0);
  const resume = () => {
    if (running || signal.aborted) return;
    resize();
    running = true;
    last = performance.now();
    frame(last);
  };
  if (!options.paused) resume();
  return {
    setData,
    select,
    resume,
    setSearch(q) {
      search = q.trim().toLowerCase();
      dirty = true;
    },
    resetView() {
      closeMemory();
      targetYaw = 0.26;
      targetPitch = 0.66;
      targetDistance = 7.8;
      targetCenter = [0, 0, 0];
      targetLift = 0;
    },
    locateStars() {
      return memories.map((m) => {
        const [x, y] = project(m.p);
        return { id: m.id, title: m.title, x, y };
      });
    },
    debug() {
      return {
        nodes: memories.length,
        labels: visibleLabels.map((v) => v.m.title),
        links: edges.map((r) => ({ a: r.sourceId, b: r.targetId, strength: r.strength })),
      };
    },
    destroy() {
      running = false;
      controller.abort();
    },
  };
}
