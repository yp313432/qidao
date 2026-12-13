export type WaterPoint = { x: number; y: number };

const stepMs = 1000 / 60;
const frameMs = 1000 / 32;
const neutralHeight = 128;
const heightEncoding = 50;

const vertexShader = `
  attribute vec2 corner;
  varying vec2 uv;

  void main() {
    uv = vec2(corner.x + 1.0, 1.0 - corner.y) * .5;
    gl_Position = vec4(corner, 0, 1);
  }
`;

const fragmentShader = `
  precision mediump float;
  varying vec2 uv;
  uniform sampler2D backdrop;
  uniform sampler2D field;
  uniform vec2 cell;
  uniform vec2 pixel;
  uniform vec2 cover;
  uniform float fade;

  void main() {
    vec2 slope = vec2(
      texture2D(field, uv + vec2(cell.x, 0)).r - texture2D(field, uv - vec2(cell.x, 0)).r,
      texture2D(field, uv + vec2(0, cell.y)).r - texture2D(field, uv - vec2(0, cell.y)).r
    );
    float strength = length(slope);
    float opacity = smoothstep(.006, .042, strength) * .94;
    vec2 bend = clamp(slope * 82.0, -11.0, 11.0) * pixel;
    vec3 color = texture2D(backdrop, .5 + (uv + bend - .5) * cover).rgb;
    float light = dot(slope, vec2(-.48, -.80));
    color = mix(color, vec3(1), clamp(light * 3.1, 0.0, .32));
    color *= 1.0 + clamp(light * 1.92, -.21, 0.0);
    gl_FragColor = vec4(color, opacity * fade);
  }
`;

