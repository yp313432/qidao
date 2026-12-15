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
const { createDeltaAccumulator } = await import("../src/lib/tool-calls.ts");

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

async function simulate(rounds, execute, final = "我先停了，这轮没能导入。") {
  let sent = 0;
  const wire = [];
  // Exercise the Android direct-upstream streaming parser and the real tool loop,
  // replacing only network and device actions.
  const send = makeDirectRound({
    model: "deepseek-flash", upstreamModel: "deepseek-flash",
    customBaseUrl: "https://example.invalid/v1", customApiKey: "offline",
  }, async (_url, init) => {
    const req = JSON.parse(init.body);
    wire.push(req);
    const requested = rounds[sent++];
    const closing = !req.tools;
    const calls = closing ? (Array.isArray(final) ? final : []) : Array.isArray(requested) ? requested : requested ? [requested] : [];
    const call = calls.length > 0;
    const delta = call ? { tool_calls: calls.map((entry, index) => ({ index, id: `call_${sent}_${index}`, type: "function",
      function: { name: entry.name, arguments: entry.args } })) } : { content: closing ? final : requested === false ? "" : "收到结果了。" };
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
  assert.equal(sent, 3);
  assert.equal(exec, 1);
  assert.equal(result.stoppedBy, "toolNoProgress");
  assert.equal(result.usage.prompt, 24000);
  assert.match(wire[1].messages.at(-1).content, /args 必须是对象/);
  assert.equal(wire[2].tools, undefined);
  assert.equal(wire[2].max_tokens ?? wire[2].max_completion_tokens, 384);
  assert.match(wire[2].messages.at(-1).content, /真实|实际工具回执/);
  assert.match(result.content, /没能导入/);
  assert.equal(result.toolsClosed, true);
  assert.equal(result.pendingCalls.length, 0);
  assert.equal(result.limitNote, undefined);
});

test("one corrected parameter is allowed, while distinct endless failures stop after three requests", async () => {
  const malformed = (value) => facade({ action: "media.import", args: value });
  const run = (call) => call.name === "yisle" ? failure(manualCallFeedback(call.args)) : ok;
  const corrected = await simulate([malformed("bad"), facade(good)], run);
  assert.equal(corrected.sent, 3);
  assert.equal(corrected.result.stoppedBy, "done");
  const loop = await simulate([malformed("bad"), malformed("bad again"), malformed([]), malformed(null)], run);
  assert.equal(loop.sent, 4);
  assert.equal(loop.result.stoppedBy, "toolNoProgress");
});

test("valid, distinct actions can still finish a long chain", async () => {
  const calls = Array.from({ length: 8 }, (_, i) => facade({ action: "media.import", args: { url, name: "Audio " + i } }));
  const { sent, result } = await simulate(calls, () => ok);
  assert.equal(sent, 9);
  assert.equal(result.stoppedBy, "done");
});

test("same failure in one batch does not execute twice", async () => {
  const broken = facade({ action: "media.import", args: "broken" });
  let executed = 0;
  const { sent, result } = await simulate([[broken, broken]], async () => {
    executed++;
    return failure("args 必须是对象");
  });
  assert.equal(executed, 1);
  assert.equal(sent, 2);
  assert.equal(result.rounds[0].calls.length, 2);
  assert.match(result.rounds[0].calls[1].result, /没有再执行/);
});

test("a tool call returned despite closing mode is ignored, and a local reply still appears", async () => {
  const broken = facade({ action: "media.import", args: "broken" });
  let executed = 0;
  const { sent, result } = await simulate([broken, broken], async () => {
    executed++;
    return failure("args 必须是对象");
  }, [facade(good)]);
  assert.equal(executed, 1);
  assert.equal(sent, 3);
  assert.match(result.content, /没有执行/);
  assert.equal(result.toolsClosed, true);
});

test("cancel does not trigger another model request", async () => {
  const control = new AbortController();
  let sent = 0;
  const result = await runToolLoop({
    send: async () => {
      sent++;
      return { content: "", thinking: "", toolCalls: [facade(good)] };
    },
    tools: [MANUAL_TOOL], baseMessages: [], signal: control.signal,
    runActions: async () => { control.abort(); return [failure("stopped")]; },
  });
  assert.equal(result.stoppedBy, "aborted");
  assert.equal(sent, 1);
});

test("two genuine closing-brace deltas survive, while an exact full-object replay is deduped", () => {
  const acc = createDeltaAccumulator();
  const fragments = ['{"action":"media.import","args":{"url":"https://example.invalid/demo.mp3"', '}', '}'];
  fragments.forEach((args) => acc.push({ tool_calls: [{ index: 0, function: { name: "yisle", arguments: args } }] }));
  const full = fragments.join("");
  assert.equal(acc.calls()[0].args, full);
  assert.deepEqual(JSON.parse(full), good);
  acc.push({ tool_calls: [{ index: 0, function: { name: "yisle", arguments: full } }] });
  assert.equal(acc.calls()[0].args, full);
});

test("a malformed JSON request never reaches the gate and strict history gets a valid placeholder", async () => {
  const malformed = { ...facade(good), args: '{"action":"media.import","args":{' };
  const { sent, wire, result } = await simulate([malformed, facade(good)], async (call) =>
    call.name === "yisle" ? failure(manualCallFeedback(call.args)) : ok);
  assert.equal(sent, 3);
  assert.equal(wire[1].messages.findLast((m) => m.tool_calls).tool_calls[0].function.arguments, "{}");
  assert.match(wire[1].messages.at(-1).content, /不是合法的 JSON/);
  assert.equal(result.stoppedBy, "done");
});

test("empty repair response still receives one text-only closing request", async () => {
  const broken = facade({ action: "media.import", args: "broken" });
  const { sent, wire, result } = await simulate([broken, false], async () => failure("args 必须是对象"));
  assert.equal(sent, 3);
  assert.equal(wire[2].tools, undefined);
  assert.match(result.content, /没能导入/);
});
