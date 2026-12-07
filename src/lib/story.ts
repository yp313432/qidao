import type { Conversation, Story, StoryRole, StoryWorldBook, StoryWriting } from "./types";

export function activeStory(state: { conversations: Conversation[]; activeId: string | null; stories: Story[] }) {
  const id = state.conversations.find((chat) => chat.id === state.activeId)?.storyId;
  return state.stories.find((story) => story.id === id);
}

export function inConversationScope(chat: Conversation, storyId?: string) {
  return !chat.incognito && chat.storyId === storyId;
}

export function inStoryWindow(chat: Conversation, storyId: string, windowId?: string) {
  return inConversationScope(chat, storyId) && chat.storyWindow?.id === windowId;
}

export function latestStoryChapter(chats: Conversation[]) {
  return chats.reduce<Conversation | undefined>((latest, chat) =>
    !latest || (chat.chapter ?? 0) > (latest.chapter ?? 0) ? chat : latest, undefined);
}

function hasNamedChapter(chat: Conversation) {
  return chat.title.trim() && !/^第\s*\d+\s*章$/u.test(chat.title.trim());
}

export function storyWindowName(chats: Conversation[]) {
  const named = latestStoryChapter(chats.filter((chat) => chat.storyWindowTitle?.trim()));
  const legacy = latestStoryChapter(chats.filter(hasNamedChapter));
  return named?.storyWindowTitle?.trim() || legacy?.title.trim() || latestStoryChapter(chats)?.storyWindow?.title || "主线";
}

export function storyWorldEntries(story: Story, books: StoryWorldBook[]) {
  return [...story.worldEntries, ...(story.worldSelection ?? []).flatMap(({ bookId, entryIds }) => {
    const entries = books.find((book) => book.id === bookId)?.entries ?? [];
    return entryIds === undefined ? entries : entries.filter((entry) => entryIds.includes(entry.id));
  })];
}

export function migrateStoryWorldBooks(stories: Story[], roles: StoryRole[], books: StoryWorldBook[]) {
  const migrated = stories.map((story) => ({
    ...story, worldEntries: [...(story.worldEntries ?? [])], worldSelection: [...(story.worldSelection ?? [])],
  }));
  const storyWorldBooks = [...books];
  for (const role of roles) {
    if (!role.worldEntries?.length || books.some((book) => book.id === `role-${role.id}`)) continue;
    storyWorldBooks.push({ id: `role-${role.id}`, title: role.name, entries: role.worldEntries });
  }

  const publicBooks = storyWorldBooks.flatMap((book) => {
    const legacyStoryId = book.id.startsWith("story-") ? book.id.slice(6) : undefined;
    const legacyRoleId = book.id.startsWith("role-") ? book.id.slice(5) : undefined;
    if (!legacyStoryId && !legacyRoleId) return [book];

    const attached = migrated.filter((story) => story.worldSelection.some((link) => link.bookId === book.id));
    const owner = legacyStoryId
      ? migrated.find((story) => story.id === legacyStoryId)
      : attached.length === 1 && attached[0]?.roleId === legacyRoleId ? attached[0] : undefined;
    if (owner) {
      const link = owner.worldSelection.find((item) => item.bookId === book.id);
      const existing = new Set(owner.worldEntries.map((entry) => entry.id));
      for (const entry of book.entries) {
        if (existing.has(entry.id)) continue;
        const selected = Boolean(link) && (link?.entryIds?.includes(entry.id) ?? true);
        owner.worldEntries.push({ ...entry, enabled: entry.enabled && selected });
        existing.add(entry.id);
      }
      owner.worldSelection = owner.worldSelection.filter((item) => item.bookId !== book.id);
      if (!attached.some((story) => story.id !== owner.id)) return [];
    }

    const id = `public-${book.id}`;
    for (const story of attached) {
      story.worldSelection = story.worldSelection.map((link) => link.bookId === book.id ? { ...link, bookId: id } : link);
    }
    return [{ ...book, id }];
  });

  return {
    storyRoles: roles.map(({ worldEntries: _legacyWorldEntries, ...role }) => role),
    stories: migrated,
    storyWorldBooks: publicBooks,
  };
}

export function dailyConversation(state: { conversations: Conversation[]; activeId: string | null; lastDailyChatId: string | null }) {
  const { conversations, activeId, lastDailyChatId } = state;
  const selected = conversations.find((chat) => chat.id === activeId && !chat.storyId);
  if (selected) return selected;
  return conversations.find((chat) => chat.id === lastDailyChatId && inConversationScope(chat))
    ?? conversations.find((chat) => inConversationScope(chat));
}

