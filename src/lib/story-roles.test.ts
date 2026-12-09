import assert from "node:assert/strict";
import { test } from "node:test";
import { inheritedStoryMemories, storyContextFilter } from "./story-context.ts";
import { makeContinuation, migrateStoryWorldBooks, resourcesAfterStoryDeletion, storyCast, storyInstruction, storyPlayer, storyResponse } from "./story.ts";
import type { Conversation, Story, StoryRole } from "./types.ts";

function role(id: string, name = id): StoryRole {
  return { id, name, background: "背景-" + name, personality: "", voice: "语气-" + name, goal: "" };
}

function story(id: string, roleId: string, books: string[] = []): Story {
  return { id, title: id, roleId, player: { name: "玩家-" + id, background: "", relationship: "" }, opening: "",
    perspective: "first", supportingCast: false, readGlobalMemory: false, worldEntries: [], memories: [],
    worldSelection: books.map((bookId) => ({ bookId })) };
}

test("deleting a story keeps cards and world books still used by another story", () => {
  const a = { ...story("a", "a-only", ["a-book", "shared-book"]), roleIds: ["a-only", "shared"], playerRoleId: "a-player" };
  const b = { ...story("b", "b-only", ["shared-book"]), playerRoleId: "shared" };
  const cards = ["a-only", "b-only", "shared", "a-player", "unused"].map((id) => role(id));
  const books = ["a-book", "b-book", "shared-book", "public-story-a"].map((id) => ({ id, title: id, entries: [] }));
  const result = resourcesAfterStoryDeletion(a, [b], cards, books);
  assert.deepEqual(result.storyRoles.map((item) => item.id), ["b-only", "shared", "unused"]);
  assert.deepEqual(result.storyWorldBooks.map((item) => item.id), ["b-book", "shared-book"]);
});

test("legacy player becomes a reusable card and old owned world books do not resurface", () => {
  const original = story("a", "main");
  const first = migrateStoryWorldBooks([original], [role("main"), role("old-deleted")],
    [{ id: "public-story-deleted", title: "旧剧本", entries: [] }]);
  const second = migrateStoryWorldBooks(first.stories, first.storyRoles, first.storyWorldBooks);
  assert.deepEqual(second, first);
  assert.equal(first.storyRoles.length, 3);
  assert.equal(first.storyRoles.find((card) => card.id === "old-deleted")?.hiddenFromPicker, true);
  assert.equal(storyPlayer(first.stories[0], first.storyRoles).name, original.player.name);
  assert.equal(first.storyWorldBooks.length, 0);
});

test("multiple leads get separate profiles and speaker labels, and the player is identified separately", () => {
  const original = { ...story("故事", "primary"), roleIds: ["primary", "second", "primary"], playerRoleId: "own" };
  const cards = [role("primary", "闻舟"), role("second", "林夏"), role("own", "澄雨")];
  const cast = storyCast(original, cards);
  assert.deepEqual(cast.map(({ name }) => name), ["闻舟", "林夏"]);
  const prompt = storyInstruction(original, cast, storyPlayer(original, cards));
  assert.match(prompt, /AI 主角：闻舟、林夏。用户扮演 澄雨/);
  assert.match(prompt, /【闻舟】[\s\S]*语气-闻舟[\s\S]*【林夏】[\s\S]*语气-林夏/);
  assert.match(prompt, /每段台词开头写实际说话者/);
  assert.match(prompt, /用户决定自己的行动、台词和内心/);
  assert.doesNotMatch(prompt, /旁白：/);
});

function chapter(id: string, number: number, messages: Array<[string, "user" | "assistant", string]>): Conversation {
  return {
    id, title: id, storyId: "海风", chapter: number, createdAt: number * 10, updatedAt: number * 10 + 1,
    messages: messages.map(([id, role, content]) => ({
      id, role, content, createdAt: number * 10, thinking: "", thinkingDurationMs: 0,
    })),
    pinned: false, incognito: false,
  };
}

test("a branch keeps whole scenes and summary blocks with a selected lead, including shared scenes", () => {
  const cast = [role("wen", "闻舟"), role("lin", "林夏"), role("shen", "沈玥")];
  const include = storyContextFilter(cast, [cast[0]], false);
  const earlier = chapter("开头", 1, []);
  earlier.summary = { text: "备用摘要", upToIndex: 0, covered: 0, tokens: 0, sourceTokens: 0, updatedAt: 10,
    blocks: [{ text: "闻舟和沈玥找到了旧钥匙。" }, { text: "林夏独自走进暗室。" }] };
  const current = chapter("岔路", 2, [
    ["u", "user", "我跟着进屋。"],
    ["a", "assistant", "闻舟走到壁炉前。\n沈玥递给他一本手记。"],
    ["b", "assistant", "林夏独自打开暗门。"],
  ]);
  const result = makeContinuation(current, 16, { include, previousChapters: [earlier] });
  assert.equal(result?.summary, "闻舟和沈玥找到了旧钥匙。");
  assert.deepEqual(result?.recent, ["用户：我跟着进屋。\n对话角色：闻舟走到壁炉前。\n沈玥递给他一本手记。"]);
  assert.match(makeContinuation(current, 16)?.recent.join("\n") ?? "", /林夏独自打开暗门/);
});

