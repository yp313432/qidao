import test from "node:test";
import assert from "node:assert/strict";
import { parseSummaryOutput } from "./summary.ts";
import { dailyCandidates, experienceOptions } from "./experience.ts";
import { checkOrigin, recallQuery } from "./memory-turn.ts";
import { constellations } from "../plugins/memory-universe/adapter/constellations.ts";
import { planMemoryWrite } from "./memory.ts";
import type { Conversation, Memory } from "./types";

const msg = (id: string, content: string) => ({
  id,
  role: "user" as const,
  thinking: "",
  thinkingDurationMs: 0,
  content,
  createdAt: Number(id) * 86400000,
});
const first = msg("1", "选题就定八段锦了"),
  next = msg("2", "我今天开题通过啦");
function point(
  m: typeof first,
  decision: string,
  choices: ReturnType<typeof experienceOptions> = [],
  quote = m.content,
) {
  return parseSummaryOutput(
    "回顾正文。\n【要点】\n- " +
      decision +
      "[开题] 论文进度是" +
      m.content +
      "〔原话 1：" +
      quote +
      "〕",
    true,
    [m],
    choices,
  )!.blocks[0];
}
const base = {
  id: "c",
  messages: [first, next],
  summary: {
    title: "选题",
    upToIndex: 1,
    updatedAt: 5,
    text: "摘要正文",
    blocks: [point(first, "〔经历〕")],
  },
} as Conversation;
const options = experienceOptions(base);
const chat = {
  ...base,
  summaryArchive: [base.summary!],
  summary: {
    ...base.summary!,
    title: "通过",
    upToIndex: 2,
    blocks: [point(next, "〔续记1〕", options)],
  },
};
test("summary-only, unverified and courtesy points cannot create stars", () => {
  for (const b of [
    point(first, ""),
    point(first, "〔经历〕", [], "完全编造"),
    point(msg("1", "好的好的"), "〔经历〕"),
  ]) {
    assert.equal(b.experience, null);
    assert.equal(
      constellations([], [{ ...base, summary: { ...base.summary!, blocks: [b] } }], []).memories
        .length,
      0,
    );
  }
});
test("continuation joins two ticket sources and keeps both dates despite equal summary timestamps", () => {
  assert.equal(options.length, 1);
  const stars = constellations([], [chat], []).memories;
  assert.equal(stars.length, 1);
  assert.deepEqual(
    stars[0].steps?.map((s) => [s.title, s.quote]),
    [
      ["通过", next.content],
      ["选题", first.content],
    ],
  );
  assert.equal(stars[0].steps?.length, 2);
  assert.equal(experienceOptions(chat).length, 1);
  assert.equal(dailyCandidates([chat], "other", "论文进度")[0].source?.messageId, "2");
  assert.equal(dailyCandidates([chat], "other", "论文进度").length, 1);
  assert.equal(dailyCandidates([chat], "c", "论文进度").length, 0);
  assert.equal(dailyCandidates([chat], "other", "最初怎么选的").length, 2);
});
test("same tags and out-of-bounds numbers do not join events", () => {
  for (const code of ["〔经历〕", "〔续记9〕"]) {
    const other = { ...chat, summary: { ...chat.summary, blocks: [point(next, code, options)] } };
    assert.equal(constellations([], [other], []).memories.length, 2);
  }
  assert.equal(constellations([], [chat, { ...chat, id: "other" }], []).memories.length, 2);
});
test("deleted quotes, incognito and story sources cannot supply events", () => {
  for (const c of [
    { ...chat, messages: [] },
    { ...chat, incognito: true },
    { ...chat, storyId: "s" },
  ]) {
    assert.equal(experienceOptions(c).length, 0);
    assert.equal(dailyCandidates([c], "other", "以前").length, 0);
    assert.equal(constellations([], [c], []).memories.length, 0);
    assert.equal(
      checkOrigin([c], { conversationId: "c", messageId: "1", quote: first.content }),
      false,
    );
  }
});
const memory = {
  id: "scene",
  status: "active",
  content: "我为她高兴",
  createdAt: 1,
  updatedAt: 1,
  links: [],
  tags: [],
  strength: 1,
  confidence: 1,
  kind: "preference",
  recallCount: 0,
  perspective: "scene",
  origin: { conversationId: "c", messageId: "2", quote: next.content },
} as Memory;
test("a grounded scene keeps the event trail without an extra star", () => {
  const stars = constellations([memory], [chat], []).memories;
  assert.equal(stars.length, 1);
  assert.equal(stars[0].category, "scene");
  assert.equal(stars[0].steps?.length, 2);
});
test("clear opposite, addition, temporary exception and short acknowledgements", () => {
  const old = { ...memory, perspective: "fact" as const, content: "我爱喝红茶" };
  assert.equal(planMemoryWrite([old], { content: "我不再爱喝红茶了" }).previous, old);
  for (const content of ["我今天不爱喝红茶", "我也爱喝绿茶", "我不爱喝红茶吗？"])
    assert.deepEqual(planMemoryWrite([old], { content }), {});
  assert.equal(recallQuery("嗯嗯", ["嗯嗯", "论文"]), "");
  assert.equal(recallQuery("早餐吃什么", ["早餐吃什么", "论文"]), "早餐吃什么");
  assert.match(recallQuery("后来呢", ["后来呢", "论文"]), /论文/);
});

test("an earlier scene anchors later progress and deleted corrections do not revive old status", () => {
  const scene = {
    ...memory,
    origin: { conversationId: "c", messageId: "1", quote: first.content },
  };
  const stars = constellations([scene], [chat], []).memories;
  assert.equal(stars.length, 1);
  assert.equal(stars[0].steps?.length, 2);
  assert.equal(dailyCandidates([{ ...chat, messages: [first] }], "other", "进度").length, 0);
  assert.equal(options[0].key.includes(first.content), false);
  assert.match(experienceOptions(chat)[0].text, /通过/);
});
