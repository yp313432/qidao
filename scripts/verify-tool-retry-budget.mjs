import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("..", import.meta.url));
registerHooks({ resolve(spec, ctx, next) {
  if ((spec.startsWith("@/") || spec.startsWith(".")) && ctx.parentURL?.startsWith("file:")) {
    const path = spec.startsWith("@/") ? resolve(root, "src", spec.slice(2)) : resolve(dirname(fileURLToPath(ctx.parentURL)), spec);
    const hit = [path, path + ".ts", path + ".tsx"].find((entry) => existsSync(entry) && /\.(ts|tsx|js|mjs)$/.test(entry));
    if (hit) return { shortCircuit: true, url: pathToFileURL(hit).href };
  }
  return next(spec, ctx);
}});
import test from "node:test";
const { runToolLoop, runOneAction } = await import("../src/lib/tool-loop.ts");
const { MANUAL_TOOL, manualCallFeedback, manualCatalog, readHandbook, resolveManualCall } = await import("../src/lib/tool-manual.ts");
const { callSentence } = await import("../src/lib/call-sentence.ts");
const { makeDirectRound } = await import("../src/lib/chat-client.ts");

const url = "https://example.invalid/demo.mp3";
const good = { action: "media.import", args: { url } };
const facade = (args, name = "yisle") => ({ index: 0, id: "call_test", name, args: JSON.stringify(args) });
const ok = { ok: true, category: "ok", title: "已完成", notice: "已完成", result: "已完成" };
const failure = (result) => ({ ok: false, category: "badargs", title: "工具参数", notice: result, result });

test("directory separates the internal ID from the actual wire call", () => {
  const catalog = manualCatalog({}, [], []);
  const found = JSON.parse(readHandbook(catalog, { query: "导入外链" })).tools[0];
  assert.deepEqual(found.invoke, { name: "yisle", params: { action: "media.import", args: {} } });
  assert.deepEqual(found.parameters.required, ["url"]);
  assert.deepEqual(JSON.parse(readHandbook(catalog, { query: "音乐", offset: 6 })).tools
    .find((tool) => tool.id === "media.import").invoke, found.invoke);
});

test("one clear envelope is repaired locally; ambiguous structures are not executed", () => {
  for (const args of [good, { arguments: good }, { arguments: JSON.stringify(good) }]) {
    const resolved = resolveManualCall(facade(args));
    assert.equal(resolved.name, "media_import");
    assert.deepEqual(JSON.parse(resolved.args), { url });
  }
  const ambiguous = facade({ arguments: good, query: "音乐" });
  assert.equal(resolveManualCall(facade({ arguments: { action: "media.import", query: "音乐" } })).name, "yisle");
  assert.equal(resolveManualCall(facade({ arguments: good }, "unrelated")).name, "unrelated");
  const invalid = facade({ action: "media.import", args: "broken", arguments: good });
  assert.equal(resolveManualCall(invalid).name, "yisle");
  assert.match(manualCallFeedback(invalid.args), /args 必须是对象/);
  assert.match(callSentence({ ...invalid, ...failure(manualCallFeedback(invalid.args)) }, "小克").line, /参数没填对/);
  assert.equal(resolveManualCall(ambiguous).name, "tool_search"); // explicit lookup only, never import
});

test("mistyped required URLs produce actionable feedback before permission or network", async () => {
  for (const value of [undefined, 42, " "]) {
    const resolved = resolveManualCall(facade({ ...good, args: { url: value } }));
    const receipt = await runOneAction(resolved, undefined, { getState() { throw Error("must never enqueue"); } });
    assert.equal(receipt.category, "badargs");
    assert.match(receipt.result, /url/);
  }
});

async function simulate(rounds, execute) {
  let sent = 0;
  const wire = [];
  // Exercise the Android direct-upstream streaming parser and the real tool loop,
  // replacing only network and device actions.
  const send = makeDirectRound({
    model: "deepseek-flash", upstreamModel: "deepseek-flash",
    customBaseUrl: "https://example.invalid/v1", customApiKey: "offline",
  }, async (_url, init) => {
    wire.push(JSON.parse(init.body));
    const call = rounds[sent++];
    const delta = call ? { tool_calls: [{ index: 0, id: "call_" + sent, type: "function",
      function: { name: call.name, arguments: call.args } }] } : { content: "收到结果了。" };
    const data = { choices: [{ delta, finish_reason: call ? "tool_calls" : "stop" }], usage: { prompt_tokens: 8000 } };
    return new Response("data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n",
      { headers: { "content-type": "text/event-stream" } });
  });
  const result = await runToolLoop({ send, tools: [MANUAL_TOOL],
    baseMessages: [{ role: "user", content: "导入这首歌" }],
    resolveCall: resolveManualCall, runActions: async (calls) => Promise.all(calls.map(execute)) });
  return { sent, wire, result };
}

test("normal directory → wrapped call → reply takes 3 requests and executes import once", async () => {
  const executed = [];
  const { sent, wire, result } = await simulate([facade({ query: "导入外链" }), facade({ arguments: good })], async (call) => {
    if (call.name === "tool_search") return { ...ok, result: readHandbook(manualCatalog({}, [], []), { query: "导入外链" }) };
    executed.push(call);
    return ok;
  });
  assert.equal(sent, 3);
  assert.equal(executed.length, 1);
  assert.equal(executed[0].name, "media_import");
  assert.equal(result.stoppedBy, "done");
  assert.equal(wire[2].messages.findLast((m) => m.tool_calls).tool_calls[0].function.name, "yisle");
  assert.equal(wire[2].messages.at(-1).content, ok.result);
});

test("same bad request gets feedback once and never runs again", async () => {
  const broken = { action: "media.import", args: "broken" };
  let exec = 0;
  const { sent, wire, result } = await simulate([facade(broken), facade({ args: "broken", action: "media.import" })], async (call) => {
    exec++;
    return failure(manualCallFeedback(call.args));
  });
  assert.equal(sent, 2);
  assert.equal(exec, 1);
  assert.equal(result.stoppedBy, "toolNoProgress");
  assert.equal(result.usage.prompt, 16000);
  assert.match(wire[1].messages.at(-1).content, /args 必须是对象/);
  assert.match(result.limitNote, /已停止重试/);
});

test("one corrected parameter is allowed, while distinct endless failures stop after three requests", async () => {
  const malformed = (value) => facade({ action: "media.import", args: value });
  const run = (call) => call.name === "yisle" ? failure(manualCallFeedback(call.args)) : ok;
  const corrected = await simulate([malformed("bad"), facade(good)], run);
  assert.equal(corrected.sent, 3);
  assert.equal(corrected.result.stoppedBy, "done");
  const loop = await simulate([malformed("bad"), malformed("bad again"), malformed([]), malformed(null)], run);
  assert.equal(loop.sent, 3);
  assert.equal(loop.result.stoppedBy, "toolNoProgress");
});

test("valid, distinct actions can still finish a long chain", async () => {
  const calls = Array.from({ length: 8 }, (_, i) => facade({ action: "media.import", args: { url, name: "Audio " + i } }));
  const { sent, result } = await simulate(calls, () => ok);
  assert.equal(sent, 9);
  assert.equal(result.stoppedBy, "done");
});