test("a branch can identify old unnamed summaries by a verified source or role tag", () => {
  const cast = [role("wen", "闻舟"), role("lin", "林夏"), role("shen", "沈玥")];
  const include = storyContextFilter(cast, [cast[0]], false);
  const current = chapter("岔路", 1, [
    ["a", "assistant", "闻舟和沈玥约好在塔楼碰头。"],
    ["b", "assistant", "林夏已经到了镇外。"],
  ]);
  current.summary = { text: "备用摘要", upToIndex: 2, covered: 2, tokens: 0, sourceTokens: 0, updatedAt: 10,
    blocks: [
      { text: "两人定了会合地点。", source: { messageId: "a", quote: "在塔楼碰头" } },
      { text: "自行离开镇子。", source: { messageId: "b", quote: "已经到了镇外" } },
      { text: "没有匹配到原文的旧摘要。", source: { messageId: "a", quote: "不在原文中的话" } },
      { text: "沈玥帮忙保管手记。", tags: ["闻舟"] },
    ] };
  assert.equal(makeContinuation(current, 16, { include, previousChapters: [] })?.summary,
    "【场景角色：闻舟、沈玥】\n两人定了会合地点。\n\n【场景角色：沈玥、闻舟】\n沈玥帮忙保管手记。");
});

test("a branch keeps the player's private turns and shared scenes, then switches to the new cast", () => {
  const cast = [role("wen", "闻舟"), role("lin", "林夏"), role("shen", "沈玥")];
  const include = storyContextFilter(cast, [cast[0]], false);
  const current = chapter("岔路", 1, [
    ["u1", "user", "闻舟，我想跟你单独聊。"],
    ["a1", "assistant", "他把门关上。"],
    ["u2", "user", "我把那句私下的约定告诉你。"],
    ["a2", "assistant", "他答应守口如瓶。"],
    ["a3", "assistant", "闻舟后来独自在阁楼等了一夜。"],
    ["a4", "assistant", "闻舟和沈玥清点了暗格里的信。"],
    ["u3", "user", "林夏，你那边怎么样？"],
    ["a5", "assistant", "她发现一把银钥匙。"],
    ["u4", "user", "别让他们知道。"],
    ["a6", "assistant", "她决定藏在枕头底下。"],
  ]);
  current.summary = { text: "两人关上门私下说话。", fromIndex: 0, upToIndex: 2, covered: 2, tokens: 15, sourceTokens: 20, updatedAt: 10 };
  const result = makeContinuation(current, 16, { include, previousChapters: [] });
  assert.match(result?.summary ?? "", /闻舟[^\n]*\n两人关上门私下说话/);
  const recent = result?.recent.join("\n") ?? "";
  assert.match(recent, /闻舟[^\n]*\n用户：我把那句私下的约定告诉你。\n对话角色：他答应守口如瓶/);
  assert.match(recent, /闻舟后来独自/);
  assert.match(recent, /闻舟和沈玥/);
  assert.doesNotMatch(recent, /银钥匙|枕头|别让他们知道/);

  const slots = [
    { id: "private", source: "a2", content: "答应守口如瓶。" },
    { id: "excluded", source: "a6", content: "约好藏在枕头下。" },
  ].map((memory): Story["memories"][number] => ({
    ...memory, kind: "timeline", confidence: 1, strength: 1, status: "active", tags: [], links: [],
    recallCount: 0, createdAt: 10, updatedAt: 10,
  }));
  assert.deepEqual(inheritedStoryMemories(slots, current, [current], include).map(({ id, tags }) => ({ id, tags })),
    [{ id: "private", tags: ["闻舟"] }]);
});

test("forked memories keep shared facts and skip unrelated and later memories", () => {
  const cast = [role("wen", "闻舟"), role("lin", "林夏")];
  const include = storyContextFilter(cast, [cast[0]], false);
  const current = chapter("岔路", 1, [["a", "assistant", "闻舟和林夏把手记藏在墙中。"]]);
  const future = chapter("后续", 2, [["b", "assistant", "闻舟回乡。"]]);
  function memory(id: string, content: string, source?: string): Story["memories"][number] {
    return { id, content, source, kind: "timeline", confidence: 1, strength: 1,
      status: "active", tags: [], links: [], recallCount: 0, createdAt: 12, updatedAt: 12 };
  }
  const records = [memory("mixed", "闻舟与林夏曾共用一本手记"), memory("named", "林夏独自开门", "a"),
    memory("inferred", "手记在墙中", "a"), memory("future", "闻舟回乡", "b"), memory("unknown", "一件未归属的事")];
  assert.deepEqual(inheritedStoryMemories(records, current, [current, future], include).map((item) => item.id), ["mixed", "inferred"]);
});

test("windows use their own cast and can start without the original opening", () => {
  const original = { ...story("海风", "wen"), opening: "旧开场", roleIds: ["wen", "lin"] };
  const cast = [role("wen", "闻舟"), role("lin", "林夏")];
  const window = { id: "fork", title: "分支", start: "branch", opening: "改在车站见面", roleIds: ["lin"] } as const;
  const branch = { ...window, roleIds: [...window.roleIds] };
  const prompt = storyInstruction(original, storyCast(original, cast, branch), storyPlayer(original, cast), branch);
  assert.match(prompt, /AI 主角：林夏/);
  assert.match(prompt, /改在车站见面/);
  assert.doesNotMatch(prompt, /闻舟|旧开场/);
  assert.deepEqual(storyCast(original, cast).map((item) => item.id), ["wen", "lin"]);
});

test("the generated narrator label is removed without editing character speech or code", () => {
  const text = "旁白：雨停了。\n\n闻舟：走吧。\n\n**旁白：** 门开了。\n\n```text\n旁白：示例\n```";
  assert.equal(storyResponse(text).text, "雨停了。\n\n闻舟：走吧。\n\n门开了。\n\n```text\n旁白：示例\n```");
});
