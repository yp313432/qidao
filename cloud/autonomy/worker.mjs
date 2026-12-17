import { fcmCredentials, sendFcm } from "./fcm.mjs";
import { completionTokenLimit } from "../../src/lib/upstream-compat.ts";

const PERIOD = 2 * 60 * 60_000;
const LEASE = 90_000;
const RETAIN = 7 * 24 * 60 * 60_000;
const LIMIT = 48_000;
const ID = /^[A-Za-z0-9_-]{1,120}$/;
const TASK_PREFIX = "timed:";
const FCM_DEVICE = "push:fcm";
const ROUTES = new Map([
  ["/v1/push/device", "PUT"], ["/v1/push/test", "POST"],
  ["/v1/profile", "PUT"], ["/v1/status", "GET"], ["/v1/messages", "GET"],
  ["/v1/messages/ack", "POST"], ["/v1/test", "POST"], ["/v1/tasks", "PUT"],
]);

class RequestError extends Error {}

class UpstreamError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function authorized(request, secret) {
  const value = request.headers.get("Authorization");
  if (!secret || secret.length < 32 || !value || value.length > 512) return false;
  const encode = new TextEncoder();
  return crypto.subtle.timingSafeEqual(
    await crypto.subtle.digest("SHA-256", encode.encode(value)),
    await crypto.subtle.digest("SHA-256", encode.encode(`Bearer ${secret}`)),
  );
}

function singleton(env) {
  return env.AUTONOMY.get(env.AUTONOMY.idFromName("owner"));
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (ROUTES.get(path) !== request.method) return json({ error: "not_found" }, 404);
    if (!await authorized(request, env.SYNC_KEY)) return json({ error: "unauthorized" }, 401);
    return singleton(env).fetch(request);
  },
  async scheduled(_event, env) {
    const response = await singleton(env).fetch("https://autonomy.internal/run", { method: "POST" });
    if (!response.ok) throw new Error(`Autonomy schedule returned ${response.status}`);
  },
};

async function readJson(request) {
  if (Number(request.headers.get("Content-Length")) > LIMIT) throw new RequestError("payload_too_large");
  const raw = await request.text();
  if (raw.length > LIMIT) throw new RequestError("payload_too_large");
  try { return JSON.parse(raw); } catch { throw new RequestError("invalid_json"); }
}

function required(value, max) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new RequestError("invalid_config");
  return value.trim();
}

function completionUrl(base) {
  let url;
  try { url = new URL(required(base, 512)); } catch { throw new RequestError("invalid_upstream"); }
  // The paired owner selects a public HTTPS API. Reject literal and local addresses and follow no redirects.
  const host = url.hostname;
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash ||
      !/^(?:[a-z\d-]+\.)+[a-z][a-z\d-]*$/i.test(host) || /\.(?:local|localhost|internal|test|onion)$/i.test(host)) {
    throw new RequestError("invalid_upstream");
  }
  url.pathname = url.pathname.replace(/\/+$/, "");
  if (url.pathname === "/") url.pathname = "/v1";
  if (!url.pathname.endsWith("/chat/completions")) url.pathname += "/chat/completions";
  return url.href;
}

function checkedProfile(value) {
  if (!value || typeof value.enabled !== "boolean") throw new RequestError("invalid_config");
  if (!value.enabled || value.context === null) return { enabled: value.enabled, context: null };
  const c = value.context;
  if (!c || typeof c.conversationId !== "string" || !ID.test(c.conversationId) ||
      !Array.isArray(c.messages) || c.messages.length > 16 || typeof c.notify !== "boolean") {
    throw new RequestError("invalid_config");
  }
  let timezone;
  try { timezone = new Intl.DateTimeFormat("zh-CN", { timeZone: c.timezone }).resolvedOptions().timeZone; }
  catch { throw new RequestError("invalid_timezone"); }
  return { enabled: true, context: {
    url: completionUrl(c.baseUrl), key: required(c.key, 1500), model: required(c.model, 160),
    conversationId: c.conversationId, system: required(c.system, 6000), userPrompt: required(c.userPrompt, 1200), timezone,
    taskSystem: c.taskSystem == null ? null : required(c.taskSystem, 3400),
    messages: c.messages.map((m) => {
      if (m?.role !== "user" && m?.role !== "assistant") throw new RequestError("invalid_config");
      if (typeof m.id !== "string" || !ID.test(m.id)) throw new RequestError("invalid_config");
      return { id: m.id, role: m.role, content: required(m.content, 1400) };
    }),
    notify: c.notify, device: c.notify && c.device ? required(c.device, 2048) : null,
  } };
}

