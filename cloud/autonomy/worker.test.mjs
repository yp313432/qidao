import assert from "node:assert/strict";
import { generateKeyPairSync, timingSafeEqual } from "node:crypto";
import test from "node:test";
import worker, { Autonomy } from "./worker.mjs";

if (!crypto.subtle.timingSafeEqual) {
  Object.defineProperty(crypto.subtle, "timingSafeEqual", {
    value: (left, right) => timingSafeEqual(Buffer.from(left), Buffer.from(right)),
  });
}

function setup() {
  const data = new Map();
  let txQueue = Promise.resolve();
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => { data.set(key, structuredClone(value)); },
    delete: async (keys) => { for (const key of [].concat(keys)) data.delete(key); },
    list: async ({ prefix }) => new Map([...data].filter(([key]) => key.startsWith(prefix))),
    setAlarm: async (at) => { data.set("alarm", at); },
    deleteAlarm: async () => { data.delete("alarm"); },
    transaction(callback) {
      const next = txQueue.then(() => callback(this));
      txQueue = next.catch(() => {});
      return next;
    },
  };
  const env = { SYNC_KEY: "sync-key-for-the-test-longer-than-32", STORAGE_KEY: "unrelated-storage-key-for-unit-tests-32",
    HONOR_APP_ID: "123456", HONOR_CLIENT_ID: "client-id", HONOR_CLIENT_SECRET: "push-test-secret" };
  const instance = new Autonomy({ storage }, env);
  env.AUTONOMY = { idFromName: () => "owner", get: () => ({
    fetch: (request, init) => instance.fetch(typeof request === "string" ? new Request(request, init) : request),
  }) };
  const request = (path, method = "GET", body, key = env.SYNC_KEY) => worker.fetch(new Request(`https://owner.example.com${path}`, {
    method, body: body ? JSON.stringify(body) : undefined,
    headers: { Authorization: `Bearer ${key}` },
  }), env);
  return { request, data, env, instance };
}

function profile(host, key, notify = true) {
  return { enabled: true, context: {
    baseUrl: host, key, model: "chat-model", conversationId: "chat_original", system: "Remember our plan.",
    userPrompt: "{{time}}: Say something natural.", timezone: "Asia/Shanghai", notify, device: "device-test",
    messages: [{ id: "msg_1", role: "user", content: "See you in the evening." }],
  } };
}

test("validates owner routes and returns the newest upstream message to the original conversation", async (t) => {
  const { request, data } = setup();
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    if (url.includes("openid-connect")) return Response.json({ access_token: "honor-bearer" });
    if (url.includes("sendMessage")) return Response.json({ code: 200 });
    return Response.json({ choices: [{ message: { content: "See you tonight." } }] });
  });

  assert.equal((await request("/v1/messages", "GET", undefined, "incorrect-key")).status, 401);
  assert.equal((await request("/run", "POST")).status, 404);
  assert.equal((await request("/v1/profile", "PUT", profile("https://127.0.0.1", "old-key"))).status, 400);
  assert.equal((await request("/v1/profile", "PUT", profile("https://old.example.org/v1", "old-key"))).status, 200);
  assert.equal((await request("/v1/profile", "PUT", profile("https://new.example.org", "new-key"))).status, 200);
  assert.equal(JSON.stringify(data.get("profile")).includes("new-key"), false);

  assert.deepEqual(await (await request("/v1/test", "POST")).json(), { result: "pushed" });
  assert.equal(calls[0].url, "https://new.example.org/v1/chat/completions");
  assert.equal(calls[0].init.headers.Authorization, "Bearer new-key");
  assert.equal(calls[0].init.redirect, "error");
  const model = JSON.parse(calls[0].init.body);
  assert.match(model.messages[1].content, /evening/);
  assert.doesNotMatch(model.messages.at(-1).content, /\{\{time\}\}/);
  const push = JSON.parse(calls[2].init.body);
  assert.equal(push.notification.body.includes("tonight"), false);
  const { messages } = await (await request("/v1/messages")).json();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].conversationId, "chat_original");
  assert.equal(messages[0].text, "See you tonight.");
  assert.match(push.android.notification.clickAction.intent, new RegExp(messages[0].id));
  assert.equal(JSON.stringify(data.get(`message:${messages[0].id}`)).includes("tonight"), false);
  await request("/v1/messages/ack", "POST", { ids: [messages[0].id] });
  assert.deepEqual(await (await request("/v1/messages")).json(), { messages: [] });
});

test("pauses unsupported selections and discards work superseded by a new upstream", async (t) => {
  const { request } = setup();
  let start;
  const started = new Promise((resolve) => { start = resolve; });
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const fetcher = t.mock.method(globalThis, "fetch", async () => {
    start();
    await blocked;
    return Response.json({ choices: [{ message: { content: "Outdated message." } }] });
  });
  await request("/v1/profile", "PUT", profile("https://api.example.org/v1/", "model-key"));
  const run = request("/v1/test", "POST");
  await started;
  await request("/v1/profile", "PUT", { enabled: true, context: null });
  release();
  assert.deepEqual(await (await run).json(), { result: "configuration_changed" });
  assert.deepEqual(await (await request("/v1/test", "POST")).json(), { result: "paused" });
  assert.deepEqual(await (await request("/v1/messages")).json(), { messages: [] });
  assert.equal(fetcher.mock.callCount(), 1);
});

