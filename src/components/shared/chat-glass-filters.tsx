import { CHAT_REFRACTION_FILTERS, chatStyleValue } from "@/lib/chat-style";
import { isSolid } from "@/lib/material";
import { useApp } from "@/lib/store";

// 红、绿两通道分别控制横向和纵向取样。中心保持原位，边缘朝玻璃内部偏移。
const edgeMap = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100" preserveAspectRatio="none">
  <defs>
    <linearGradient id="x">
      <stop stop-color="#ff0000"/>
      <stop offset=".08" stop-color="#ca0000"/>
      <stop offset=".23" stop-color="#800000"/>
      <stop offset=".77" stop-color="#800000"/>
      <stop offset=".92" stop-color="#360000"/>
      <stop offset="1" stop-color="#000000"/>
    </linearGradient>
    <linearGradient id="y" x2="0%" y2="100%">
      <stop stop-color="#00ff00"/>
      <stop offset=".12" stop-color="#00c000"/>
      <stop offset=".32" stop-color="#008000"/>
      <stop offset=".68" stop-color="#008000"/>
      <stop offset=".88" stop-color="#004000"/>
      <stop offset="1" stop-color="#000000"/>
    </linearGradient>
  </defs>
  <rect width="100" height="100" fill="url(#x)"/>
  <rect width="100" height="100" fill="url(#y)" style="mix-blend-mode:screen"/>
</svg>`;
const EDGE_MAP_URL = `data:image/svg+xml,${encodeURIComponent(edgeMap)}`;
const MAX_DISPLACEMENT = 0.1;

export function ChatGlassFilters() {
  const style = useApp((state) => state.settings.chatStyle);
  const solid = useApp((state) => isSolid(state.settings));
  if (solid) return null;

  return (
    <svg className="k-chat-glass-filters" width="0" height="0" aria-hidden="true">
      <defs>
        {(["bubble", "composer"] as const).map((surface) => (
          <filter
            key={surface}
            id={CHAT_REFRACTION_FILTERS[surface]}
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            primitiveUnits="objectBoundingBox"
            colorInterpolationFilters="sRGB"
          >
            <feImage
              href={EDGE_MAP_URL}
              x="0"
              y="0"
              width="1"
              height="1"
              preserveAspectRatio="none"
              result="edgeMap"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="edgeMap"
              scale={
                ((chatStyleValue(style?.[surface], "refraction") ?? 0) / 100) * MAX_DISPLACEMENT
              }
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        ))}
      </defs>
    </svg>
  );
}
