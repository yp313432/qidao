import { dailyConversation } from "@/lib/story";
import { Capacitor, CapacitorHttp, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { App } from "@capacitor/app";
import { create } from "zustand";
import { backgroundAutonomy, backgroundAutonomyAvailable } from "./background-autonomy-bridge";
import { resolveAiName } from "./branding";
import { chatRequestUpstream } from "./chatgpt-plan";
import { readFailedThisSession } from "./idb-storage";
import { IS_APP, isNativeApp } from "./platform";
import { proactiveEvent } from "./proactive";
import { partsFor, stripInvisible } from "./segment";
import { commitAppPersistence, useApp } from "./store";
import { pushToast } from "./toast";
import type { ScheduledTask } from "./types";
import { dayKey } from "./wake-schedule";

const STORAGE = "qidao:cloud-autonomy";
const GOOGLE_PUSH_TEST_MODE = "qidao:google-push-test-active";
const GOOGLE_PUSH_TEST_WORKER = "https://yisle-push-test.3504692367.workers.dev";
export const isIsolatedGooglePushTest = () => IS_APP && localStorage.getItem(GOOGLE_PUSH_TEST_MODE) === "1";
const ID = /^[A-Za-z0-9_-]{1,120}$/;
const honorPush = registerPlugin<{ getToken(): Promise<{ token: string }> }>("YisleHonorPush");
type GooglePushState = { enabled: boolean; notificationAllowed: boolean; fid?: string };
const googlePush = registerPlugin<{
  status(): Promise<GooglePushState>;
  setEnabled(options: { enabled: boolean }): Promise<GooglePushState>;
  addListener(event: "registrationChanged", callback: () => void): Promise<PluginListenerHandle>;
}>("YisleFcm");
export const googlePushAvailable = () => isNativeApp() && Capacitor.isPluginAvailable("YisleFcm");
type Connection = { endpoint: string; key: string; enabled: boolean };
type CloudMessage = { id: string; text: string; conversationId: string; createdAt: number; taskId?: string };
type TimedStatus = { id: string; next: number | null; last: { at: number; result: "saved" | "failed" } | null };
type CloudStatus = { enabled: boolean; configured: boolean; pushReady: boolean; timedTasks?: boolean; fcmReady?: boolean };
type CloudState = { connection: Connection | null; status: CloudStatus | null; pushToken: string; error: string; googlePushEnabled: boolean; googlePushRegistered: boolean;
  timed: Record<string, TimedStatus & { signature: string }> };

function readConnection(): Connection | null {
  if (!IS_APP) return null;
  try { return JSON.parse(localStorage.getItem(STORAGE) ?? "null") as Connection | null; }
  catch { return null; }
}

export const useCloudAutonomy = create<CloudState>(() => ({
  connection: readConnection(), status: null, pushToken: "", error: "", timed: {}, googlePushEnabled: false, googlePushRegistered: false,
}));

let syncQueue = Promise.resolve<unknown>(undefined);
let lastSnapshot = "";
let lastTimedSnapshot = "";

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const next = syncQueue.then(operation);
  syncQueue = next.catch(() => {});
  return next;
}

function saveConnection(connection: Connection | null) {
  if (connection) localStorage.setItem(STORAGE, JSON.stringify(connection));
  else localStorage.removeItem(STORAGE);
  lastSnapshot = "";
  lastTimedSnapshot = "";
  useCloudAutonomy.setState({ connection, error: "", timed: {} });
}

async function request<T>(connection: Connection, path: string, method: "GET" | "POST" | "PUT" = "GET", data?: unknown): Promise<T> {
  const response = await CapacitorHttp.request({
    url: connection.endpoint + path, method, disableRedirects: true, responseType: "json",
    connectTimeout: 10_000, readTimeout: path === "/v1/test" ? 80_000 : 15_000,
    headers: { Authorization: `Bearer ${connection.key}`, "Content-Type": "application/json" }, data,
  });
  if (response.status === 401) throw new Error("连接口令不对，请检查 Worker 的 SYNC_KEY。");
  if (response.status === 404) throw new Error("这个地址没有 Yisle 云端自主活动接口。");
  if (response.status === 400) {
    const code = (response.data as { error?: string } | null)?.error;
    if (code === "invalid_upstream") throw new Error("云端需要公开的 HTTPS 上游地址，请检查当前中转站。");
  }
  if (response.status < 200 || response.status >= 300) throw new Error("云端请求失败，请检查 Worker 配置后再试。");
  return response.data as T;
}