function checkedTasks(value) {
  if (!Array.isArray(value?.tasks) || value.tasks.length > 20) throw new RequestError("invalid_tasks");
  let timezone;
  try {
    if (typeof value.timezone !== "string" || !value.timezone) throw new Error();
    timezone = new Intl.DateTimeFormat("en", { timeZone: value.timezone }).resolvedOptions().timeZone;
  } catch { throw new RequestError("invalid_timezone"); }
  const seen = new Set();
  return value.tasks.map((task) => {
    if (typeof task?.id !== "string" || !ID.test(task.id) || seen.has(task.id) ||
        typeof task.conversationId !== "string" || !ID.test(task.conversationId)) throw new RequestError("invalid_task");
    seen.add(task.id);
    const at = task.at;
    const time = task.time;
    if ((at == null) === (time == null) ||
        (at != null && (!Number.isSafeInteger(at) || at <= 0 || at > 8_640_000_000_000_000)) ||
        (time != null && (typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)))) {
      throw new RequestError("invalid_task_time");
    }
    return { id: task.id, conversationId: task.conversationId, prompt: required(task.prompt, 1200),
      time: time ?? null, at: at ?? null, timezone };
  });
}

function nextTaskTime(task, now) {
  if (task.at != null) return task.at > now ? task.at : null;
  const local = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(task.timezone);
  const [hour, minute] = task.time.split(":").map(Number);
  const time = { hour, minute, second: 0, millisecond: 0, microsecond: 0, nanosecond: 0 };
  const due = local.toPlainDate().toPlainDateTime(time).toZonedDateTime(task.timezone);
  if (due.epochMilliseconds > now) return due.epochMilliseconds;
  return local.toPlainDate().add({ days: 1 }).toPlainDateTime(time).toZonedDateTime(task.timezone).epochMilliseconds;
}

function taskWakeAt(row) {
  return row.next === null ? Infinity : Math.max(row.next, row.retryAt ?? 0, row.lease?.until ?? 0);
}

async function armNextTask(storage) {
  const profile = await storage.get("profile");
  const rows = profile?.enabled && profile.data ? await storage.list({ prefix: TASK_PREFIX }) : [];
  let next = Infinity;
  for (const [, row] of rows) next = Math.min(next, taskWakeAt(row));
  if (Number.isFinite(next)) await storage.setAlarm(Math.max(Date.now() + 1, next));
  else await storage.deleteAlarm();
}

class PrivateStorage {
  constructor(secret) {
    if (!secret || secret.length < 32) throw new Error("storage_not_configured");
    this.key = crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))
      .then((raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]));
  }
  async seal(value) {
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const data = new TextEncoder().encode(JSON.stringify(value));
    return { nonce, bytes: await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, await this.key, data) };
  }
  async open(value) {
    const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: value.nonce }, await this.key, value.bytes);
    return JSON.parse(new TextDecoder().decode(data));
  }
}

