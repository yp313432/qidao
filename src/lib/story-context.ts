import type { Conversation, Story, StoryRole } from "./types";

export type StoryContextFilter = (text: string, attribution?: string) => boolean;

/** Keep whole scenes shared with any selected lead. An unnamed passage can use its source as evidence. */
export function storyContextFilter(cast: StoryRole[], selected: StoryRole[], allowUnattributed: boolean): StoryContextFilter {
  const selectedIds = new Set(selected.map((role) => role.id));
  const names = cast.map((role) => ({
    name: role.name.trim().toLowerCase(), selected: selectedIds.has(role.id),
  })).filter((role) => role.name).sort((a, b) => b.name.length - a.name.length);
  if (!names.some((role) => !role.selected)) return () => true;
  const choices = names.map(({ name }) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return /[a-z0-9]/.test(name) && /^[\x00-\x7f]+$/.test(name)
      ? `(?<![a-z0-9_])${escaped}(?![a-z0-9_])` : escaped;
  });
  const matcher = new RegExp(choices.join("|"), "gu");
  const allowed = new Set(names.filter((role) => role.selected).map((role) => role.name));
  return (text, attribution) => {
    const direct = [...text.toLowerCase().matchAll(matcher)];
    const mentions = direct.length || !attribution ? direct : [...attribution.toLowerCase().matchAll(matcher)];
    return mentions.length ? mentions.some(([name]) => allowed.has(name)) : allowUnattributed;
  };
}

export function storySummaryPassages(text: string, include: StoryContextFilter): string[] {
  return text.split(/(?:\r?\n)[ \t]*(?:\r?\n)+/u).map((part) => part.trim())
    .filter((part) => part && include(part));
}

export function inheritedStoryMemories(
  memories: Story["memories"], source: Conversation, chapters: Conversation[], include: StoryContextFilter,
) {
  const sourceChapter = source.chapter ?? 1;
  const throughSource = chapters.filter((chapter) => (chapter.chapter ?? 1) <= sourceChapter);
  const messages = new Map(throughSource.flatMap((chapter) => chapter.messages.map((message) => [message.id, message] as const)));
  const nextChapter = chapters.filter((chapter) => (chapter.chapter ?? 1) > sourceChapter)
    .reduce((earliest, chapter) => Math.min(earliest, chapter.createdAt), Infinity);
  return memories.filter((memory) => {
    if (memory.status !== "active" || memory.storyWindowId !== source.storyWindow?.id) return false;
    if (!memory.source) return memory.createdAt < nextChapter && include(memory.content);
    const message = messages.get(memory.source);
    return message && !message.requestError && include(memory.content, message.content);
  });
}
