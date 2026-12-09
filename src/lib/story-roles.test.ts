import assert from "node:assert/strict";
import { test } from "node:test";
import { migrateStoryWorldBooks, resourcesAfterStoryDeletion, storyCast, storyInstruction, storyPlayer } from "./story.ts";
import type { Story, StoryRole } from "./types.ts";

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
});
