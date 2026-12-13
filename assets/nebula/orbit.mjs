function tween(ms, paint, signal) {
  return new Promise((resolve) => {
    let start;
    function frame(now) {
      if (signal?.aborted) {
        resolve();
        return;
      }
      start ??= now;
      const u = Math.min(1, (now - start) / ms);
      paint(u);
      if (u < 1) requestAnimationFrame(frame);
      else resolve();
    }
    requestAnimationFrame(frame);
  });
}
let cached;
export function nightSky() {
  return (cached ??= createSky());
}
function createSky() {
  const tau = 2 * Math.PI,
    { cos, sin } = Math;
  function canvas(w, h) {
    const a = document.createElement("canvas");
    a.width = w;
    a.height = h;
    return a;
  }
  function glow(g, x, y, r, c) {
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, c);
    grad.addColorStop(1, "transparent");
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  function star(g, x, y, r) {
    g.save();
    g.translate(x, y);
    g.fillStyle = "#fff2cf";
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * tau) / 8,
        k = i % 2 ? r * 0.16 : r;
      g.lineTo(cos(a) * k, sin(a) * k);
    }
    g.fill();
    g.restore();
  }
  const sky = canvas(900, 1400),
    s = sky.getContext("2d");
  s.fillStyle = "#0c0b20";
  s.fillRect(0, 0, 900, 1400);
  s.globalCompositeOperation = "lighter";
  let seed = 710;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const noiseGrid = Float32Array.from({ length: 65536 }, rand);
  function noise(x, y) {
    const i = Math.floor(x),
      j = Math.floor(y),
      k = i + j * 256;
    let u = x - i,
      v = y - j;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    return (
      (noiseGrid[k & 65535] * (1 - u) + noiseGrid[(k + 1) & 65535] * u) * (1 - v) +
      (noiseGrid[(k + 256) & 65535] * (1 - u) + noiseGrid[(k + 257) & 65535] * u) * v
    );
  }
  const fog = canvas(540, 840),
    fg = fog.getContext("2d"),
    pix = fg.createImageData(540, 840);
  for (let i = 0; i < 540 * 840; i++) {
    const x = i % 540,
      y = (i / 540) | 0,
      w = noise(x / 126, y / 138),
      v = noise(x / 91 + 14, y / 142);
    let a = x / 80 + w * 1.6,
      b = y / 88 + v * 1.3,
      f = 0;
    for (let j = 0, k = 0.58; j < 7; j++, k *= 0.57) {
      f += noise(a, b) * k;
      a = a * 2.08 + 31;
      b = b * 2.07 - 9;
    }
    const d = Math.sin((y + x * 0.55) / 78 + v * 3.2 + f * 2.7),
      q = (0.12 + Math.pow(1 - Math.abs(d), 2) * 0.86) * Math.pow(f, 3) * 295;
    pix.data[4 * i] = q * (0.53 + w * 0.9);
    pix.data[4 * i + 1] = q * (0.46 + w * 0.47);
    pix.data[4 * i + 2] = q * (1.6 - w * 0.5);
    pix.data[4 * i + 3] = 255;
  }
  fg.putImageData(pix, 0, 0);
  s.drawImage(fog, 0, 0, 900, 1400);
  for (let i = 0; i < 14000; i++) {
    const x = rand() * 900,
      y = rand() * 1400,
      r = rand() ** 6 * 1.45 + 0.23;
    s.globalAlpha = rand() * 0.86;
    s.fillStyle = "#ffecd9";
    s.fillRect(x, y, r, r);
    if (i % 100 === 0) {
      glow(s, x, y, 16, "#ffb7a680");
      star(s, x, y, rand() * 7 + 2);
    }
  }
  const background = "url(" + sky.toDataURL("image/jpeg", 0.92) + ")";
  function ticket(d, front) {
    const a = canvas(600, 224),
      g = a.getContext("2d");
    g.beginPath();
    g.roundRect(4, 4, 592, 216, 22);
    for (const y of [4, 220]) {
      g.moveTo(474, y);
      g.arc(460, y, 14, 0, tau);
    }
    g.clip("evenodd");
    g.save();
    g.filter = "saturate(72%) brightness(89%)";
    g.drawImage(sky, 0, (d.day % 13) * 59, 900, 336, 0, 0, 600, 224);
    g.restore();
    g.fillStyle = front ? "#201e30c4" : "#80798c8c";
    g.fillRect(0, 0, 600, 224);
    g.strokeStyle = "#dcd3c9";
    g.lineWidth = 6;
    for (const i of [5, 13]) {
      g.beginPath();
      g.roundRect(i, i, 600 - i * 2, 224 - i * 2, 18);
      g.stroke();
      g.lineWidth = 2;
    }
    g.setLineDash([6, 5]);
    g.beginPath();
    g.moveTo(460, 14);
    g.lineTo(460, 210);
    g.stroke();
    g.setLineDash([]);
    g.save();
    g.translate(front ? 526 : 214, front ? 145 : 133);
    g.scale(front ? 0.32 : 1, front ? 0.32 : 1);
    for (let i = 0; i < 9; i++) {
      g.beginPath();
      g.ellipse(0, 0, 92 + i * 2, i < 3 ? 92 + i * 2 : 40, i * 0.61, 0, tau);
      g.stroke();
    }
    star(g, 0, 0, 39);
    for (let i = 0; i < 48; i++) {
      g.rotate(tau / 48);
      g.fillStyle = "#ffdfa5";
      g.fillRect(0, 95, 2, i % 4 ? 4 : 12);
    }
    g.restore();
    g.fillStyle = "#ffe2ae";
    g.textAlign = "center";
    g.font = "italic 32px Georgia";
    g.fillText(d.month + " / " + String(d.day).padStart(2, "0"), 527, front ? 83 : 117);
    g.font = "18px serif";
    g.fillText("☽   ◐   ●   ◑   ☾", 236, 47);
    if (front) {
      g.fillStyle = "#fff0d3";
      g.font = "34px serif";
      g.fillText(Array.from(d.title).slice(0, 11).join(""), 235, 126, 390);
      g.font = "italic 20px Georgia";
      g.fillText("Y i s l e", 235, 178);
    }
    for (const x of [26, 438, 574]) for (const y of [26, 198]) star(g, x, y, 12);
    return a;
  }
  const clamp = (x) => Math.min(1, Math.max(0, x)),
    smooth = (x) => ((x = clamp(x)), x * x * (3 - 2 * x));
  return {
    background,
    async fly(container, data, signal) {
      const d = data[0];
      const el = canvas(1, 1);
      el.style.background = "#0c0b20";
      el.className = "sl-flight";
      container.append(el);
      const w = innerWidth,
        h = innerHeight,
        scale = Math.min(devicePixelRatio, 1.7, 1500 / Math.max(w, h)),
        g = el.getContext("2d");
      el.width = w * scale;
      el.height = h * scale;
      g.scale(scale, scale);
      const unit = Math.min(w, h * 0.65),
        cx = w / 2,
        cy = h * 0.49;
      const cards = data.map((v) => {
          const a = canvas(240, 90);
          a.getContext("2d").drawImage(ticket(v, false), 0, 0, 240, 90);
          return a;
        }),
        hero = ticket(d, true);
      const sparks = Array.from({ length: 280 }, () => [rand(), rand() * tau, rand()]);
      function pose(t, side, time) {
        const a = 1.63 + (side * tau) / 3 + 7.9 * t + time,
          r = Math.exp(-3.64 * t);
        return [cx + unit * 0.49 * r * cos(a), cy + h * 0.411 * r * sin(a), r, a];
      }
      await tween(
        3720,
        (u) => {
          const travel = clamp((u - 0.14) / 0.78),
            turn = travel * 2.9 + travel ** 3 * 2.6;
          const close = smooth((u - 0.64) / 0.27),
            light = smooth((u - 0.89) / 0.11);
          g.globalAlpha = 1;
          g.fillStyle = "#09091a";
          g.fillRect(0, 0, w, h);
          g.save();
          g.translate(cx, cy);
          g.rotate(turn * 0.075);
          const z = Math.max(w / 900, h / 1400) * (1.28 + travel * 0.43);
          g.drawImage(sky, -450 * z, -700 * z, 900 * z, 1400 * z);
          g.restore();
          g.globalCompositeOperation = "lighter";
          for (const [p, a, size] of sparks) {
            const rad = ((p + 1 - travel * 0.32) % 1) * Math.hypot(w, h) * 0.66,
              ang = a + turn * 0.18;
            g.globalAlpha = 0.25 + 0.65 * Math.abs(sin(a * 3 + u * 9));
            star(g, cx + cos(ang) * rad, cy + sin(ang) * rad, size * 4 + 0.6);
          }
          g.globalAlpha = 1;
          glow(g, cx, cy, unit * 0.64, "#b0a1c74c");
          for (let side = 0; side < 3; side++) {
            for (const shift of [-0.027, 0.023, 0]) {
              g.beginPath();
              for (let j = 0; j <= 160; j++) {
                const t = close * 1.28 + j / 120,
                  [x, y, r, a] = pose(t, side, turn);
                g.lineTo(x + cos(a) * unit * r * shift, y + sin(a) * unit * r * shift);
              }
              g.strokeStyle =
                "rgba(240,218,190," + 0.26 * smooth((u - 0.08) / 0.25) * (1 - close) + ")";
              g.lineWidth = 1;
              g.stroke();
            }
          }
          g.globalCompositeOperation = "source-over";
          for (let i = 42; i >= -5; i--)
            for (let side = 0; side < 3; side++) {
              const step = 0.032,
                offset = travel * 10,
                idx = i - Math.floor(offset);
              const t = (i + (offset % 1)) * step + close * 1.28;
              if (t < -0.12 || t > 1.4) continue;
              const [x, y, r, a] = pose(t, side, turn),
                entry = smooth((u - 0.045 - 0.085 * (1 - clamp(t)) - 0.026 * sin(idx * 63)) / 0.15);
              const angle = Math.atan2(
                h * 0.411 * (7.9 * cos(a) - 3.64 * sin(a)),
                unit * 0.49 * (-7.9 * sin(a) - 3.64 * cos(a)),
              );
              const width = unit * 0.297 * r,
                roll = 0.48 + 0.52 * Math.abs(cos(a * 1.6 + turn));
              g.save();
              g.translate(x + cos(idx * 14) * (1 - entry) * w, y + sin(idx * 17) * (1 - entry) * h);
              g.rotate(angle + Math.PI / 2 + (1 - entry) * 2.3 + 0.22 * sin(a * 2));
              g.transform(roll, 0, 0.21 * sin(a), 1, 0, 0);
              g.globalAlpha = 0.92 * entry * clamp((t + 0.12) / 0.13) * clamp((1.4 - t) * 4);
              g.drawImage(
                cards[(idx + side + 60) % cards.length],
                -width / 2,
                -width * 0.185,
                width,
                width * 0.37,
              );
              g.restore();
            }
          const f = smooth((u - 0.08) / 0.36),
            q = smooth((u - 0.31) / 0.55),
            [mx, my, mr, ma] = pose(q * 1.34, 0, turn);
          const size = unit * ((1 - f) * 0.87 + f * 0.45 * mr);
          g.save();
          g.translate(cx + (mx - cx) * f, cy + (my - cy) * f);
          g.rotate(-0.1 + f * (ma - 1.6));
          g.scale(1, 0.06 + 0.94 * Math.abs(cos(f * Math.PI)));
          g.drawImage(
            f < 0.5 ? hero : cards[data.indexOf(d)],
            -size / 2,
            -size * 0.185,
            size,
            size * 0.37,
          );
          g.restore();
          g.globalCompositeOperation = "lighter";
          g.globalAlpha = smooth(u / 0.26);
          glow(g, cx, cy, unit * (0.17 + light * 0.8), "#ffd5b9dc");
          star(g, cx, cy, unit * (0.047 + light * 0.48));
          g.save();
          g.translate(cx, cy);
          g.scale(1, 0.017 + light * 0.045);
          glow(g, 0, 0, w * 0.64, "#ffe7df");
          g.restore();
          g.globalCompositeOperation = "source-over";
          g.globalAlpha = light;
          g.fillStyle = "#fffaf4";
          g.fillRect(0, 0, w, h);
          g.globalAlpha = 1;
          el.style.opacity = 1;
        },
        signal,
      );
      return el;
    },
  };
}
export async function tear(b, signal) {
  const stub = b.querySelector(".stub"),
    height = stub.offsetHeight;
  b.classList.add("torn");
  // Two portions of the same paper meet at a descending hinge.
  const flap = stub.cloneNode(true);
  flap.classList.add("flap");
  flap.setAttribute("aria-hidden", "true");
  b.append(flap);
  const teeth = Array.from(
    { length: 70 },
    (_, i) => 0.6 + Math.sin(i * 7.73) * 0.58 + Math.random() * 1.55,
  );
  const width = stub.offsetWidth;
  const layer = document.createElement("canvas"),
    ink = layer.getContext("2d");
  const ratio = Math.min(2, devicePixelRatio || 1),
    pad = 60;
  layer.width = (width + pad * 2) * ratio;
  layer.height = (height + pad * 2) * ratio;
  layer.style.cssText =
    "position:absolute;pointer-events:none;right:-60px;top:-60px;width:" +
    (width + 120) +
    "px;height:" +
    (height + 120) +
    "px";
  layer.setAttribute("aria-hidden", "true");
  b.append(layer);
  ink.scale(ratio, ratio);
  ink.translate(pad, pad);
  const dust = Array.from({ length: 92 }, (_, i) => {
    const u = Math.random();
    return {
      u,
      y: Math.random() * height,
      start: 0.045 + (1 - u) * 0.49 + Math.random() * 0.06,
      dx: Math.random() * 30 - 10,
      dy: 12 + Math.random() * 29,
      r: 0.5 + Math.random() * 1.15,
      color: ["#e3d7c9", "#c5bfd2", "#b2b6cb"][i % 3],
    };
  });
  await tween(
    810,
    (t) => {
      const p = t,
        cut = height * (p * p * (3 - 2 * p) * 0.52 + p * 0.48);
      const edges = ["0 0"];
      for (let i = 0; i <= 68; i++) {
        const y = (i * height) / 68;
        if (y >= cut) break;
        edges.push(teeth[i] + "px " + y + "px");
      }
      stub.style.clipPath = "inset(" + cut + "px 0 0 0)";
      flap.style.clipPath =
        "polygon(100% 0,100% " +
        (cut + 0.6) +
        "px,0 " +
        (cut + 0.6) +
        "px," +
        edges.reverse().join(",") +
        ",0 0)";
      flap.style.transformOrigin = "0 " + cut + "px";
      flap.style.transform = "skewX(" + -p * 10 + "deg)";
    },
    signal,
  );
  // Hold the torn corner at the hinge, then feather it from the outer edge inward.
  if (!signal.aborted)
    await tween(
      725,
      (t) => {
        const a = Math.max(0, (t - 0.105) / 0.895),
          ease = a * a * (3 - 2 * a);
        const x = 7 * ease,
          y = -7 * ease;
        flap.style.transform = "translate(" + x + "px," + y + "px) skewX(-10deg)";
        const fade = 100 - 158 * a;
        const mask = "linear-gradient(90deg,black " + fade + "%,transparent " + (fade + 40) + "%)";
        flap.style.webkitMaskImage = mask;
        flap.style.maskImage = mask;
        flap.style.opacity = 1 - ease;
        ink.clearRect(-pad, -pad, width + 2 * pad, height + 2 * pad);
        for (const m of dust) {
          const f = (a - m.start) / 0.4;
          if (f <= 0 || f >= 1) continue;
          const px = m.u * width + (height - m.y) * 0.176 + x + f * m.dx;
          const py = m.y + y - m.dy * f + 3 * Math.sin(5 * f + m.u * 7);
          ink.globalAlpha = 0.77 * Math.sin(Math.PI * f);
          ink.fillStyle = m.color;
          ink.beginPath();
          ink.arc(px, py, m.r * (1 - 0.55 * f), 0, Math.PI * 2);
          ink.fill();
        }
      },
      signal,
    );
  layer.remove();
  flap.remove();
  stub.style.removeProperty("clip-path");
  b.classList.remove("torn");
}
