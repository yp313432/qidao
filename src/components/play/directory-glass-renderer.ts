import { backgroundImageRect } from "@/lib/background-framing";

const vertexSource = `
  attribute vec2 corner;
  varying vec2 uv;

  void main() {
    uv = vec2(corner.x * .5 + .5, .5 - corner.y * .5);
    gl_Position = vec4(corner, 0.0, 1.0);
  }
`;

const fragmentSource = `
  precision mediump float;
  varying vec2 uv;
  uniform sampler2D wallpaper;
  uniform vec2 screen;
  uniform vec4 card;
  uniform float radius;

  void main() {
    vec2 p = (uv - .5) * card.zw;
    vec2 q = abs(p) - (card.zw * .5 - radius);
    vec2 cornerOffset = max(q, 0.0);
    float inside = radius - length(cornerOffset) - min(max(q.x, q.y), 0.0);
    if (inside <= 0.0 || inside >= 13.0) discard;

    vec2 axis = q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec2 normal = sign(p) * (length(cornerOffset) > 0.0 ? normalize(cornerOffset) : axis);
    float rim = 1.0 - smoothstep(1.0, 13.0, inside);
    vec2 sampleUV = (card.xy + uv * card.zw - normal * (5.8 * rim)) / screen;
    vec4 color = texture2D(wallpaper, sampleUV);
    float facingLight = dot(normal, normalize(vec2(-.65, -.85)));
    color.rgb = mix(color.rgb, vec3(1.0), max(0.0, facingLight) * rim * .10);
    color.rgb *= 1.0 + min(0.0, facingLight) * rim * .11;
    gl_FragColor = vec4(color.rgb, color.a * smoothstep(0.0, 1.1, inside) * rim);
  }
`;

function createProgram(gl: WebGLRenderingContext) {
  const vertex = gl.createShader(gl.VERTEX_SHADER);
  const fragment = gl.createShader(gl.FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.shaderSource(vertex, vertexSource);
  gl.shaderSource(fragment, fragmentSource);
  gl.compileShader(vertex);
  gl.compileShader(fragment);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
  return null;
}

function positionFraction(value: string) {
  return value.endsWith("%") ? (Number.parseFloat(value) || 0) / 100 : .5;
}

/** Match the image frame that the page already rendered, including its saved crop. */
function paintWallpaper(ctx: CanvasRenderingContext2D, img: HTMLImageElement, width: number, height: number) {
  const scale = Math.min(1, 560 / width, 880 / height);
  const bounds = img.getBoundingClientRect();
  const style = getComputedStyle(img);
  if (style.filter !== "none" && !("filter" in ctx)) return false;
  const [x = "50%", y = "50%"] = style.objectPosition.split(" ");
  const rect = backgroundImageRect(bounds, { width: img.naturalWidth, height: img.naturalHeight },
    style.objectFit === "contain" ? { fit: "contain" } : {
      fit: "cover", zoom: 1, x: positionFraction(x), y: positionFraction(y),
    });

  ctx.canvas.width = Math.round(width * scale);
  ctx.canvas.height = Math.round(height * scale);
  ctx.globalAlpha = Number(style.opacity);
  ctx.filter = style.filter.replace(/blur\(([\d.]+)px\)/g, (_, px: string) => `blur(${Number(px) * scale}px)`);
  ctx.drawImage(img, (bounds.x + rect.x) * scale, (bounds.y + rect.y) * scale, rect.width * scale, rect.height * scale);
  return true;
}

export function attachDirectoryGlass(host: HTMLElement, canvas: HTMLCanvasElement, image: HTMLImageElement) {
  const gl = canvas.getContext("webgl", {
    alpha: true, antialias: false, premultipliedAlpha: false,
    depth: false, stencil: false, powerPreference: "low-power",
  });
  if (!gl) return;
  const picture = document.createElement("canvas").getContext("2d");
  const program = createProgram(gl);
  const buffer = gl.createBuffer();
  const texture = gl.createTexture();

  function disposeGL() {
    if (!gl) return;
    gl.deleteTexture(texture);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
  }

  if (!picture || !program || !buffer || !texture) {
    disposeGL();
    return;
  }

  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.uniform1i(gl.getUniformLocation(program, "wallpaper"), 0);
  const screenUniform = gl.getUniformLocation(program, "screen");
  const cardUniform = gl.getUniformLocation(program, "card");
  const radiusUniform = gl.getUniformLocation(program, "radius");
  const cards = Array.from(host.querySelectorAll<HTMLElement>(".glass-directory__entry"));

  let frame = 0;
  let width = 0;
  let height = 0;
  let sourceDirty = true;
  let visible = true;

  function draw() {
    frame = 0;
    if (!gl || !picture || gl.isContextLost() || !image.naturalWidth || document.hidden || !visible) return;
    const viewWidth = window.innerWidth;
    const viewHeight = window.innerHeight;
    const bounds = host.getBoundingClientRect();
    if (!viewWidth || !viewHeight || !bounds.width || !bounds.height) return;
    if (sourceDirty || width !== viewWidth || height !== viewHeight) {
      try {
        if (!paintWallpaper(picture, image, viewWidth, viewHeight)) return;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture.canvas);
        if (gl.getError() !== gl.NO_ERROR) return;
      } catch {
        return;
      }
      width = viewWidth;
      height = viewHeight;
      sourceDirty = false;
      gl.uniform2f(screenUniform, width, height);
    }

    const scale = Math.min(1, 560 / bounds.width, 520 / bounds.height);
    const drawingWidth = Math.round(bounds.width * scale);
    const drawingHeight = Math.round(bounds.height * scale);
    if (canvas.width !== drawingWidth || canvas.height !== drawingHeight) {
      canvas.width = drawingWidth;
      canvas.height = drawingHeight;
    }

    gl.clear(gl.COLOR_BUFFER_BIT);
    for (const entry of cards) {
      const box = entry.getBoundingClientRect();
      if (!box.width || !box.height || box.bottom <= 0 || box.top >= height) continue;
      const x = Math.round((box.left - bounds.left) * scale);
      const y = drawingHeight - Math.round((box.bottom - bounds.top) * scale);
      gl.viewport(x, y, Math.round(box.width * scale), Math.round(box.height * scale));
      gl.uniform4f(cardUniform, box.left, box.top, box.width, box.height);
      gl.uniform1f(radiusUniform, Math.min(18, box.height / 2));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    host.dataset.refracting = "";
  }

  function schedule() {
    if (!frame && !document.hidden && visible) frame = requestAnimationFrame(draw);
  }
  function reload() {
    sourceDirty = true;
    schedule();
  }
  function lose() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    delete host.dataset.refracting;
  }

  const observer = new ResizeObserver(schedule);
  observer.observe(host);
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    schedule();
  });
  visibility.observe(host);
  const events = new AbortController();
  const passive = { passive: true, signal: events.signal };
  window.addEventListener("scroll", schedule, { ...passive, capture: true });
  window.addEventListener("resize", reload, passive);
  document.addEventListener("visibilitychange", schedule, passive);
  image.addEventListener("load", reload, passive);
  canvas.addEventListener("webglcontextlost", lose, passive);
  schedule();

  return () => {
    events.abort();
    observer.disconnect();
    visibility.disconnect();
    lose();
    disposeGL();
  };
}