export function makeContinuation(source: Conversation | undefined, keepRecent: number): Conversation["continuation"] {
  if (!source || source.incognito) return;
  const inherited = source.continuation;
  const summary = [inherited?.summary, source.summary?.text].filter(Boolean).join("\n\n");
  const lines = source.messages.slice(source.summary?.upToIndex ?? 0).flatMap((message) => {
    if ((message.role !== "user" && message.role !== "assistant") || message.requestError) return [];
    const body = [message.content.trim(), ...(message.storyWritings ?? []).map((item) => item.body)].filter(Boolean).join("\n");
    return body ? [`${message.role === "user" ? "用户" : "对话角色"}：${body}`] : [];
  });
  if (!summary && !lines.length && !inherited?.recent.length && !inherited?.uncovered.length) return;
  const history = [...(inherited?.recent ?? []), ...lines];
  const keep = Math.max(2, Math.min(40, keepRecent || 16));
  return { sourceId: source.id, summary, recent: history.slice(-keep),
    uncovered: [...(inherited?.uncovered ?? []), ...history.slice(0, -keep)] };
}

export function continuationText(continuation: Conversation["continuation"]) {
  if (!continuation) return "";
  return [
    continuation.summary && `上一窗口的摘要\n${continuation.summary}`,
    continuation.uncovered.length && `上一窗口尚未压缩的经过\n${continuation.uncovered.join("\n")}`,
    continuation.recent.length && `上一窗口的近期原文（按时间）\n${continuation.recent.join("\n")}`,
  ].filter(Boolean).join("\n\n");
}

export function storyInstruction(story: Story, role: StoryRole, windowOpening?: string) {
  return [
    `正在演绎《${story.title}》。你扮演 ${role.name}，用户扮演 ${story.player.name || "自己的角色"}。`,
    role.background && `主角背景：${role.background}`,
    role.personality && `主角性格：${role.personality}`,
    role.voice && `说话方式：${role.voice}`,
    role.goal && `主角目标：${role.goal}`,
    story.player.background && `玩家角色：${story.player.background}`,
    story.player.relationship && `双方关系：${story.player.relationship}`,
    (windowOpening ?? story.opening) && `开场设定：${windowOpening ?? story.opening}`,
    `用${story.perspective === "first" ? "第一" : "第三"}人称叙事。${story.supportingCast ? "可以描写环境和扮演必要的配角。" : "只扮演主角，环境描写适量。"}用户决定自己的行动、台词和内心。根据已有进展续演，开场设定只在故事起点使用。`,
    '故事中的日记或信件用单独的 story-note 围栏代码块，内容是 JSON {"kind":"diary 或 letter","title":"标题","author":"写的人","body":"完整正文"}。在这轮展示它时才输出。',
    '只有出现值得长期记住的新剧情事实时，可用 story-memory 围栏代码块，内容是 JSON 字符串数组，每项一条事实。把设定、推测和事实区别开。',
    '需要交付 Word、PDF 或网页文件时，可用 document 或 html 围栏。剧中行动写成剧情文字。',
  ].filter(Boolean).join("\n\n");
}

export function storyResponse(raw: string, author: string) {
  const writings: StoryWriting[] = [];
  const memories: string[] = [];
  const text = raw.replace(/^\x60{3}(story-note|story-memory)[ \t]*\r?\n([\s\S]*?)(?:^\x60{3}[ \t]*$|$(?![\s\S]))/gm, (_block, type, body) => {
    try {
      const value: unknown = JSON.parse(body.trim());
      if (type === "story-memory" && Array.isArray(value)) {
        memories.push(...value.flatMap((item) => typeof item === "string" && item.trim() ? [item.trim().slice(0, 500)] : []).slice(0, 6));
      }
      if (type === "story-note" && value && typeof value === "object") {
        const note = value as Partial<StoryWriting>;
        if ((note.kind === "diary" || note.kind === "letter") && typeof note.body === "string" && note.body.trim()) {
          writings.push({ kind: note.kind, title: typeof note.title === "string" && note.title.trim() ? note.title.trim().slice(0, 80) : note.kind === "diary" ? "日记" : "信",
            author: typeof note.author === "string" && note.author.trim() ? note.author.trim().slice(0, 50) : author,
            body: note.body.trim().slice(0, 16000) });
        }
      }
      return "";
    } catch {
      return type === "story-note" && !body.trimStart().startsWith("{") ? body.trim() : "";
    }
  });
  return { text: text.trim(), writings: writings.slice(0, 6), memories: [...new Set(memories)].slice(0, 6) };
}

export function storyMessageText(message: Conversation["messages"][number]) {
  return [message.content, ...(message.storyWritings ?? []).map((note) =>
    `【${note.kind === "diary" ? "日记" : "信件"} · ${note.author} · ${note.title}】\n${note.body}`)].filter(Boolean).join("\n\n");
}
