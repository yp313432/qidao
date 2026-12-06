import assert from "node:assert/strict";
import { timingSafeEqual } from "node:crypto";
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
  return { request, data, env };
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
