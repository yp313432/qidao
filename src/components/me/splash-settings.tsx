import { useEffect, useState } from "react";
import { KButton, KSwitch } from "@/components/ui-kit";
import { requestSplashPreview, splashMotionEnabled } from "@/lib/splash-policy";
import { useApp } from "@/lib/store";

export function AnimationSettings() {
  const motion = useApp((state) => state.settings.motion);
  const splashMotion = useApp((state) => state.settings.splashMotion ?? "auto");
  const patch = useApp((state) => state.patchSettings);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const splashEnabled = splashMotionEnabled(splashMotion, reduced);
  return (
    <>
      <div className="k-row">
        <span className="k-row__body">
          <span className="k-row__title">开屏动画</span>
          <span className="k-row__meta">冷启动或离开后台满一小时后返回时播放</span>
        </span>
        <KSwitch
          label="开屏动画"
          checked={splashEnabled}
          onChange={(next) => patch({ splashMotion: next ? "on" : "off" })}
        />
      </div>
      <div className="k-row">
        <span className="k-row__body">
          <span className="k-row__title">局内动效</span>
        </span>
        <KSwitch
          label="局内动效"
          checked={splashMotionEnabled(motion, reduced)}
          onChange={(next) => patch({ motion: next ? "on" : "off" })}
        />
      </div>
      <KButton disabled={!splashEnabled} onClick={() => requestSplashPreview(splashMotion)}>
        重播开屏动画
      </KButton>
    </>
  );
}
