import { useState } from "react";
import { KButton, KOpt, KOpts, KSlider } from "@/components/ui-kit";
import { resolveAiName } from "@/lib/branding";
import {
  CHAT_STYLE_CONTROLS,
  CHAT_STYLE_DEFAULTS,
  chatStyleValue,
  supportsChatRefraction,
} from "@/lib/chat-style";
import { materialOf } from "@/lib/material";
import { useApp } from "@/lib/store";
import type { ChatSurface, ChatSurfaceStyle, Settings } from "@/lib/types";
import { CHAT_FONT_SIZES } from "@/lib/ux";

export function ChatStylePreview({
  settings,
  surface,
}: {
  settings: Settings;
  surface?: ChatSurface;
}) {
  const liquid = materialOf(settings) === "liquid";
  const fontSize = CHAT_FONT_SIZES.find((size) => size.id === settings.chatFontSize)?.px;
  const wallpaper = liquid
    ? settings.background.image || (surface ? "/garden/pond-b.jpg" : "")
    : "";

  return (
    <div className="k-chat-style-preview" style={{ fontSize }}>
      {wallpaper && <img className="k-chat-style-preview__image" src={wallpaper} alt="" />}
      {surface !== "composer" && (
        <>
          <div className="k-msg" data-role="me">
            <div className="k-bubble">今天聊点什么？</div>
          </div>
          <div className="k-msg" data-role="ai">
            <div className="k-bubble">从你刚才说的那件事开始吧。</div>
          </div>
        </>
      )}
      {surface !== "bubble" && (
        <div
          className={`k-chat-composer k-chat-style-preview__composer ${liquid ? "lq-composer" : "glass-float paper-env"}`}
        >
          和{resolveAiName(settings.aiName)}聊聊…
        </div>
      )}
    </div>
  );
}

export function ChatStyleSettings() {
  const settings = useApp((state) => state.settings);
  const [surface, setSurface] = useState<ChatSurface>("bubble");
  const style = settings.chatStyle?.[surface];
  const material = materialOf(settings);
  const liquid = material === "liquid";
  const refractionSupported = liquid && supportsChatRefraction();
  const controls = CHAT_STYLE_CONTROLS.filter(({ liquidOnly }) => liquid || !liquidOnly);
  const defaults = CHAT_STYLE_DEFAULTS[material][surface];

  function updateStyle(next: ChatSurfaceStyle | undefined) {
    const { patchSettings, settings } = useApp.getState();
    patchSettings({ chatStyle: { ...settings.chatStyle, [surface]: next } });
  }

  function resetStyle() {
    const next = { ...useApp.getState().settings.chatStyle?.[surface] };
    for (const { key } of controls) delete next[key];
    updateStyle(Object.keys(next).length ? next : undefined);
  }

  return (
    <>
      <KOpts cols={2}>
        <KOpt
          active={surface === "bubble"}
          aria-pressed={surface === "bubble"}
          onClick={() => setSurface("bubble")}
        >
          消息气泡
        </KOpt>
        <KOpt
          active={surface === "composer"}
          aria-pressed={surface === "composer"}
          onClick={() => setSurface("composer")}
        >
          对话框
        </KOpt>
      </KOpts>
      <ChatStylePreview settings={settings} surface={surface} />
      {controls.map(({ key, label, max, step, unit }) => (
        <KSlider
          key={key}
          label={key === "border" && !liquid ? "边框宽度" : label}
          value={chatStyleValue(style, key) ?? defaults[key]}
          min={0}
          max={max}
          step={step}
          unit={unit}
          disabled={key === "refraction" && !refractionSupported}
          onChange={(value) =>
            updateStyle({ ...useApp.getState().settings.chatStyle?.[surface], [key]: value })
          }
        />
      ))}
      {liquid && (
        <p className="k-hint">
          {refractionSupported
            ? "壁纸纹理越明显、底色越薄，越容易看出折射。"
            : "当前设备暂无法显示边缘折射。"}
        </p>
      )}
      <KButton
        disabled={!controls.some(({ key }) => style?.[key] !== undefined)}
        onClick={resetStyle}
      >
        恢复默认
      </KButton>
    </>
  );
}
