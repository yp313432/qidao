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
const { assembleMessages } = await import("../src/lib/prompt.ts");
const { makeDirectRound } = await import("../src/lib/chat-client.ts");
const { planPromptCache } = await import("../src/lib/prompt-cache.ts");
const { estimateTokens } = await import("../src/lib/tokens.ts");
const { MANUAL_TOOL, chooseTurnActionTools, manualCatalog, readHandbook, visibleHandbookSections } = await import("../src/lib/tool-manual.ts");
const { DAILY_TOOL_CLASSES, RETIRED_CHAT_TOOLS } = await import("../src/lib/tool-directory.ts");
const defs = [MANUAL_TOOL, ...chooseTurnActionTools("午安", {})];
const budget = estimateTokens(JSON.stringify(defs)) + estimateTokens(DAILY_TOOL_CLASSES);
console.log("Casual chat tool and category estimate:", budget);
assert(budget <= 1200 && defs.length < 12, "casual chat keeps a small toolset");
const kinds = (text, permissions = {}) => chooseTurnActionTools(text, { permissions }).map((tool) => tool.function.name);
const { actionToolName } = await import("../src/lib/action-schema.ts");
for (const [text, kind] of [
  ["帮我打开微信并读取当前页面", "device.readPage"], ["我今天手机用了多久", "sense.usage"],
  ["帮我放歌", "media.playTrack"], ["提醒我七点起床", "reminder.add"], ["网上查一下版本更新", "web.search"],
]) assert(kinds(text).includes(actionToolName(kind)), text);
assert(!kinds("帮我读当前页面", { read_phone_page: "deny" }).includes(actionToolName("device.readPage")));
assert(!kinds("午安").includes(actionToolName("device.readPage")));
const catalog = manualCatalog({}, [], []);
console.log("Discoverable built-ins:", catalog.length);
assert(catalog.every((entry) => !RETIRED_CHAT_TOOLS.has(entry.id)));
assert.deepEqual(visibleHandbookSections().map((entry) => entry.title), ["页面地图", "工具目录"]);
const voice = JSON.parse(readHandbook(catalog, { query: "语音和通话" }));
assert.equal(voice.matches, 3);
assert(voice.tools.every((tool) => tool.parameters?.properties));
const app = JSON.parse(readHandbook(catalog, { query: "应用内" }));
assert.equal(app.matches, 3);
const documents = JSON.parse(readHandbook(catalog, { query: "文档" }));
assert.equal(documents.matches, 1);
assert.equal(documents.tools[0].id, "docs.generate");
const history = Array.from({length: 65}, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "原样发送的旧对话内容".repeat(5) + i }));
const base = { model:"sonnet", messages:history, toolClassIndex:DAILY_TOOL_CLASSES, unifiedManual:true,nativeTools:true, tools:[],
  customBaseUrl:"https://openrouter.ai/api/v1",upstreamModel:"anthropic/claude-sonnet-4.6",customApiKey:"mock-no-network",
  recentSummary:"测试摘要",context:{now:"08:00"}, keepRecent:16, historyBudget:48000, historyToolTokens:budget };
const enabled = assembleMessages({...base,quoteEnabled:true,segmentEnabled:true},history);
const disabled = assembleMessages({...base,quoteEnabled:false,segmentEnabled:false},history);
assert.deepEqual(enabled.slice(0, -1), disabled.slice(0, -1));
assert(enabled.length > 16);
const hint = planPromptCache(enabled, history, "yisle-chain");
assert(hint.rolling);
assert.deepEqual(planPromptCache(disabled, history, "yisle-chain"), hint);
const requests=[];
const fake = async (_url, init) => {
  requests.push(JSON.parse(init.body));
  return new Response('data: {"choices":[{"delta":{"content":"仅用于测试"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2400,"completion_tokens":5,"prompt_tokens_details":{"cached_tokens":1800}}}\n\ndata: [DONE]\n\n',{headers:{"content-type":"text/event-stream"}});
};
const direct = makeDirectRound({...base,promptCache:hint},fake);
const result = await direct({messages:enabled,tools:defs,onDelta() {}});
assert.equal(result.usage.cached,1800);
const marker = (m) => Array.isArray(m.content) && Boolean(m.content[0]?.cache_control);
assert.equal(requests[0].messages.filter(marker).length,2);
assert(!marker(requests[0].messages.at(-1)));
assert.equal(requests[0].session_id,"yisle-chain");
assert.equal(requests[0].thinking,undefined);
assert.equal(requests[0].reasoning_effort,undefined);
const { Route } = await import("../src/routes/api/chat.ts");
const original=globalThis.fetch;
try {
  globalThis.fetch=fake;
  const res=await Route.options.server.handlers.POST({request:new Request("http://localhost/api/chat",{method:"POST",body:JSON.stringify({...base,assembledMessages:enabled,actionTools:defs,promptCache:hint})})});
  assert.equal(res.status,200);
  await res.text();
  assert.deepEqual(requests[1].messages,requests[0].messages);
} finally { globalThis.fetch=original; }
console.log("PASS: directory options, stable two breakpoints on App/server, old output settings absent, no live calls.");
