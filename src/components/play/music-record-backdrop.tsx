import { useEffect, useId, useState } from "react";

const source = "/decor/music-pink-disc.webp";
const center = { x: 25, y: 901 };
const radius = { x: 687, y: 731 };
const size = 512;
let texture: Promise<string | undefined> | undefined;

function readTexture() {
  if (texture) return texture;
  texture = (async () => {
    const artwork = new Image();
    artwork.src = source;
    await artwork.decode();
    const original = document.createElement("canvas");
    original.width = artwork.naturalWidth;
    original.height = artwork.naturalHeight;
    const sourceContext = original.getContext("2d");
    if (!sourceContext) return;
    sourceContext.drawImage(artwork, 0, 0);
    const pixels = sourceContext.getImageData(0, 0, original.width, original.height).data;
    const disc = document.createElement("canvas");
    disc.width = disc.height = size;
    const ctx = disc.getContext("2d");
    if (!ctx) return;
    const image = ctx.createImageData(size, size);
    const data = image.data;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (x + .5) * 2 / size - 1;
        const v = (y + .5) * 2 / size - 1;
        const r = Math.hypot(u, v);
        if (r > 1.003 || r < .29) continue;
        const angle = Math.atan2(v, u);
        // Sample two clean arcs of the uploaded record, smoothly wrap them
        // through 360° and vary the grain across the radius.
        const a = .188 + .103 * Math.sin(angle + r * 1.65) + .034 * Math.sin(angle * 3 - r * 4.7);
        const b = .245 + .095 * Math.cos(angle * 2 - r * 2.25);
        const rp = Math.min(.953, r * .95);
        const sx = Math.round(center.x + radius.x * rp * Math.cos(a));
        const sy = Math.round(center.y + radius.y * rp * Math.sin(a));
        const tx = Math.round(center.x + radius.x * rp * Math.cos(b));
        const ty = Math.round(center.y + radius.y * rp * Math.sin(b));
        const start = (sy * original.width + sx) * 4;
        const other = (ty * original.width + tx) * 4;
        const mix = .35 + .24 * Math.cos(angle - r * 6.2);
        const offset = (y * size + x) * 4;
        const groove = 1.8 * Math.sin(r * 820 + Math.sin(angle * 4))
            + .9 * Math.sin(r * 1490);
        const sheen = 7 * Math.cos(angle - .55) + 4 * Math.sin(angle * 2 + r * 1.9);
        const edge = 3.2 * Math.sin(r * 101 + angle * 2);
        for (let channel = 0; channel < 3; channel++) {
          data[offset + channel] =
            pixels[start + channel] * (1 - mix) + pixels[other + channel] * mix
            + groove + sheen + edge;
        }
        data[offset + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    return disc.toDataURL("image/webp", .9);
  })().catch(() => {
    texture = undefined;
    return undefined;
  });
  return texture;
}

export function MusicRecordBackdrop({ playing, replay }: { playing: boolean; replay: number }) {
  const id = useId();
  const edgeId = `${id}-edge`;
  const maskId = `${id}-mask`;
  const [url, setUrl] = useState<string>();
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    if (!playing && !replay) return;
    let mounted = true;
    void readTexture().then((image) => {
      if (mounted) setUrl(image);
    });
    return () => { mounted = false; };
  }, [playing, replay]);

  useEffect(() => {
    if (!url || !replay) return;
    setPreviewing(true);
    const timer = window.setTimeout(() => setPreviewing(false), 4200);
    return () => window.clearTimeout(timer);
  }, [url, replay]);

  return (
    <div
      className="music-disc-poster"
      aria-hidden="true"
      data-spinning={playing || previewing ? "" : undefined}
      data-motion-replay={previewing ? "" : undefined}
    >
      {url && (
        <svg viewBox="0 0 864 1536" preserveAspectRatio="none" className="music-disc-layer">
          <defs>
            <filter id={edgeId} filterUnits="userSpaceOnUse" x="-30" y="-30" width="924" height="1596" colorInterpolationFilters="sRGB">
              <feGaussianBlur stdDeviation="7" />
            </filter>
            <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="864" height="1536">
              <g filter={`url(#${edgeId})`}>
                <path fill="white" d="M-28 188 C198 150 407 267 567 459 C691 606 729 821 686 1032 C639 1263 480 1457 230 1538 L-28 1570 Z"/>
                <ellipse cx="22" cy="899" rx="241" ry="251" fill="black"/>
                <path fill="black" d="M15 260 L47 244 L42 212 L81 220 L131 235 L136 278 L91 295 L72 350 L35 309 L13 300 Z
                 M76 352 Q129 305 239 330 Q276 281 308 258 Q373 241 396 298 L393 352 L372 408 L412 441 L356 479 L410 536 L434 602 L385 605 L352 671 L316 651 L268 596 L222 537 L171 542 Q101 514 98 484 Q57 421 76 352 Z
                 M210 790 L228 749 L238 704 L279 725 L325 724 L341 755 L322 805 L277 845 L243 820 Z
                 M644 865 L662 790 L711 770 L779 817 L813 868 L770 944 L711 948 Z
                 M280 1183 L308 1121 L317 1061 L371 1065 L426 1092 L448 1139 L455 1212 L411 1260 L351 1260 L327 1227 Z
                 M18 1443 L30 1395 L82 1378 L127 1389 L164 1425 L145 1483 L92 1522 L48 1501 Z
                 M223 1450 Q267 1377 334 1398 L393 1378 L504 1365 L550 1407 L586 1489 L546 1532 L432 1539 L321 1537 L249 1524 Z"/>
              </g>
            </mask>
          </defs>
          <g mask={`url(#${maskId})`}>
            <g transform={`translate(${center.x} ${center.y}) scale(${radius.x} ${radius.y})`}>
              <image href={url} className="music-disc-rotor" x="-1" y="-1" width="2" height="2" />
            </g>
          </g>
        </svg>
      )}
    </div>
  );
}