async function readUpstreamStream(response) {
  if (!response.body) throw new UpstreamError("empty_response");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "", content = "", received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      received += value?.byteLength ?? 0;
      if (received > 1024 * 1024) throw new UpstreamError("response_too_large");
      buffered += decoder.decode(value, { stream: !done });
      const lines = buffered.split("\n");
      buffered = done ? "" : lines.pop();
      for (const raw of lines) {
        const line = raw.trimStart();
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return content;
        if (!data) continue;
        const event = JSON.parse(data);
        if (event.error) throw new UpstreamError("response_error");
        const choice = event.choices?.[0];
        if (typeof choice?.delta?.content === "string") content += choice.delta.content;
        else if (typeof choice?.message?.content === "string") content = choice.message.content;
        if (choice?.finish_reason && content.trim()) return content;
        if (choice?.finish_reason === "length") throw new UpstreamError("output_limit");
      }
      if (done) return content;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function askModel(context, inbox) {
  const ids = new Set(context.messages.map((m) => m.id));
  const messages = context.messages.map(({ role, content }) => ({ role, content }));
  for (const item of inbox.filter((m) => m.conversationId === context.conversationId && !ids.has(`cloud_${m.id}`)).slice(-8)) {
    messages.push({ role: "assistant", content: item.text });
  }
  const now = new Intl.DateTimeFormat("zh-CN", { timeZone: context.timezone,
    month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format();
  const payload = { model: context.model, ...completionTokenLimit(context.url, 360), messages: [
    { role: "system", content: context.system }, ...messages,
    { role: "user", content: context.userPrompt.replace("{{time}}", now) },
  ] };
  const signal = AbortSignal.timeout(45_000);
  const request = (stream) => fetch(context.url, {
    method: "POST", redirect: "error", signal,
    headers: { Authorization: `Bearer ${context.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, stream }),
  });
  let response = await request(true);
  if ([400, 422, 501].includes(response.status)) {
    const rejection = await response.text();
    if (/stream/i.test(rejection) && /unsupported|not support|must be false|不支持/i.test(rejection)) {
      response = await request(false);
    }
  }
  if (!response.ok) throw new UpstreamError("http_error", response.status);
  let content;
  if (/text\/event-stream/i.test(response.headers.get("content-type") ?? "")) {
    content = await readUpstreamStream(response);
  } else {
    const choice = (await response.json())?.choices?.[0];
    content = choice?.message?.content;
    if (choice?.finish_reason === "length" && (typeof content !== "string" || !content.trim())) {
      throw new UpstreamError("output_limit");
    }
  }
  if (typeof content !== "string" || !content.trim()) throw new UpstreamError("empty_response");
  if (/^\s*(?:SKIP|<silent\s*\/?>)\s*$/i.test(content)) return null;
  return content.trim().slice(0, 2400);
}

function honorConfigured(env) {
  return /^\d+$/.test(env.HONOR_APP_ID ?? "") && Boolean(env.HONOR_CLIENT_ID && env.HONOR_CLIENT_SECRET);
}

async function sendHonor(env, token, id, stillCurrent) {
  const authorization = await fetch("https://iam.developer.honor.com/auth/realms/developer/protocol/openid-connect/token", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: env.HONOR_CLIENT_ID,
      client_secret: env.HONOR_CLIENT_SECRET }),
  });
  if (!authorization.ok) throw new Error("push_auth_failed");
  const access = (await authorization.json()).access_token;
  if (typeof access !== "string" || !access) throw new Error("push_auth_failed");
  if (!await stillCurrent()) return false;
  const response = await fetch(`https://push-api.cloud.honor.com/api/v1/${env.HONOR_APP_ID}/sendMessage`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      pushToken: [token],
      notification: { title: "Yisle", body: "你有一条新的主动消息" },
      android: { notification: { clickAction: { type: 1,
        intent: `intent://cloud-message/${id}#Intent;scheme=qidao;package=com.yanping.qidao;end` } } },
    }),
  });
  if (!response.ok || String((await response.json()).code) !== "200") throw new Error("push_failed");
  return true;
}

export class Autonomy {
  constructor(state, env) {
    this.storage = state.storage;
    this.env = env;
    this.vault = new PrivateStorage(env.STORAGE_KEY);
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    try {
      if (path === "/v1/push/device") {
        const { fcmFid, expectedFid } = await readJson(request) ?? {};
        if (fcmFid === null) {
          await this.storage.transaction(async tx => {
            const previous = await tx.get(FCM_DEVICE);
            if (!previous) return;
            if (expectedFid !== undefined && (await this.vault.open(previous.data)).fid !== expectedFid) return;
            await tx.delete(FCM_DEVICE);
          });
        } else {
          // Registered FIDs are opaque; the separate endpoint distinguishes them from HONOR tokens.
          const fid = required(fcmFid, 2048);
          if (/\s/.test(fid) || fid !== fcmFid) throw new RequestError("invalid_config");
          const data = await this.vault.seal({ fid });
          await this.storage.transaction(async tx => {
            const previous = await tx.get(FCM_DEVICE);
            if (previous && (await this.vault.open(previous.data)).fid === fid) return;
            await tx.put(FCM_DEVICE, { version: crypto.randomUUID(), data });
          });
        }
        return json(await this.status());
      }
      if (path === "/v1/push/test") {
        if (!await this.reservePushTest()) return json({ result: "busy" });
        return json({ result: await this.notifyFcm({ type: "test" }) });
      }
      if (path === "/v1/profile") return await this.updateProfile(checkedProfile(await readJson(request)));
      if (path === "/v1/status") return json(await this.status());
      if (path === "/v1/tasks") return json(await this.updateTimedTasks(checkedTasks(await readJson(request))));
      if (path === "/v1/messages") return json({ messages: await this.inbox() });
      if (path === "/v1/messages/ack") {
        const { ids } = await readJson(request) ?? {};
        if (!Array.isArray(ids) || ids.length > 120 || ids.some((id) => typeof id !== "string" || !ID.test(id))) {
          throw new RequestError("invalid_ids");
        }
        if (ids.length) await this.storage.delete(ids.map((id) => `message:${id}`));
        return json({ ok: true });
      }
      if (path === "/run" || path === "/v1/test") return json(await this.run(path === "/v1/test"));
      return json({ error: "not_found" }, 404);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, 400);
      return json({ error: "service_error" }, 500);
    }
  }

  async reservePushTest() {
    return this.storage.transaction(async tx => {
      const key = "notice:test";
      const now = Date.now();
      const previous = await tx.get(key);
      if (previous && now - previous.at < 15_000) return false;
      await tx.put(key, { at: now });
      return true;
    });
  }

  async notifyFcm(payload, profileVersion) {
    const account = fcmCredentials(this.env);
    if (!account) return "not_configured";
    try {
      const entry = await this.storage.get(FCM_DEVICE);
      if (!entry) return "not_registered";
      const { fid } = await this.vault.open(entry.data);
      const current = async () => this.storage.transaction(async tx =>
        (await tx.get(FCM_DEVICE))?.version === entry.version &&
        (profileVersion === undefined || (await tx.get("profile"))?.version === profileVersion));
      const result = await sendFcm(account, fid, payload, current);
      if (result === "unregistered") {
        await this.storage.transaction(async tx => {
          if ((await tx.get(FCM_DEVICE))?.version === entry.version) await tx.delete(FCM_DEVICE);
        });
      }
      return result;
    } catch { return "push_failed"; }
  }

  async updateProfile(profile) {
    const data = profile.context ? await this.vault.seal(profile.context) : null;
    await this.storage.transaction(async (tx) => {
      const old = await tx.get("profile");
      await tx.put("profile", { enabled: profile.enabled, data, version: (old?.version ?? 0) + 1,
        next: old?.enabled && old?.data && data ? old.next : Date.now() + PERIOD });
      if (Boolean(old?.enabled && old.data) !== Boolean(profile.enabled && data)) await armNextTask(tx);
    });
    return json(await this.status());
  }

  async status() {
    const profile = await this.storage.get("profile");
    return { enabled: profile?.enabled ?? false, configured: Boolean(profile?.data),
      fcmReady: Boolean(fcmCredentials(this.env)), fcmRegistered: Boolean(await this.storage.get(FCM_DEVICE)),
      timedTasks: true, pushReady: honorConfigured(this.env), last: await this.storage.get("last") ?? null };
  }

  async inbox() {
    const entries = await this.storage.list({ prefix: "message:" });
    const active = [];
    const stale = [];
    for (const [key, data] of entries) {
      if (data.createdAt < Date.now() - RETAIN) stale.push(key);
      else active.push({ ...await this.vault.open(data), createdAt: data.createdAt });
    }
    if (stale.length) await this.storage.delete(stale);
    return active.sort((a, b) => a.createdAt - b.createdAt);
  }

  async updateTimedTasks(tasks) {
    const now = Date.now();
    return this.storage.transaction(async (tx) => {
      const old = await tx.list({ prefix: TASK_PREFIX });
      const statuses = [];
      for (const task of tasks) {
        const key = TASK_PREFIX + task.id;
        const prior = old.get(key);
        old.delete(key);
        const previous = prior ? await this.vault.open(prior.data) : null;
        let row = prior;
        if (!previous || JSON.stringify(task) !== JSON.stringify(previous)) {
          const sameTime = previous?.at === task.at && previous?.time === task.time &&
            (task.at !== null || previous?.timezone === task.timezone);
          row = { data: await this.vault.seal(task), next: sameTime ? prior.next : nextTaskTime(task, now),
            last: sameTime ? prior.last : null };
          await tx.put(key, row);
        }
        statuses.push({ id: task.id, next: row.next, last: row.last ?? null });
      }
      if (old.size) await tx.delete([...old.keys()]);
      await armNextTask(tx);
      return { tasks: statuses };
    });
  }

  async runTimedTask() {
    const claim = await this.storage.transaction(async (tx) => {
      const now = Date.now();
      const profile = await tx.get("profile");
      if (!profile?.enabled || !profile.data) return null;
      const pending = await tx.list({ prefix: TASK_PREFIX });
      const due = [...pending].filter(([, item]) => taskWakeAt(item) <= now)
        .sort(([, a], [, b]) => a.next - b.next)[0];
      if (!due) { await armNextTask(tx); return null; }
      const [key, task] = due;
      const id = crypto.randomUUID();
      await tx.put(key, { ...task, lease: { id, until: now + LEASE } });
      await armNextTask(tx);
      return { key, task, id, profile };
    });
    if (!claim) return;

    const { key, id, profile, task } = claim;
    let message, error, notify;
    try {
      const spec = await this.vault.open(task.data);
      const context = await this.vault.open(profile.data);
      notify = context.notify;
      const sameConversation = context.conversationId === spec.conversationId;
      const text = await askModel({ ...context, conversationId: spec.conversationId, timezone: spec.timezone,
        system: sameConversation ? context.system : context.taskSystem ?? "你是 Yisle 的对话助手。只输出一条简短消息。",
        messages: sameConversation ? context.messages : [],
        userPrompt: `现在是{{time}}。根据用户预先留下的要求发一条消息：\n${spec.prompt}`,
      }, await this.inbox());
      if (!text) throw new UpstreamError("empty_response");
      message = await this.vault.seal({ id, text, conversationId: spec.conversationId, taskId: spec.id });
    } catch (failure) {
      error = failure instanceof UpstreamError ? failure : new UpstreamError("request_failed");
    }
    const saved = await this.storage.transaction(async (tx) => {
      const row = await tx.get(key);
      if (row?.lease?.id !== id) return;
      const latest = await tx.get("profile");
      const spec = await this.vault.open(row.data);
      const now = Date.now();
      if (!latest?.enabled || !latest.data) {
        await tx.put(key, { data: row.data, next: row.next, last: row.last });
      } else if (!message && !row.retryAt && (error.code === "request_failed" || error.status === 429 || error.status >= 500)) {
        await tx.put(key, { data: row.data, next: row.next, retryAt: now + 60_000, last: row.last });
      } else {
        if (message) await tx.put(`message:${id}`, { ...message, createdAt: now });
        await tx.put(key, { data: row.data, next: nextTaskTime(spec, now),
          last: { at: now, result: message ? "saved" : "failed" } });
      }
      await armNextTask(tx);
      return Boolean(message && latest?.enabled && latest.data && latest.version === profile.version);
    });
    if (saved && notify) await this.notifyFcm({ type: "message", id }, profile.version);
  }

  async run(test) {
    const now = Date.now();
    const inbox = await this.inbox();
    const claim = await this.storage.transaction(async (tx) => {
      const profile = await tx.get("profile");
      if (!profile?.enabled || !profile.data) return { result: "paused" };
      const last = await tx.get("last");
      if ((await tx.get("lease"))?.until > now || (test && last && now - last.at < 30_000)) return { result: "busy" };
      if (!test && profile.next > now) return { result: "not_due" };
      if (!test && !await tx.get("forceNext") && Math.random() < 0.5) {
        await tx.put("forceNext", true);
        await tx.put("profile", { ...profile, next: now + PERIOD });
        return { result: "idle" };
      }
      const id = crypto.randomUUID();
      await tx.put("lease", { id, until: now + LEASE });
      return { profile, id };
    });
    if (!claim.profile) return claim;
    const { profile, id } = claim;
    try {
      const context = await this.vault.open(profile.data);
      const text = await askModel(context, inbox);
      const saved = text ? { ...await this.vault.seal({ id, text, conversationId: context.conversationId }),
        createdAt: Date.now() } : null;
      const current = await this.storage.transaction(async (tx) => {
        const latest = await tx.get("profile");
        if (latest?.version !== profile.version || (await tx.get("lease"))?.id !== id) return false;
        await tx.put("profile", { ...latest, next: test ? latest.next : now + PERIOD });
        await tx.put("forceNext", !saved);
        if (saved) await tx.put(`message:${id}`, saved);
        return true;
      });
      if (!current) return { result: "configuration_changed" };
      if (!text) return await this.result("idle");
      if (context.notify && fcmCredentials(this.env) && await this.storage.get(FCM_DEVICE)) {
        const result = await this.notifyFcm({ type: "message", id }, profile.version);
        if (result === "pushed") return await this.result("pushed");
        return await this.result(result === "not_registered" ? "saved" : "push_failed");
      }
      if (context.notify && context.device && honorConfigured(this.env) &&
          (await this.storage.get("profile"))?.version === profile.version) {
        try {
          const sent = await sendHonor(this.env, context.device, id,
            async () => (await this.storage.get("profile"))?.version === profile.version);
          return await this.result(sent ? "pushed" : "saved");
        } catch { return await this.result("push_failed"); }
      }
      return await this.result("saved");
    } catch (error) {
      await this.storage.transaction(async (tx) => {
        const latest = await tx.get("profile");
        if (latest?.version === profile.version && !test) await tx.put("profile", { ...latest, next: now + PERIOD });
      });
      const upstream = error instanceof UpstreamError ? error
        : new UpstreamError(error?.name === "TimeoutError" ? "timeout"
          : error instanceof SyntaxError ? "invalid_response" : "request_failed");
      const detail = { code: upstream.code, ...(upstream.status ? { status: upstream.status } : {}) };
      console.warn("Yisle cloud generation failed", detail);
      return await this.result("model_failed", detail);
    } finally {
      await this.storage.transaction(async (tx) => {
        if ((await tx.get("lease"))?.id === id) await tx.delete("lease");
      });
    }
  }

  async result(result, detail) {
    const outcome = detail ? { result, detail } : { result };
    await this.storage.put("last", { ...outcome, at: Date.now() });
    return outcome;
  }
}