function snapshot(enabled: boolean) {
  const state = useApp.getState();
  const { settings } = state;
  const active = dailyConversation(state);
  const upstream = chatRequestUpstream(settings);
  if (!enabled || !state.hydrated || !active || active.incognito || upstream.upstreamProtocol === "anthropic" || !upstream.customBaseUrl ||
      !upstream.customApiKey || !upstream.upstreamModel) return { enabled, context: null };

  const summary = active.summary?.text?.trim();
  const keep = Math.min(16, Math.max(2, settings.keepRecent ?? 16));
  const messages = active.messages.slice(Math.max(active.summary?.upToIndex ?? 0, active.messages.length - keep))
    .flatMap((m) => {
      if (m.role !== "user" && m.role !== "assistant") return [];
      const content = stripInvisible(m.content).trim().slice(0, 1400);
      return content ? [{ id: m.id, role: m.role, content }] : [];
    });
  const aiName = resolveAiName(settings.aiName);
  const identity = [
    `你是${aiName}，正在和${settings.displayName || "用户"}延续同一段对话。`,
  ];
  const voice = "只输出一条可以直接发到聊天里的简短消息。不要声称执行了动作，不输出工具指令，不提定时、后台或系统。";
  const system = [...identity, summary && `更早的对话摘要：${summary.slice(0, 2600)}`, voice].filter(Boolean).join("\n\n");
  return { enabled, context: {
    baseUrl: upstream.customBaseUrl, key: upstream.customApiKey, model: upstream.upstreamModel,
    conversationId: active.id, system, taskSystem: [...identity, voice].filter(Boolean).join("\n").slice(0, 3400),
    messages, notify: settings.notifications === true,
    device: useCloudAutonomy.getState().pushToken,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    userPrompt: proactiveEvent({ timeText: "{{time}}", who: settings.displayName, allowSilent: false,
      actionLimit: 0, intent: "结合刚才的对话，自然地主动留一句话。" }),
  } };
}

function timedTaskSpec(task: ScheduledTask) {
  const time = task.time?.match(/^(\d{1,2}):([0-5]\d)$/);
  const when = task.at ? { at: task.at } : time && Number(time[1]) <= 23
    ? { time: `${time[1].padStart(2, "0")}:${time[2]}` } : null;
  if (!task.enabled || !task.cloudConversationId || !when || !task.prompt.trim() || task.prompt.trim().length > 1200) return null;
  return { id: task.id, conversationId: task.cloudConversationId, prompt: task.prompt.trim(), ...when };
}

export function timedTaskSignature(task: ScheduledTask) {
  return JSON.stringify(timedTaskSpec(task));
}

async function syncTimedTasks(connection: Connection, refresh: boolean) {
  if (!useCloudAutonomy.getState().status?.timedTasks) return;
  const state = useApp.getState();
  const conversations = new Set(state.conversations.filter((item) => !item.incognito && !item.storyId).map((item) => item.id));
  const tasks = state.tasks.flatMap((task) => {
    const spec = timedTaskSpec(task);
    return spec && conversations.has(spec.conversationId) ? [spec] : [];
  });
  const payload = { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, tasks };
  const serialized = JSON.stringify(payload);
  if (!refresh && serialized === lastTimedSnapshot) return;
  if (serialized !== lastTimedSnapshot && !await commitAppPersistence()) {
    throw new Error("定时任务还没保存到手机，下次打开会再试。");
  }
  const { tasks: confirmed } = await request<{ tasks: TimedStatus[] }>(connection, "/v1/tasks", "PUT", payload);
  const byId = new Map(tasks.map((task) => [task.id, JSON.stringify(task)]));
  const timed = Object.fromEntries(confirmed.flatMap((item) => {
    const signature = byId.get(item.id);
    return signature ? [[item.id, { ...item, signature }] as const] : [];
  }));
  lastTimedSnapshot = serialized;
  useCloudAutonomy.setState({ timed, error: "" });
}