function createProgram(gl: WebGLRenderingContext) {
  const vertex = gl.createShader(gl.VERTEX_SHADER);
  const fragment = gl.createShader(gl.FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.shaderSource(vertex, vertexShader);
  gl.shaderSource(fragment, fragmentShader);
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

function createTexture(gl: WebGLRenderingContext, unit: number) {
  const texture = gl.createTexture();
  if (!texture) return null;
  gl.activeTexture(unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

export function createWaterSurface(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("webgl", {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    powerPreference: "low-power",
  });
  if (!context) return;
  const gl = context;
  const program = createProgram(gl);
  const buffer = gl.createBuffer();
  const backdrop = createTexture(gl, gl.TEXTURE0);
  const field = createTexture(gl, gl.TEXTURE1);

  function dispose() {
    gl.deleteTexture(backdrop);
    gl.deleteTexture(field);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  if (!program || !buffer || !backdrop || !field) {
    dispose();
    return;
  }

  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1i(gl.getUniformLocation(program, "backdrop"), 0);
  gl.uniform1i(gl.getUniformLocation(program, "field"), 1);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  const uniforms = {
    cover: gl.getUniformLocation(program, "cover"),
    cell: gl.getUniformLocation(program, "cell"),
    pixel: gl.getUniformLocation(program, "pixel"),
    fade: gl.getUniformLocation(program, "fade"),
  };
  let width = 0;
  let height = 0;
  let cols = 0;
  let rows = 0;
  let previous = new Float32Array(0);
  let current = new Float32Array(0);
  let damping = new Float32Array(0);
  let encoded = new Uint8Array(0);
  let lastFrame = 0;
  let lastStep = 0;
  let ready = false;
  const rebounds: { point: WaterPoint; at: number; power: number }[] = [];

  function reset() {
    current.fill(0);
    previous.fill(0);
    rebounds.length = 0;
    lastFrame = 0;
    lastStep = 0;
  }

  function resize(w: number, h: number, image: HTMLImageElement) {
    if (gl.isContextLost()) return false;
    if (w === width && h === height) return ready;
    width = w;
    height = h;
    const cellSize = Math.max(3.2, w / 108, h / 180);
    cols = Math.max(4, Math.ceil(w / cellSize));
    rows = Math.max(4, Math.ceil(h / cellSize));
    const cells = cols * rows;
    current = new Float32Array(cells);
    previous = new Float32Array(cells);
    damping = new Float32Array(cells);
    encoded = new Uint8Array(cells).fill(neutralHeight);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const edge = Math.min(x, y, cols - 1 - x, rows - 1 - y, 7);
        damping[y * cols + x] = .73 + .255 * edge / 7;
      }
    }
    reset();

    const scale = Math.min(.84, 360 / w, 640 / h);
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.cell, 1 / cols, 1 / rows);
    gl.uniform2f(uniforms.pixel, 1 / w, 1 / h);
    const cover = Math.max(w / image.naturalWidth, h / image.naturalHeight);
    gl.uniform2f(uniforms.cover, w / (image.naturalWidth * cover), h / (image.naturalHeight * cover));
    if (!ready) {
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, cols, rows, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, encoded);
    ready = gl.getError() === gl.NO_ERROR;
    return ready;
  }

  function stir(point: WaterPoint, power: number, radius: number) {
    const cx = point.x * cols - .5;
    const cy = point.y * rows - .5;
    for (let y = Math.max(1, Math.floor(cy - radius)); y <= Math.min(rows - 2, Math.ceil(cy + radius)); y++) {
      for (let x = Math.max(1, Math.floor(cx - radius)); x <= Math.min(cols - 2, Math.ceil(cx + radius)); x++) {
        const distance = Math.min(1, ((x - cx) ** 2 + (y - cy) ** 2) / (radius * radius));
        const index = y * cols + x;
        const impulse = power * (1 - distance) ** 2 * (1 - 2.65 * distance);
        current[index] = Math.max(-2, Math.min(2, current[index] + impulse));
        previous[index] += impulse * .68;
      }
    }
  }

  function tap(point: WaterPoint, now: number) {
    stir(point, 1.04, 3.8);
    // A short, alternating rebound makes several crests with the same origin.
    rebounds.push(
      { point, at: now + 48, power: -.65 },
      { point, at: now + 94, power: .51 },
      { point, at: now + 144, power: -.36 },
      { point, at: now + 193, power: .23 },
    );
    if (rebounds.length > 16) rebounds.splice(0, rebounds.length - 16);
  }

  function trail(from: WaterPoint, to: WaterPoint) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const count = Math.min(30, Math.max(1, Math.ceil(Math.hypot(dx * width, dy * height) / 7)));
    for (let index = 1; index <= count; index++) {
      const part = index / count;
      stir({ x: from.x + dx * part, y: from.y + dy * part }, .33, 2.8);
    }
  }

  function advance(now: number) {
    for (let index = rebounds.length - 1; index >= 0; index--) {
      const rebound = rebounds[index];
      if (rebound.at > now) continue;
      stir(rebound.point, rebound.power, 3.1);
      rebounds.splice(index, 1);
    }
    for (let y = 1; y < rows - 1; y++) {
      let index = y * cols + 1;
      for (let x = 1; x < cols - 1; x++, index++) {
        const height = current[index];
        const neighbours = current[index - 1] + current[index + 1] + current[index - cols] + current[index + cols];
        // The height difference to the four adjacent cells drives the next step.
        previous[index] = (2 * height - previous[index] + .39 * (neighbours - 4 * height)) * damping[index];
      }
    }
    [current, previous] = [previous, current];
  }

  function paint(now: number, fade: number) {
    if (!ready || gl.isContextLost()) return false;
    if (lastFrame && now - lastFrame < frameMs) return true;
    lastStep = Math.max(lastStep || now - stepMs, now - 3 * stepMs);
    while (lastStep <= now - stepMs) {
      lastStep += stepMs;
      advance(lastStep);
    }
    for (let i = 0; i < encoded.length; i++) {
      encoded[i] = neutralHeight + Math.round(heightEncoding * Math.min(2, Math.max(-2, current[i])));
    }
    gl.uniform1f(uniforms.fade, fade);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.LUMINANCE, gl.UNSIGNED_BYTE, encoded);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    lastFrame = now;
    return true;
  }

  return { resize, reset, tap, trail, paint, dispose };
}
