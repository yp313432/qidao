import { Capacitor, registerPlugin } from "@capacitor/core";
import type { AppAction, Attachment } from "./types";

type Result = { ok: boolean; message: string };
type ScreenStatus = {
  connected: boolean;
  enabled: boolean;
  allowlist: string[];
  limits: { app: string; until: number }[];
};

export const screenControl = registerPlugin<{
  status(): Promise<ScreenStatus>;
  openSettings(): Promise<Result>;
  setControl(config: { enabled?: boolean; allowlist?: string[] }): Promise<Result>;
  release(config: { app: string }): Promise<Result>;
  readPage(): Promise<Result & { packageName?: string; text?: string }>;
  operate(config: { app: string; operation: string; target?: string; text?: string }): Promise<Result>;
  lockPhone(): Promise<Result>;
  limit(config: { app: string; minutes: number }): Promise<Result>;
  returnHome(): Promise<Result>;
  armCapture(): Promise<Result & { base64?: string }>;
}>("YisleScreen");

export function hasScreenControl() {
  return Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("YisleScreen");
}

type ScreenAction = Extract<AppAction, { kind:
  "device.readPage" | "device.operate" | "device.lockPhone" | "device.limitApp" | "device.returnYisle"
}>;

export async function runScreenAction(action: ScreenAction, appControlAllowed: boolean): Promise<string> {
  if (!hasScreenControl()) return "未执行：需要支持无障碍的 Yisle 安卓版。";
  if ((action.kind === "device.limitApp" || action.kind === "device.returnYisle") && !appControlAllowed)
    return "未执行：请在「AI 权限 → 手机操作」开启应用管控。";
  let result: Result;
  switch (action.kind) {
    case "device.readPage": {
      const page = await screenControl.readPage();
      if (!page.ok) return `未执行：${page.message}`;
      return JSON.stringify({ ok: true, summary: "已读取当前页", app: page.packageName, pageText: page.text });
    }
    case "device.operate":
      result = await screenControl.operate({ app: action.app, operation: action.operation, target: action.target, text: action.text });
      break;
    case "device.lockPhone":
      result = await screenControl.lockPhone();
      break;
    case "device.limitApp":
      result = await screenControl.limit({ app: action.app, minutes: action.minutes });
      break;
    case "device.returnYisle":
      result = await screenControl.returnHome();
      break;
  }
  return result.ok ? result.message : `未执行：${result.message}`;
}

export async function captureForChat(): Promise<{ attachment?: Attachment; message: string }> {
  const reply = await screenControl.armCapture();
  if (!reply.ok || !reply.base64) return { message: reply.message };
  return {
    message: reply.message,
    attachment: {
      id: crypto.randomUUID(),
      kind: "image",
      name: "屏幕截图.jpg",
      mime: "image/jpeg",
      size: Math.floor(reply.base64.length * 3 / 4),
      dataUrl: `data:image/jpeg;base64,${reply.base64}`,
    },
  };
}