async function updateProfile(connection: Connection, enabled: boolean, refresh = false) {
  if (enabled && readFailedThisSession) throw new Error("本机对话读取失败，稍后重开 Yisle 再同步。");
  const body = snapshot(enabled);
  const serialized = JSON.stringify(body);
  if (!refresh && serialized === lastSnapshot) return;
  const status = await request<CloudStatus>(connection, "/v1/profile", "PUT", body);
  lastSnapshot = serialized;
  useCloudAutonomy.setState({ status, error: "" });
}

async function stopPhoneSchedule() {
  if (backgroundAutonomyAvailable()) await backgroundAutonomy.setEnabled({ enabled: false });
}

async function refreshPushToken() {
  if (!useApp.getState().settings.notifications) return;
  try {
    const { token } = await honorPush.getToken();
    if (token) useCloudAutonomy.setState({ pushToken: token });
  } catch { /* A build without Honor configuration can still sync cloud messages. */ }
}

async function syncGooglePush(connection: Connection) {
  if (!googlePushAvailable() || isIsolatedGooglePushTest()) return "unavailable";
  const native = await googlePush.status();
  useCloudAutonomy.setState({ googlePushEnabled: native.enabled });
  if (!native.enabled || !native.fid) {
    useCloudAutonomy.setState({ googlePushRegistered: false });
    return "not_registered";
  }
  if (!(await request<CloudStatus>(connection, "/v1/status")).fcmReady) {
    useCloudAutonomy.setState({ googlePushRegistered: false });
    return "not_configured";
  }
  await request(connection, "/v1/push/device", "PUT", { fcmFid: native.fid });
  useCloudAutonomy.setState({ googlePushRegistered: true });
  return "registered";
}

async function disableGooglePush(connection: Connection | null) {
  if (!googlePushAvailable() || isIsolatedGooglePushTest()) return;
  const native = await googlePush.status();
  await googlePush.setEnabled({ enabled: false });
  useCloudAutonomy.setState({ googlePushEnabled: false, googlePushRegistered: false });
  if (connection && native.fid) {
    // Do not delete a different device's registration.
    await request(connection, "/v1/push/device", "PUT", { fcmFid: null, expectedFid: native.fid });
  }
}

export function setGooglePushEnabled(enabled: boolean) {
  return enqueue(async () => {
    if (!googlePushAvailable()) throw new Error("此版本没有 Google 推送配置。");
    if (isIsolatedGooglePushTest()) throw new Error("请先结束独立推送测试。");
    const { connection } = useCloudAutonomy.getState();
    if (!enabled) return disableGooglePush(connection);
    if (!connection || !(await request<CloudStatus>(connection, "/v1/status")).fcmReady) {
      throw new Error("先连接配置了 Google 推送的 Worker。");
    }
    if (!(await googlePush.status()).notificationAllowed) throw new Error("先在 Android 设置里允许 Yisle 发送通知。");
    await googlePush.setEnabled({ enabled: true });
    await syncGooglePush(connection);
  });
}

export function testGooglePush(): Promise<{ result: string }> {
  return enqueue(async () => {
    const { connection } = useCloudAutonomy.getState();
    if (!connection || !googlePushAvailable()) return { result: "not_registered" };
    if (!(await googlePush.status()).notificationAllowed) return { result: "notifications_disabled" };
    const result = await syncGooglePush(connection);
    if (result !== "registered") return { result };
    return request(connection, "/v1/push/test", "POST");
  });
}

// The test credential is kept in the form only. The flag keeps production
// registration isolated across navigation, app restarts and native callbacks.
function isolatedPushConnection(key: string): Connection | null {
  const password = key.trim();
  return /^\S{32,256}$/.test(password) ? { endpoint: GOOGLE_PUSH_TEST_WORKER, key: password, enabled: false } : null;
}

