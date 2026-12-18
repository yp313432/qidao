import { test } from "node:test";
import assert from "node:assert/strict";
import { memorySearchArgs, memorySearchPreview } from "./external-memory.ts";

const schema = { properties: {
  query: { type: "string" },
  limit: { type: "integer", minimum: 1, maximum: 100 },
  maxChars: { type: "integer", minimum: 40, maximum: 4000 },
} };

test("only recognized external memory searches receive bounded preview arguments", () => {
  const original = { query: "上次的计划", offset: 20, limit: 100, maxChars: 4000 };
  assert.deepEqual(memorySearchArgs("memory_search", schema, original), { ...original, limit: 5, maxChars: 280 });
  assert.equal(original.limit, 100);
  assert.deepEqual(memorySearchArgs("MEMORY_SEARCH", schema, { query: "小猫", limit: 2, maxChars: 80 }),
    { query: "小猫", limit: 2, maxChars: 80 });
  assert.deepEqual(memorySearchArgs("memory_search", schema, { query: "小猫" }), { query: "小猫", limit: 5, maxChars: 280 });
  assert.equal(memorySearchArgs("memory_list", schema, original), undefined);
  assert.equal(memorySearchArgs("memory_add", schema, original), undefined);
  assert.equal(memorySearchArgs("memory_search", { properties: { query: { type: "string" } } }, original), undefined);
});

test("large pages preserve valid JSON, IDs, source, page accounting and truncation", () => {
  const entries = Array.from({ length: 20 }, (_, i) => ({
    id: `id-${i + 20}`, type: "project", content: "🧠详细内容".repeat(1500),
    source: "示例来源", createdAt: 1, truncated: i === 0,
  }));
  const encoded = memorySearchPreview({ total: 200, offset: 20, memories: entries });
  assert.ok(encoded && encoded.length < 8000);
  const page = JSON.parse(encoded);
  assert.deepEqual([page.total, page.received, page.count, page.nextOffset], [200, 20, 5, 25]);
  assert.deepEqual(page.memories.map(({ id }: { id: string }) => id), entries.slice(0, 5).map(({ id }) => id));
  assert.ok(page.memories.every((item: { truncated: boolean; source: string }) => item.truncated && item.source === "示例来源"));
  assert.equal(memorySearchPreview({ result: "unrelated format" }), undefined);
  assert.equal(JSON.parse(memorySearchPreview({ total: 0, offset: 0, memories: [] })!).count, 0);
});
