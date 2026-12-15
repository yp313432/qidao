import type { ChatMessage, Conversation } from "./types";

type Summary = Conversation["summary"];
type Ref = { chatId: string; messageId: string };
export type DailyRollover = { chainId?: string; inheritedSummary?: string; refs: Ref[] };

export function dailyCacheChain(chat: Conversation) {
  return chat.rollover?.chainId ?? chat.rollover?.refs[0]?.chatId ?? chat.id;
}

export function makeDailyRollover(source?: Conversation): DailyRollover | undefined {
  if (!source || source.incognito || source.storyId) return;
  const refs = [
    ...(source.rollover?.refs.slice(source.summary?.rolloverCovered ?? 0) ?? []),
    ...source.messages.slice(source.summary?.upToIndex ?? 0)
      .filter((m) => m.content.trim() || m.role === "user" || m.storyWritings?.length)
      .map((m) => ({ chatId: source.id, messageId: m.id })),
  ];
  const inheritedSummary = source.summary?.text ?? source.rollover?.inheritedSummary;
  if (refs.length || inheritedSummary) return { refs, inheritedSummary, chainId: dailyCacheChain(source) };
}

export function dailyRolloverView(chat: Conversation, chats: readonly Conversation[], selectedSummary: Summary | null = chat.summary, localEnd = chat.messages.length) {
  const summary = selectedSummary ?? undefined;
  const local = chat.messages.slice(0, localEnd);
  const carried: { message: ChatMessage; index: number }[] = [];
  if (!chat.rollover || chat.incognito || chat.storyId) return { messages: local, summary, carried };
  const accessible = new Map(chats.filter((c) => !c.incognito && !c.storyId && c.id !== chat.id)
    .map((c) => [c.id, new Map(c.messages.map((m) => [m.id, m]))]));
  const from = summary?.rolloverCovered ?? 0;
  chat.rollover.refs.slice(from).forEach((ref, i) => {
    const message = accessible.get(ref.chatId)?.get(ref.messageId);
    if (message) carried.push({ message, index: i + from });
  });
  const text = summary?.text ?? chat.rollover.inheritedSummary;
  return {
    carried,
    messages: [...carried.map((entry) => entry.message), ...local],
    summary: text ? { covered: 0, tokens: 0, sourceTokens: 0, updatedAt: chat.createdAt,
      ...summary, text, upToIndex: (summary?.upToIndex ?? 0) + (summary?.upToIndex ? carried.length : 0) } : undefined,
  };
}

export function rolloverSummaryIndices(chat: Conversation, carried: readonly { index: number }[], end: number) {
  const last = carried[Math.min(carried.length, end) - 1];
  return { upToIndex: Math.max(0, end - carried.length), rolloverCovered: last ? last.index + 1 : chat.summary?.rolloverCovered };
}
