import test from "node:test";
import assert from "node:assert/strict";
import { planImport, exportRecords } from "./memory-transfer.ts";
let n = 0;
const id = () => "m" + ++n;
test("text imports preserve current preferences, skip duplicate lines and opposite facts", () => {
  const old = planImport("她喜欢喝茶。", "a.txt", [], id).items;
  const r = planImport("# 记忆\n- 她喜欢喝茶\n- 她不喜欢喝茶\n- 日落\n- 日落。", "a.md", old, id);
  assert.equal(r.duplicates, 2);
  assert.deepEqual(r.conflicts, ["她不喜欢喝茶"]);
  assert.deepEqual(
    r.items.map((m) => m.content),
    ["日落"],
  );
  assert.equal(old.length, 1);
});
test("round trip regenerates ids, preserves links, removes untrusted references", () => {
  const list = planImport(
    JSON.stringify({
      memories: [
        { id: "x", text: "散步", links: ["y", "missing"], tags: ["约定"], createdAt: "2024-01-01" },
        { id: "y", memory: "书店" },
        { content: "秘密", status: "archived" },
        { content: "剧本", storyId: "s" },
        { role: "assistant", content: "这是聊天记录" },
      ],
    }),
    "a.json",
    [],
    id,
  );
  assert.equal(list.skipped, 3);
  const [a, b] = planImport(exportRecords(list.items), "b.json", [], id).items;
  assert.notEqual(a.id, list.items[0].id);
  assert.deepEqual(a.links, [b.id]);
  assert.equal(a.createdAt, Date.parse("2024-01-01"));
  assert.deepEqual(a.tags, ["约定"]);
  assert.throws(() => planImport('{"app":{}}', "a.json", [], id));
});
