// Exercise real prompt assembly; only the unused native HTTP bridge is substituted.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve, dirname } from "node:path";
const root = fileURLToPath(new URL("..", import.meta.url));
registerHooks({ resolve(specifier, context, next) {
  if (/native-http(?:\.ts)?$/.test(specifier)) return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent("export const isNativeHttpPlatform=()=>false;export const getNativeHttp=async()=>null;") };
  if (specifier.startsWith("@/") || specifier.startsWith(".")) {
    const base = specifier.startsWith("@/") ? resolve(root, "src", specifier.slice(2)) : resolve(dirname(fileURLToPath(context.parentURL)), specifier);
    const path = [base, base + ".ts", base + ".tsx"].find(existsSync);
    if (path) return { shortCircuit: true, url: pathToFileURL(path).href };
  }
  return next(specifier, context);
} });
const { assembleMessages, systemPrompt, systemPromptSections } = await import("../src/lib/prompt.ts");
const { measureRequest } = await import("../src/lib/request-accounting.ts");
const { actionToolsFor } = await import("../src/lib/action-schema.ts");
const schema = { type: "object", properties: { query: { type: "string", description: "仅在检索后提供的参数说明".repeat(1000) } }, required: ["query"] };
const req = { model: "sonnet", name: "yan", style: "default", discoverExternal: true, nativeTools: true,
  tools: [{ kind: "mcp", name: "GitHub", tools: [{ name: "search_repositories", description: "查仓库", inputSchema: schema }] }],
  skills: [{ id: "s", name: "写信", description: "写一封信", enabled: true, files: [{ path: "SKILL.md", data: "隐藏的完整技能正文", encoding: "utf8" }], source: "local", importedAt: 0 }], permissions: {} };
test("both prompt protocols include discovery instructions without full schemas or skill bodies", () => {
  for (const nativeTools of [true, false]) {
    const request = { ...req, nativeTools };
    const messages = assembleMessages(request, [{ role: "user", content: "吃过饭了" }]);
    assert.match(messages[0].content, /【外部能力目录】/);
    assert.match(messages[0].content, nativeTools ? /tool_search/ : /"kind":"tool.search"/);
    assert.doesNotMatch(messages[0].content, /仅在检索后提供的参数说明|隐藏的完整技能正文|search_repositories/);
    const measurement = measureRequest(messages, nativeTools ? actionToolsFor(["tool.search", "tool.call"]) : null, { sections: systemPromptSections(request) });
    assert.equal(measurement.sections.reduce((sum, section) => sum + section.tokens, 0), measurement.system);
  }
});
test("unrelated schema changes and clock updates preserve the fixed system prefix", () => {
  assert.equal(systemPrompt(req), systemPrompt({ ...req, context: { now: "以后" }, tools: [{ ...req.tools[0], tools: [{ ...req.tools[0].tools[0], inputSchema: { type: "object", properties: { anything: { type: "number" } } } }] }] }));
  const denied = systemPrompt({ ...req, permissions: { mcp_tools: "deny" } });
  assert.doesNotMatch(denied, /GitHub|Skills：写信/);
});

const { actionFeedback } = await import("../src/lib/prompt.ts");
const { manualCatalog, readHandbook, resolveManualCall } = await import("../src/lib/tool-manual.ts");
test("everyday guidance finds and invokes MCP and HTTP via the real yisle facade", () => {
  const tools = [
    { kind: "mcp", name: "外接记忆", tools: [{ name: "memory_search", description: "搜索旧记忆", inputSchema: { type: "object", properties: { query: { type: "string" } } } }] },
    { kind: "http", name: "weather_lookup", description: "查天气", params: ["city"] },
  ];
  for (const nativeTools of [true, false]) {
    const prompt = systemPrompt({ ...req, discoverExternal: false, unifiedManual: true, nativeTools });
    assert.match(prompt, /客户端负责替你执行/);
    assert.match(prompt, /外接 MCP 或自配 HTTP/);
    assert.match(prompt, nativeTools ? /yisle\(\{"query"/ : /tool\.search/);
    assert.match(prompt, /初次连接不自动扫库/);
  }
  const catalog = manualCatalog({}, tools, []);
  for (const [tool, route, arg] of [
    ["memory_search", "tool_call", { query: "之前的计划" }],
    ["weather_lookup", "http_call", { city: "北京" }],
  ]) {
    const hit = JSON.parse(readHandbook(catalog, { query: tool })).tools.find((entry) => entry.name === tool);
    assert.ok(hit);
    const params = hit.invoke.params;
    const call = resolveManualCall({ id: "sample", name: hit.invoke.name,
      args: JSON.stringify({ ...params, args: { ...params.args, args: arg } }) });
    assert.equal(call.name, route);
    assert.deepEqual(JSON.parse(call.args).args, arg);
  }
});

test("next user turn retains external action status without the old payload", () => {
  const now = Date.now();
  const receipts = actionFeedback([
    { title: "调用外部工具「memory_search」", result: "allowed", message: "调用「memory_search」的结果：旧记忆正文", at: now },
    { title: "调用你配的 HTTP 工具「weather」", result: "allowed", message: "调用「weather」失败（HTTP 503）" + "不回放原文".repeat(50), at: now },
    { title: "读一个网页：https://example.com/", result: "denied", message: "未授权正文", at: now },
    { title: "设提醒", result: "allowed", message: "明天下午提醒", at: now },
  ], 0, now).join("\n");
  assert.match(receipts, /MCP 工具 → 已执行/);
  assert.match(receipts, /自配 HTTP 工具 → 未成功/);
  assert.match(receipts, /网页工具 → 用户拒绝/);
  assert.match(receipts, /明天下午提醒/);
  assert.doesNotMatch(receipts, /旧记忆正文|不回放原文|未授权正文|example\.com/);
});