export function sendIsolatedGooglePushTest(key: string): Promise<{ result: string }> {
  return enqueue(async () => {
    if (!googlePushAvailable()) throw new Error("此版本没有 Google 推送配置。");
    const connection = isolatedPushConnection(key);
    if (!connection) throw new Error("请输入测试 Worker 的连接口令。");
    let native = await googlePush.status();
    if (native.enabled && !isIsolatedGooglePushTest()) throw new Error("正式 Google 云端通知已开启，不切换它。");
    if (!native.notificationAllowed) return { result: "notifications_disabled" };
    if (!(await request<CloudStatus>(connection, "/v1/status")).fcmReady) return { result: "not_configured" };
    if (!native.enabled) {
      const alreadyTesting = isIsolatedGooglePushTest();
      localStorage.setItem(GOOGLE_PUSH_TEST_MODE, "1");
      try { native = await googlePush.setEnabled({ enabled: true }); }
      catch (error) {
        if (!alreadyTesting) localStorage.removeItem(GOOGLE_PUSH_TEST_MODE);
        throw error;
      }
    }
    if (!native.fid) {
      for (let i = 0; i < 5 && !native.fid; i++) {
        await new Promise<void>((resolve) => setTimeout(resolve, 600));
        native = await googlePush.status();
      }
    }
    if (!native.fid) return { result: "not_registered" };
    await request(connection, "/v1/push/device", "PUT", { fcmFid: native.fid });
    return request(connection, "/v1/push/test", "POST");
  });
}

export function stopIsolatedGooglePushTest(key: string): Promise<{ removed: boolean }> {
  return enqueue(async () => {
    if (!isIsolatedGooglePushTest()) return { removed: false };
    const connection = isolatedPushConnection(key);
    const native = await googlePush.status();
    await googlePush.setEnabled({ enabled: false });
    localStorage.removeItem(GOOGLE_PUSH_TEST_MODE);
    if (!connection || !native.fid) return { removed: false };
    try {
      await request(connection, "/v1/push/device", "PUT", { fcmFid: null, expectedFid: native.fid });
      return { removed: true };
    } catch { return { removed: false }; }
  });
}

export function connectCloudAutonomy(endpoint: string, key: string) {
  return enqueue(async () => {
    let url: URL;
    try { url = new URL(endpoint.trim()); } catch { throw new Error("填一个有效的 HTTPS Worker 地址。"); }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
      throw new Error("填 Worker 的 HTTPS 根地址，地址后面不用加路径。");
    }
    const password = key.trim();
    if (password.length < 32 || password.length > 256 || !/^\S+$/.test(password)) throw new Error("连接口令至少 32 个字符，不能有空格。");
    const connection = { endpoint: url.origin, key: password, enabled: false };
    const status = await request<CloudStatus>(connection, "/v1/status");
    if (typeof status.enabled !== "boolean" || typeof status.pushReady !== "boolean") throw new Error("这个地址没有 Yisle 云端自主活动接口。");
    const previous = useCloudAutonomy.getState().connection;
    if (previous && previous.endpoint !== url.origin) await disableGooglePush(previous);
    if (status.enabled) await stopPhoneSchedule();
    saveConnection({ ...connection, enabled: status.enabled });
    useCloudAutonomy.setState({ status });
    await refreshPushToken();
    if (status.enabled) await updateProfile(connection, true);
  });
}

export function setCloudAutonomyEnabled(enabled: boolean, disconnect = false) {
  return enqueue(async () => {
    const { connection } = useCloudAutonomy.getState();
    if (!connection) return;
    if (enabled) {
      if (!snapshot(true).context) throw new Error("请先打开一个普通对话，并选好支持 HTTPS 的自定义 API 上游。");
      await refreshPushToken();
      await stopPhoneSchedule();
      // If a response is lost after the Worker saves it, the phone must stay off until reconnection.
      saveConnection({ ...connection, enabled: true });
    }
    await updateProfile(connection, enabled, true);
    if (disconnect) {
      await disableGooglePush(connection).catch(() => {});
      saveConnection(null);
      useCloudAutonomy.setState({ status: null, pushToken: "" });
    } else if (!enabled) saveConnection({ ...connection, enabled: false });
  });
}

