import { useEffect, useState } from "react";
import { KButton } from "@/components/ui-kit";
import { resolveAiName } from "@/lib/branding";
import { pushChatNotice } from "@/lib/inapp-notice";
import { capsuleOverlayAvailable, openCapsuleOverlaySettings, readCapsuleOverlayStatus } from "@/lib/message-capsule";
import { useApp } from "@/lib/store";
import { Row } from "./me-widgets";

export function MessageCapsuleSettings() {
  const available = capsuleOverlayAvailable();
  const enabled = useApp((s) => s.settings.capsuleOverlayEnabled === true);
  const [permission, setPermission] = useState<Awaited<ReturnType<typeof readCapsuleOverlayStatus>>>();
  const [settingsFailed, setSettingsFailed] = useState(false);

  useEffect(() => {
    if (!available) return;
    let disposed = false;
    const refresh = () => {
      if (document.hidden) return;
      void readCapsuleOverlayStatus().then((value) => { if (!disposed) setPermission(value); });
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      disposed = true;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [available]);

  const preview = () => {
    const { settings } = useApp.getState();
    pushChatNotice({
      name: resolveAiName(settings.aiName),
      avatar: settings.aiAvatar || "",
      body: "收到新消息时，胶囊会在这里亮一下。",
      conversationId: "",
      messageId: "",
    });
  };
  const openSettings = async () => {
    setSettingsFailed(!await openCapsuleOverlaySettings());
  };

  return (
    <>
      <KButton onClick={preview}>预览消息胶囊</KButton>
      {permission?.supported && (
        <Row
          label="跨 App 显示胶囊"
          hint="允许 Yisle 在其他应用上层短暂显示本机收到的消息。"
          checked={enabled}
          onChange={(value) => useApp.getState().patchSettings({ capsuleOverlayEnabled: value })}
        />
      )}
      {permission?.supported && enabled && !permission.granted && (
        <div className="k-hstack">
          <p className="k-hint">
            {settingsFailed ? "请在系统设置中允许 Yisle 显示在其他应用上层。" : "悬浮窗权限尚未开启"}
          </p>
          <KButton onClick={() => void openSettings()}>去系统设置</KButton>
        </div>
      )}
    </>
  );
}
