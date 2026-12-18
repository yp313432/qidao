// Run the real action switch. Device services and MCP transport are boundaries, not the discovery implementation.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = fileURLToPath(new URL("..", import.meta.url));
const fixture = globalThis.__qidaoDiscoveryActionFixture = { calls: [], state: {} };
const imports = new Map();
const code = readFileSync(resolve(root, "src/lib/actions.ts"), "utf8");
for (const match of code.matchAll(/^import\s+(?!type\s)\{([^}]+)\}\s+from\s+["']([^"']+)["']/gm)) {
  imports.set(match[2], match[1].split(",").map((name) => name.trim()).filter((name) => name && !name.startsWith("type ")).map((name) => name.split(/\s+as\s+/)[0]));
}
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "@/lib/store") return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent("export const useApp={getState:()=>globalThis.__qidaoDiscoveryActionFixture.state};") };
  if (context.parentURL?.endsWith("/actions.ts") && imports.has(specifier) && !["@/lib/prompt", "@/lib/tool-discovery", "@/lib/tool-directory", "./external-memory", "./memory-turn.ts"].includes(specifier)) {
    const source = specifier === "@/lib/mcp"
      ? "export const callTool=async(server,tool,args)=>{globalThis.__qidaoDiscoveryActionFixture.calls.push({server:server.name,tool,args});return{ok:true,text:'真实传输边界结果',data:globalThis.__qidaoDiscoveryActionFixture.data};};"
      : imports.get(specifier).map((name) => `export const ${name}=()=>{};`).join("\n");
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(source) };
  }
  if (/native-http(?:\.ts)?$/.test(specifier)) return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent("export const isNativeHttpPlatform=()=>false;export const getNativeHttp=async()=>null;") };
  if (specifier.startsWith("@/") || specifier.startsWith(".")) {
    const base = specifier.startsWith("@/") ? resolve(root, "src", specifier.slice(2)) : resolve(dirname(fileURLToPath(context.parentURL)), specifier);
    const path = [base, base + ".ts", base + ".tsx"].find(existsSync);
    if (path) return { shortCircuit: true, url: pathToFileURL(path).href };
  }
  return next(specifier, context);
} });
const { runAction } = await import("../src/lib/actions.ts");
const ctx = { navigate() { throw Error("discovery must not navigate"); } };
const schema = { type: "object", properties: { query: { type: "string" } }, required: ["query"] };
function setup() {
  fixture.calls = [];
  fixture.data = undefined;
  const mcp = [{ id: "one", name: "GitHub", enabled: true, tools: [{ name: "search", description: "查仓库", inputSchema: schema }] }];
  fixture.state = { mcp, httpTools: [], skills: [], settings: { permissions: {} }, enabledTools: () => mcp.filter((server) => server.enabled) };
}
test("local action returns the real catalog and original schema without executing a network tool", async () => {
  setup();
  const result = JSON.parse(await runAction({ kind: "tool.search", query: "GitHub" }, ctx));
  assert.equal(result.tools[0].call.server, "GitHub"); assert.deepEqual(result.tools[0].parameters, schema);
  assert.equal(fixture.calls.length, 0);
  await runAction({ ...result.tools[0].call, args: { query: "qidao" } }, ctx);
  assert.deepEqual(fixture.calls, [{ server: "GitHub", tool: "search", args: { query: "qidao" } }]);
});
test("denied capabilities disappear from discovery; a removed named server never routes to another server", async () => {
  setup(); fixture.state.settings.permissions.mcp_tools = "deny";
  assert.equal(JSON.parse(await runAction({ kind: "tool.search", query: "GitHub" }, ctx)).matches, 0);
  fixture.state.settings.permissions = {};
  fixture.state.mcp[0].enabled = false;
  fixture.state.mcp.push({ id: "two", name: "Other", enabled: true, tools: [{ name: "search", inputSchema: schema }] });
  const result = await runAction({ kind: "tool.call", server: "GitHub", tool: "search", args: {} }, ctx);
  assert.match(result, /没找到/); assert.equal(fixture.calls.length, 0);
});

test("external memory through the actual MCP action only sends a bounded search and preserves IDs", async () => {
  setup();
  fixture.state.mcp[0].tools = [{ name: "memory_search", description: "搜索旧记忆",
    inputSchema: { properties: { query: { type: "string" }, limit: { type: "integer" }, maxChars: { type: "integer" } } } }];
  fixture.data = { total: 40, offset: 0, memories: Array.from({ length: 8 }, (_, i) =>
    ({ id: `preview-id-${i}`, content: "假数据，长正文".repeat(1000) })) };
  const found = JSON.parse(await runAction({ kind: "tool.search", query: "memory_search" }, ctx));
  assert.equal(fixture.calls.length, 0);
  const result = await runAction({ ...found.tools[0].call, args: { query: "之前说过什么", limit: 40 } }, ctx);
  assert.deepEqual(fixture.calls, [{ server: "GitHub", tool: "memory_search", args: { query: "之前说过什么", limit: 5, maxChars: 280 } }]);
  const page = JSON.parse(result.split("\n")[1]);
  assert.deepEqual([page.total, page.received, page.count, page.nextOffset], [40, 8, 5, 5]);
  assert.equal(page.memories[4].id, "preview-id-4");
  assert.ok(page.memories[4].truncated);
});
