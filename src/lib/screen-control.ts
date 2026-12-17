import { issued, traceRequest, type TraceRow } from "./permission-trace";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { phoneActionPackages } from "./screen-result";
import type { AppAction, Attachment } from "./types";

type Result = { ok: boolean; message: string };
type PageResult = Result & { packageName?: string; text?: string; needsTarget?: boolean };
type ActionApproval = PageResult & { denied?: boolean; remember?: boolean; unavailable?: boolean; performed?: boolean };
type ApprovalOptions = { requestId: string; title: string; details: string; readPage: boolean; allowRemember: boolean; targetPackage?: string; operation?: Omit<Extract<AppAction, { kind: "device.operate" }>, "kind"> };
type CaptureResult = Result & { base64?: string };
type ConfirmedScreenshot = { conversationId: string; attachment: Attachment };
type ScreenStatus = {
  connected: boolean;
  enabled: boolean;
  allowlist: string[];
  limits: { app: string; until?: number }[];
};

export const screenControl = registerPlugin<{
  approvalTrace(): Promise<{ rows: TraceRow[] }>;
  status(): Promise<ScreenStatus>;
  openSettings(): Promise<Result>;
  setControl(config: { enabled?: boolean; allowlist?: string[]; assistantName?: string }): Promise<Result>;
  release(config: { app: string }): Promise<Result>;
  readPage(options?: { targetPackage: string }): Promise<PageResult>;
  waitForApp(options: { targetPackage: string }): Promise<Result>;
  requestActionApproval(options: ApprovalOptions): Promise<ActionApproval>;
  cancelActionApproval(options: { requestId: string }): Promise<void>;
  operate(config: { app: string; operation: string; target?: string; text?: string }): Promise<Result>;
  lockPhone(): Promise<Result>;
  limit(config: { app: string; minutes?: number; untilEpochMs?: number }): Promise<Result>;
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

export async function permissionTrace() {
  const { rows } = await screenControl.approvalTrace();
  return [...issued, ...rows].sort((a, b) => b.at - a.at).slice(0, 100);
}

export async function requestActionApproval(options: ApprovalOptions): Promise<ActionApproval> {
  try {
    traceRequest(options.requestId, "交给安卓");
    return await screenControl.requestActionApproval(options);
  } catch {
    return { ok: false, unavailable: true, message: "无法显示操作请求，请检查安卓无障碍授权" };
  }
}

function parseLimitTime(value: string): number | undefined {
  if (typeof value !== "string") return undefined;
  const input = value.trim();
  const clock = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(input);
  const now = new Date();
  if (clock) {
    const target = new Date(now);
    target.setHours(Number(clock[1]), Number(clock[2]), 0, 0);
    if (target <= now) target.setDate(target.getDate() + 1);
    return target.getTime();
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?$/.test(input)) return undefined;
  const target = Date.parse(input);
  return target > now.getTime() ? target : undefined;
}

type ScreenAction = Extract<AppAction, { kind:
  "device.readPage" | "device.operate" | "device.lockPhone" | "device.limitApp" | "device.unlockApp" | "device.returnYisle"
}>;

export async function runScreenAction(action: ScreenAction, appControlAllowed: boolean): Promise<string> {
  if (!hasScreenControl()) return "未执行：需要支持无障碍的 Yisle 安卓版。";
  if ((action.kind === "device.limitApp" || action.kind === "device.unlockApp" || action.kind === "device.returnYisle") && !appControlAllowed)
    return "未执行：请在「AI 权限 → 手机操作」开启应用管控。";
  let result: Result;
  switch (action.kind) {
    case "device.readPage": {
      const targetPackage = phoneActionPackages.get(action);
      if (action.app && !targetPackage) return "未执行：未确认要读取的目标应用。";
      return phonePageReceipt(await screenControl.readPage(targetPackage ? { targetPackage } : undefined));
    }
    case "device.operate":
      result = await screenControl.operate({ app: action.app, operation: action.operation, target: action.target, text: action.text });
      break;
    case "device.lockPhone":
      result = await screenControl.lockPhone();
      break;
    case "device.limitApp": {
      const untilEpochMs = action.until === undefined ? undefined : parseLimitTime(action.until);
      if (action.until !== undefined && (untilEpochMs === undefined || action.minutes !== undefined)) {
        return "未执行：请只提供有效的限制时长或解除时间（HH:mm、ISO 日期时间）。";
      }
      result = await screenControl.limit({ app: action.app, minutes: action.minutes, untilEpochMs });
      break;
    }
    case "device.unlockApp":
      result = await screenControl.release({ app: action.app });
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
    traceRequest(requestId, "发出 · 截图确认");
    const result = await screenControl.requestCapture({ requestId });
    if (!result.ok) cleanup();
    return result;
  } catch {
    cleanup();
    return { ok: false, message: "无法发起截图，请检查安卓无障碍授权" };
  }
}
