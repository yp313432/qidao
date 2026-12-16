import test from "node:test";
import assert from "node:assert/strict";
import { recallMemories, clearRecallCache } from "./recall.ts";
const list = [
  "我昨晚失眠到四点",
  "开题报告交给导师了",
  "图书馆借的书要还",
  "我不喝奶茶",
  "我在医院值夜班",
  "咖啡不要放糖",
  "论文答辩顺利结束",
  "项目代号叫Orchid",
  "论文的新参考文献已找到",
].map((content, i) => ({ content, id: String(i), tags: [] as string[] }));
const find = async (query: string, items = list) =>
  (await recallMemories(query, { list: items, hybrid: true, semantic: false })).items.map(
    (i) => i.memory.id,
  );
test("daily sparse retrieval recognises phrases without broad topic substitution", async () => {
  for (const [q, id] of [
    ["又翻来覆去睡不着", "0"],
    ["今晚通宵值班", "4"],
    ["Orchid", "7"],
    ["奶茶", "3"],
    ["论文答辩怎么样", "6"],
    ["咖啡", "5"],
    ["毕业论文的引用资料", "8"],
    ["借书的地方", "2"],
    ["还记得奶茶吗？", "3"],
    ["「开题报告」", "1"],
  ]) {
    assert.deepEqual(await find(q), [id], q);
  }
  for (const q of ["还有多少电", "随便聊聊", "今天怎么样", "orch", "怎么回事"])
    assert.deepEqual(await find(q), [], q);
});
test("cached vectors respect edits, scopes, expiry, and caller-supplied matching", async () => {
  clearRecallCache();
  const m = { ...list[0] };
  assert.deepEqual(await find("睡不着", [m]), ["0"]);
  m.content = "现在想去散步";
  assert.deepEqual(await find("睡不着", [m]), []);
  const r = await recallMemories("睡不着", {
    list: [{ ...list[0], validUntil: 1 }],
    hybrid: true,
    semantic: false,
  });
  assert.equal(r.items.length, 0);
  for (const opts of [{ hybrid: false }, { hybrid: true, localHits: [] }]) {
    assert.equal(
      (await recallMemories("睡不着", { list, semantic: false, ...opts })).items.length,
      0,
    );
  }
});
test("quoted names outrank generic tags and foreign identifiers require word boundaries", async () => {
  const many = Array.from({ length: 500 }, (_, i) => ({
    id: "f" + i,
    tags: ["项目", "Orchids"],
    content: "项目记录",
  }));
  assert.equal((await find("项目「Orchid」", [...many, ...list]))[0], "7");
  assert.deepEqual(await find("Orchid", [...many, ...list]), ["7"]);
});