test("generates an inbox message from a streaming-only upstream", async (t) => {
  const { request } = setup();
  const encoder = new TextEncoder();
  const stream = ['data: {"choices":[{"delta":{"reasoning_content":"思考"}}]}\r\n\r\n',
    'data: {"choices":[{"delta":{"content":"云端"}}]}\r\n\r\n',
    'data: {"choices":[{"delta":{"content":"消息"},"finish_reason":"stop"}]}\r\n\r\n'].join("");
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    assert.equal(JSON.parse(init.body).stream, true);
    const bytes = encoder.encode(stream);
    return new Response(new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 2) controller.enqueue(bytes.slice(i, i + 2));
        controller.close();
      },
    }), { headers: { "content-type": "text/event-stream" } });
  });
  await request("/v1/profile", "PUT", profile("https://api.example.org", "stream-key", false));
  assert.deepEqual(await (await request("/v1/test", "POST")).json(), { result: "saved" });
  assert.equal((await (await request("/v1/messages")).json()).messages[0].text, "云端消息");
});

test("retries without streaming when the upstream explicitly rejects streaming", async (t) => {
  const { request } = setup();
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const { stream } = JSON.parse(init.body);
    calls.push(stream);
    if (stream) return Response.json({ error: "Streaming is not supported" }, { status: 400 });
    return Response.json({ choices: [{ message: { content: "A non-streamed reply." } }] });
  });
  await request("/v1/profile", "PUT", profile("https://api.example.org", "json-key", false));
  assert.deepEqual(await (await request("/v1/test", "POST")).json(), { result: "saved" });
  assert.deepEqual(calls, [true, false]);
});

test("reports upstream failure codes without returning the upstream body or credentials", async (t) => {
  const { request } = setup();
  const fetcher = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: "The upstream reflected private-key" }, { status: 403 }));
  const log = t.mock.method(console, "warn", () => {});
  await request("/v1/profile", "PUT", profile("https://api.example.org", "private-key", false));
  const result = await (await request("/v1/test", "POST")).json();
  assert.deepEqual(result, { result: "model_failed", detail: { code: "http_error", status: 403 } });
  assert.equal((await (await request("/v1/status")).json()).last.detail.status, 403);
  assert.equal(fetcher.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(log.mock.calls[0].arguments), /private-key/);
});

test("keeps a generated message when push fails and the next cron fires only when due", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1760000000000 });
  t.mock.method(Math, "random", () => 0.75);
  const { request, env, data } = setup();
  const fetcher = t.mock.method(globalThis, "fetch", async (url) => {
    if (url.includes("openid-connect")) return Response.json({ access_token: "honor-bearer" });
    if (url.includes("sendMessage")) return Response.json({ code: 403 });
    return Response.json({ choices: [{ message: { content: "Scheduled reply." } }] });
  });
  await request("/v1/profile", "PUT", profile("https://api.example.org/v1", "model-key"));
  await worker.scheduled({}, env);
  assert.equal(fetcher.mock.callCount(), 0);
  t.mock.timers.tick(2 * 60 * 60_000);
  await worker.scheduled({}, env);
  assert.equal(fetcher.mock.callCount(), 3);
  assert.equal(data.get("last").result, "push_failed");
  assert.equal((await (await request("/v1/messages")).json()).messages[0].text, "Scheduled reply.");
  await worker.scheduled({}, env);
  assert.equal(fetcher.mock.callCount(), 3);
});

test("runs one timed message in its assigned conversation and never fires it again on sync", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1760000000000 });
  const { request, instance, data } = setup();
  const fetcher = t.mock.method(globalThis, "fetch", async (_url, init) => {
    const payload = JSON.parse(init.body);
    assert.doesNotMatch(JSON.stringify(payload), /See you in the evening/);
    assert.match(payload.messages.at(-1).content, /Say good morning/);
    return Response.json({ choices: [{ message: { content: "Good morning." } }] });
  });
  assert.equal((await request("/v1/tasks", "PUT", { timezone: "Asia/Shanghai", tasks: [] }, "bad-key")).status, 401);
  await request("/v1/profile", "PUT", profile("https://api.example.org/v1", "model-key", false));
  const at = Date.now() + 60_000;
  const task = { id: "task_one", at, conversationId: "chat_target", prompt: "Say good morning" };
  const sync = (tasks) => request("/v1/tasks", "PUT", { timezone: "Asia/Shanghai", tasks });
  assert.equal((await sync([task])).status, 200);
  assert.equal(data.get("alarm"), at);
  assert.equal(JSON.stringify(data.get("timed:task_one")).includes(task.prompt), false);
  await instance.runTimedTask();
  assert.equal(fetcher.mock.callCount(), 0);
  t.mock.timers.tick(60_000);
  await instance.runTimedTask();
  await instance.runTimedTask();
  assert.equal(fetcher.mock.callCount(), 1);
  const { messages } = await (await request("/v1/messages")).json();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].conversationId, "chat_target");
  assert.equal(messages[0].taskId, task.id);
  assert.equal(messages[0].text, "Good morning.");
  const { tasks } = await (await sync([task])).json();
  assert.equal(tasks[0].next, null);
  assert.equal(tasks[0].last.result, "saved");
  assert.equal(data.has("alarm"), false);
});