export type CloudTestResult = { result: string; detail?: { code: string; status?: number } };

export function testCloudAutonomy(): Promise<CloudTestResult> {
  return enqueue(async () => {
    const { connection } = useCloudAutonomy.getState();
    if (!connection?.enabled) return { result: "paused" };
    await refreshPushToken();
    await updateProfile(connection, true);
    return request<CloudTestResult>(connection, "/v1/test", "POST");
  });
}

function validMessage(item: CloudMessage) {
  return typeof item?.id === "string" && ID.test(item.id) && typeof item.conversationId === "string" &&
    ID.test(item.conversationId) && typeof item.text === "string" && item.text.length <= 2400 && Number.isFinite(item.createdAt);
}

async function importInbox(connection: Connection, openId?: string) {
  if (!useApp.getState().hydrated || readFailedThisSession) return false;
  const { messages } = await request<{ messages: CloudMessage[] }>(connection, "/v1/messages");
  if (!Array.isArray(messages)) return false;
  const incoming = messages.filter(validMessage);
  const byConversation = new Map<string, CloudMessage[]>();
  for (const item of incoming) {
    const group = byConversation.get(item.conversationId) ?? [];
    group.push(item);
    byConversation.set(item.conversationId, group);
  }
  if (incoming.length) {
    useApp.setState((state) => ({ conversations: state.conversations.map((c) => {
      if (c.storyId || c.incognito) return c;
      const group = byConversation.get(c.id);
      if (!group || c.incognito) return c;
      const ids = new Set(c.messages.map((m) => m.id));
      const added = group.flatMap((m) => {
        const id = `cloud_${m.id}`;
        if (ids.has(id)) return [];
        ids.add(id);
        const content = stripInvisible(m.text);
        return [{ id, role: "assistant" as const, content, thinking: "",
          thinkingDurationMs: 0, createdAt: m.createdAt, scheduled: true, origin: m.taskId ? "cron" as const : "wake" as const,
          parts: partsFor(content, { enabled: state.settings.segmentReply !== false,
            maxParts: state.settings.segmentMaxParts, maxSentences: state.settings.segmentMaxSentences }) }];
      });
      if (!added.length) return c;
      return { ...c, updatedAt: Math.max(c.updatedAt, ...added.map((m) => m.createdAt)),
        messages: [...c.messages, ...added].sort((a, b) => a.createdAt - b.createdAt) };
    }) }));
    const imported = new Set(useApp.getState().conversations.filter((c) => !c.storyId && !c.incognito)
      .flatMap((c) => c.messages.map((m) => m.id)));
    const received = incoming.filter((m) => imported.has(`cloud_${m.id}`));
    const runs = new Map<string, number>();
    for (const item of received) {
      if (typeof item.taskId === "string" && ID.test(item.taskId)) {
        runs.set(item.taskId, Math.max(runs.get(item.taskId) ?? 0, item.createdAt));
      }
    }
    if (runs.size) useApp.setState((state) => ({ tasks: state.tasks.map((task) => {
      const at = runs.get(task.id);
      return at && at > (task.lastRunAt ?? 0) ? { ...task, lastRunAt: at, lastRunDay: dayKey(new Date(at)) } : task;
    }) }));
    if (!await commitAppPersistence()) throw new Error("主动消息还没写入本机，下次打开会再试。");
    // Keep unclaimed messages on the Worker so another device can still recover that conversation.
    const ids = received.map((m) => m.id);
    if (ids.length) {
      // A lost acknowledgement can be retried on resume; the local message ID prevents duplicate imports.
      await request(connection, "/v1/messages/ack", "POST", { ids }).catch(() => {});
    }
  }
  if (!openId) return false;
  const conversation = useApp.getState().conversations.find((c) => c.messages.some((m) => m.id === `cloud_${openId}`));
  if (!conversation) return false;
  useApp.getState().setActive(conversation.id);
  return true;
}

