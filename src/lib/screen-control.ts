import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { AppAction, Attachment } from "./types";

type Result = { ok: boolean; message: string };
type PageResult = Result & { packageName?: string; text?: string; needsTarget?: boolean };
type PhoneApproval = PageResult & { denied?: boolean };
type CaptureResult = Result & { base64?: string };
type ConfirmedScreenshot = { conversationId: string; attachment: Attachment };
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
  readPage(): Promise<PageResult>;
  confirmPhoneAction(options: { requestId: string; title: string; readPage: boolean }): Promise<PhoneApproval>;
  cancelPhoneApproval(options: { requestId: string }): Promise<void>;
  operate(config: { app: string; operation: string; target?: string; text?: string }): Promise<Result>;
  lockPhone(): Promise<Result>;
  limit(config: { app: string; minutes: number }): Promise<Result>;
  returnHome(): Promise<Result>;
  armCapture(): Promise<CaptureResult>;
  requestCapture(options: { requestId: string }): Promise<Result>;
  addListener(event: "captureFinished", callback: (result: CaptureResult & { requestId: string }) => void): Promise<PluginListenerHandle>;
}>("YisleScreen");

export function hasScreenControl() {
  return Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("YisleScreen");
}

export function phonePageReceipt(page: PageResult): string {
  if (!page.ok) return `未执行：${page.message}`;
  return JSON.stringify({ ok: true, summary: "已读取当前页", app: page.packageName, pageText: page.text });
}

export async function confirmPhoneAction(requestId: string, title: string, readPage: boolean): Promise<PhoneApproval> {
  try {
    return await screenControl.confirmPhoneAction({ requestId, title, readPage });
  } catch {
    return { ok: false, message: "无法显示手机操作请求，请检查安卓无障碍授权" };
  }
}

type ScreenAction = Extract<AppAction, { kind:
  "device.readPage" | "device.operate" | "device.lockPhone" | "device.limitApp" | "device.returnYisle"
}>;

export async function runScreenAction(action: ScreenAction, appControlAllowed: boolean, requestId?: string): Promise<string> {
  if (!hasScreenControl()) return "未执行：需要支持无障碍的 Yisle 安卓版。";
  if ((action.kind === "device.limitApp" || action.kind === "device.returnYisle") && !appControlAllowed)
    return "未执行：请在「AI 权限 → 手机操作」开启应用管控。";
  let result: Result;
  switch (action.kind) {
    case "device.readPage": {
      const page = await screenControl.readPage();
      if (page.needsTarget && requestId)
        return phonePageReceipt(await confirmPhoneAction(requestId, "读取当前页面", true));
      return phonePageReceipt(page);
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

function screenshotAttachment(reply: CaptureResult): { attachment?: Attachment; message: string } {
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


export async function captureForChat() {
  return screenshotAttachment(await screenControl.armCapture());
}

const confirmedScreenshots: ConfirmedScreenshot[] = [];
const screenshotListeners = new Set<() => void>();

export function onConfirmedScreenshots(receive: (item: ConfirmedScreenshot) => void) {
  const drain = () => {
    for (const item of confirmedScreenshots.splice(0)) receive(item);
  };
  screenshotListeners.add(drain);
  drain();
  return () => { screenshotListeners.delete(drain); };
}

export async function requestScreenshotForChat(
  conversationId: string,
  canSend: () => boolean,
  onFailure: (message: string) => void,
): Promise<Result> {
  if (!hasScreenControl()) return { ok: false, message: "需要支持无障碍的 Yisle 安卓版" };
  const requestId = crypto.randomUUID();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let listener: PluginListenerHandle | undefined;
  let settled = false;
  function cleanup() {
    settled = true;
    if (timer !== undefined) clearTimeout(timer);
    if (listener) void listener.remove().catch(() => {});
    listener = undefined;
  }
  try {
    listener = await screenControl.addListener("captureFinished", (result) => {
      if (settled || result.requestId !== requestId) return;
      cleanup();
      if (!canSend()) return;
      const { attachment, message } = screenshotAttachment(result);
      if (!attachment) {
        if (message !== "截图已取消") onFailure(message);
        return;
      }
      confirmedScreenshots.push({ conversationId, attachment });
      for (const notify of screenshotListeners) notify();
    });
    timer = setTimeout(cleanup, 125_000);
    const result = await screenControl.requestCapture({ requestId });
    if (!result.ok) cleanup();
    return result;
  } catch {
    cleanup();
    return { ok: false, message: "无法发起截图，请检查安卓无障碍授权" };
  }
}
