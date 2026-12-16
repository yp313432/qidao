import { isLive } from "./memory.ts";
import { omitFileBlocks } from "./file-blocks.ts";
import type { Conversation, Story, StoryRole } from "./types";

export type StoryContextFilter = {
  (text: string, attribution?: string): boolean;
  characters: (text: string) => string[];
};

/** Keep whole scenes shared with any selected lead. An unnamed passage can use its source as evidence. */
export function storyContextFilter(cast: StoryRole[], selected: StoryRole[], allowUnattributed: boolean): StoryContextFilter {
  const selectedIds = new Set(selected.map((role) => role.id));
  const names = cast.map((role) => ({
    name: role.name.trim(), selected: selectedIds.has(role.id),
  })).filter((role) => role.name).sort((a, b) => b.name.length - a.name.length);
  const byName = new Map(names.map((role) => [role.name.toLowerCase(), role.name]));
  const choices = [...byName.keys()].map((name) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return /[a-z0-9]/.test(name) && /^[\x00-\x7f]+$/.test(name)
      ? `(?<![a-z0-9_])${escaped}(?![a-z0-9_])` : escaped;
  });
  const matcher = choices.length ? new RegExp(choices.join("|"), "gu") : undefined;
  const characters = (text: string) => matcher
    ? [...new Set(Array.from(text.toLowerCase().matchAll(matcher), ([name]) => byName.get(name) ?? name))] : [];
  const allowed = new Set(names.filter((role) => role.selected).map((role) => role.name));
  const include = (text: string, attribution?: string) => {
    const direct = characters(text);
    const mentions = direct.length || !attribution ? direct : characters(attribution);
    return mentions.length ? mentions.some((name) => allowed.has(name)) : allowUnattributed;
  };
  return Object.assign(names.every((role) => role.selected) ? () => true : include, { characters });
}

export function storySummaryPassages(text: string, include: StoryContextFilter, attribution?: string): string[] {
  return text.split(/(?:\r?\n)[ \t]*(?:\r?\n)+/u).map((part) => part.trim())
    .filter((part) => part && include(part, attribution));
}

type StoryMessage = Conversation["messages"][number];

export function storyMessageText(message: StoryMessage) {
  return [message.content, ...(message.storyWritings ?? []).map((note) =>
    `【${note.kind === "diary" ? "日记" : "信件"} · ${note.author} · ${note.title}】\n${note.body}`)].filter(Boolean).join("\n\n");
}

/** Unnamed replies can still belong to an ongoing scene after the latest explicit cast. */
export function storyDialogueTurns(messages: StoryMessage[], include: StoryContextFilter, singleSpeaker?: string) {
  const turns: { start: number; end: number; messages: StoryMessage[]; characters: string[] }[] = [];
  const isDialogue = (message?: StoryMessage) => message && !message.requestError
    && (message.role === "user" || message.role === "assistant");
  const sceneBreak = /^(?: {0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$|[ \t]*(?:【场景切换】|场景切换[：:]))/gmu;
  const defaults = singleSpeaker ? [singleSpeaker] : [];
  let characters = defaults;
  for (let start = 0; start < messages.length; start++) {
    const message = messages[start];
    if (!isDialogue(message)) continue;
    const next = messages[start + 1];
    const pair = message.role === "user" && next?.role === "assistant" && isDialogue(next);
    const group = pair ? [message, next] : [message];
    const body = group.map((item) => omitFileBlocks(storyMessageText(item))).join("\n");
    const named = include.characters(body);
    const boundary = [...body.matchAll(sceneBreak)].at(-1);
    if (boundary) {
      const after = include.characters(body.slice(boundary.index + boundary[0].length));
      characters = after.length ? after : defaults;
    } else if (named.length) characters = named;
    turns.push({ start, end: start + group.length, messages: group, characters: named.length ? named : characters });
    if (pair) start++;
  }
  return turns;
}

export function storyDialogueSources(turns: ReturnType<typeof storyDialogueTurns>) {
  return new Map(turns.flatMap(({ messages, characters }) => messages.map((message) => [message.id, { message, characters }] as const)));
}

export function storySummaryCharacters(turns: ReturnType<typeof storyDialogueTurns>, start: number, end: number) {
  const covered = turns.filter((turn) => turn.start < end && turn.end > start);
  const first = covered[0]?.characters ?? [];
  return first.length && covered.every(({ characters }) =>
    characters.length === first.length && first.every((name) => characters.includes(name))) ? first : [];
}

export function inheritedStoryMemories(
  memories: Story["memories"], source: Conversation, chapters: Conversation[], include: StoryContextFilter, singleSpeaker?: string,
) {
  const sourceChapter = source.chapter ?? 1;
  const throughSource = chapters.filter((chapter) => (chapter.chapter ?? 1) <= sourceChapter);
  const messages = new Map(throughSource.flatMap((chapter) => [...storyDialogueSources(storyDialogueTurns(chapter.messages, include, singleSpeaker))]));
  const nextChapter = chapters.filter((chapter) => (chapter.chapter ?? 1) > sourceChapter)
    .reduce((earliest, chapter) => Math.min(earliest, chapter.createdAt), Infinity);
  return memories.flatMap((memory) => {
    if (!isLive(memory) || memory.storyWindowId !== source.storyWindow?.id) return [];
    const tags = memory.tags ?? [];
    const text = [memory.content, ...tags].join("\n");
    if (!memory.source) return memory.createdAt < nextChapter && include(text) ? [memory] : [];
    const origin = messages.get(memory.source);
    if (!origin || !include(text, origin.characters.join("\n"))) return [];
    if (include.characters(text).length || !origin.characters.length) return [memory];
    return [{ ...memory, tags: [...new Set([...tags, ...origin.characters])] }];
  });
}