export function registerCloudAutonomy(openChat: () => void) {
  if (!IS_APP || !isNativeApp()) return () => {};
  let disposed = false;
  let pendingMessage: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fail = (e: unknown) => useCloudAutonomy.setState({ error: e instanceof Error ? e.message : "云端同步失败。" });
  const sync = (pull: boolean, refreshDevice = false) => {
    void enqueue(async () => {
      const { connection } = useCloudAutonomy.getState();
      if (!connection || disposed || !useApp.getState().hydrated) return;
      if (refreshDevice && connection.enabled) await refreshPushToken();
      if (refreshDevice) await syncGooglePush(connection).catch(() => {
        useCloudAutonomy.setState({ googlePushRegistered: false });
      });
      const messageId = pendingMessage;
      if (pull) {
        const opened = await importInbox(connection, messageId);
        if (messageId && pendingMessage === messageId) {
          pendingMessage = undefined;
          if (!disposed) {
            if (opened) openChat();
            else pushToast("这条主动消息所在的会话不在本机。");
          }
        }
      }
      if (connection.enabled) {
        await updateProfile(connection, true);
        await syncTimedTasks(connection, pull);
      }
    }).catch(fail);
  };
  const onLink = (href?: string) => {
    if (disposed || !href) return;
    try {
      const url = new URL(href);
      const id = url.pathname.slice(1);
      if (url.protocol !== "qidao:" || url.hostname !== "cloud-message" || !ID.test(id)) return;
      pendingMessage = id;
      sync(true);
    } catch { /* Ignore unrelated or malformed deep links. */ }
  };
  const stateListener = App.addListener("appStateChange", ({ isActive }) => sync(isActive, isActive));
  const urlListener = App.addListener("appUrlOpen", ({ url }) => onLink(url));
  const googleListener = googlePushAvailable()
    ? googlePush.addListener("registrationChanged", () => {
      void enqueue(async () => {
        const { connection } = useCloudAutonomy.getState();
        if (!disposed && connection) await syncGooglePush(connection);
      }).catch(() => { if (!disposed) useCloudAutonomy.setState({ googlePushRegistered: false }); });
    }) : undefined;
  void App.getLaunchUrl().then((launch) => onLink(launch?.url)).catch(() => {});
  sync(true, true);
  // Import after hydration or a new connection; publish changed inputs promptly, with a debounce for streaming.
  const unsubscribe = useApp.subscribe((current, previous) => {
    if (!previous.hydrated && current.hydrated) sync(true, true);
    if (!useCloudAutonomy.getState().connection?.enabled || (current.settings === previous.settings &&
        current.activeId === previous.activeId && current.conversations === previous.conversations &&
        current.tasks === previous.tasks)) return;
    clearTimeout(timer);
    if (current.settings.customBaseUrl !== previous.settings.customBaseUrl ||
        current.settings.customApiKey !== previous.settings.customApiKey ||
        current.settings.upstreamModel !== previous.settings.upstreamModel ||
        current.settings.upstreamProtocol !== previous.settings.upstreamProtocol ||
        current.settings.chatGptPlanEnabled !== previous.settings.chatGptPlanEnabled ||
        current.settings.notifications !== previous.settings.notifications) {
      sync(false, current.settings.notifications && !previous.settings.notifications);
    } else timer = setTimeout(() => sync(false), 350);
  });
  const unsubscribeConnection = useCloudAutonomy.subscribe((current, previous) => {
    if (current.connection?.endpoint !== previous.connection?.endpoint ||
        (current.connection?.enabled && !previous.connection?.enabled)) sync(true);
  });
  return () => {
    disposed = true;
    clearTimeout(timer);
    unsubscribe();
    unsubscribeConnection();
    for (const subscription of [stateListener, urlListener, googleListener]) void subscription?.then((handle) => handle.remove()).catch(() => {});
  };
}