test("reschedules a timed message on edit and cancels it on delete", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1760000000000 });
  const { request, instance, data } = setup();
  const fetcher = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected upstream call"); });
  await request("/v1/profile", "PUT", profile("https://api.example.org/v1", "model-key", false));
  const task = { id: "task_edit", at: Date.now() + 60_000, conversationId: "chat_original", prompt: "First time" };
  const sync = (tasks) => request("/v1/tasks", "PUT", { timezone: "Asia/Shanghai", tasks });
  await sync([task]);
  await sync([{ ...task, at: task.at + 60_000 }]);
  assert.equal(data.get("alarm"), task.at + 60_000);
  t.mock.timers.tick(60_000);
  await instance.runTimedTask();
  await sync([]);
  assert.equal(data.has("alarm"), false);
  t.mock.timers.tick(60_000);
  await instance.runTimedTask();
  assert.equal(fetcher.mock.callCount(), 0);
});

function testFcmAccount() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  return JSON.stringify({ type: "service_account", project_id: "testing-project", client_email: "test@testing-project.iam.gserviceaccount.com", private_key: privateKey });
}

test("Google status and device registration are authenticated; push test works without model calls", async (t) => {
  const { request, env, data } = setup();
  const reply = async (...args) => (await request(...args)).json();
  assert.equal((await reply("/v1/status")).fcmReady, false);
  env.FCM_SERVICE_ACCOUNT_JSON = testFcmAccount();
  assert.equal((await reply("/v1/status")).fcmReady, true);
  assert.equal((await request("/v1/push/device", "PUT", { fcmFid: "device-A" }, "incorrect")).status, 401);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push(url);
    if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "fake" });
    assert.equal(url, "https://fcm.googleapis.com/v1/projects/testing-project/messages:send");
    assert.deepEqual(JSON.parse(init.body).message.data, { type: "test" });
    assert.equal(JSON.parse(init.body).message.fid, "device-A");
    return Response.json({ name: "projects/testing-project/messages/test" });
  });
  assert.equal((await reply("/v1/push/device", "PUT", { fcmFid: "device-A" })).fcmRegistered, true);
  assert.doesNotMatch(JSON.stringify(data.get("push:fcm")), /device-A/);
  assert.equal((await reply("/v1/push/device", "PUT", { fcmFid: null, expectedFid: "device-stale" })).fcmRegistered, true);
  assert.deepEqual(await reply("/v1/push/test", "POST"), { result: "pushed" });
  assert.deepEqual(await reply("/v1/push/test", "POST"), { result: "busy" });
  assert.equal(calls.length, 2);
  assert.equal((await reply("/v1/push/device", "PUT", { fcmFid: null, expectedFid: "device-A" })).fcmRegistered, false);
});

test("Google dispatch for timed tasks sends once and keeps the message text out of the push", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1760000000000 });
  const { request, env, instance } = setup();
  env.FCM_SERVICE_ACCOUNT_JSON = testFcmAccount();
  const sends = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.includes("oauth2.googleapis.com")) return Response.json({ access_token: "fake" });
    if (url.includes("fcm.googleapis.com")) {
      sends.push(JSON.parse(init.body).message);
      return Response.json({ name: "projects/testing-project/messages/test" });
    }
    assert.equal(url, "https://api.example.org/v1/chat/completions");
    return Response.json({ choices: [{ message: { content: "private message content" } }] });
  });
  await request("/v1/profile", "PUT", profile("https://api.example.org/v1", "model-key", true));
  await request("/v1/push/device", "PUT", { fcmFid: "device-B" });
  const task = { id: "task_google", at: Date.now() + 60_000, conversationId: "chat_target", prompt: "Say good morning" };
  assert.equal((await request("/v1/tasks", "PUT", { timezone: "Asia/Shanghai", tasks: [task] })).status, 200);
  t.mock.timers.tick(60_000);
  await instance.runTimedTask();
  await instance.runTimedTask();
  assert.equal(sends.length, 1);
  const { messages } = await (await request("/v1/messages")).json();
  assert.equal(messages[0].text, "private message content");
  assert.deepEqual(sends[0].data, { type: "message", id: messages[0].id });
});
