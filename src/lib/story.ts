import { omitFileBlocks, preserveFileBlocks } from "./file-blocks.ts";
import { preserveMarkdownLiterals } from "./markdown-syntax.ts";
import { storySummaryPassages, type StoryContextFilter } from "./story-context.ts";
import type { Conversation, Story, StoryRole, StoryWindow, StoryWorldBook, StoryWriting } from "./types";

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

export function storyCastIds(story: Story): string[] {
  return [...new Set([story.roleId, ...(story.roleIds ?? [])].filter(Boolean))];
}

export function storyCast(story: Story, roles: StoryRole[], window?: StoryWindow): StoryRole[] {
  return storyCastIds(story).flatMap((id) => {
    if (window?.roleIds && !window.roleIds.includes(id)) return [];
    const role = roles.find((item) => item.id === id);
    return role ? [role] : [];
  });
}

export function storyPlayer(story: Story, roles: StoryRole[]) {
  const role = story.playerRoleId ? roles.find((item) => item.id === story.playerRoleId) : undefined;
  return role ? { ...role, relationship: story.player.relationship }
    : { ...story.player, personality: "", voice: "", goal: "" };
}

export function storyUsesRole(story: Story, id: string) {
  return story.playerRoleId === id || storyCastIds(story).includes(id);
}

export function resourcesAfterStoryDeletion(removed: Story, kept: Story[], roles: StoryRole[], books: StoryWorldBook[]) {
  const usedBooks = new Set(kept.flatMap((story) => (story.worldSelection ?? []).map((link) => link.bookId)));
  const removedBooks = new Set((removed.worldSelection ?? []).map((link) => link.bookId));
  return {
    storyRoles: roles.filter((role) => !storyUsesRole(removed, role.id) || kept.some((story) => storyUsesRole(story, role.id))),
    storyWorldBooks: books.filter((book) => usedBooks.has(book.id)
      || !removedBooks.has(book.id) && book.id !== `story-${removed.id}` && book.id !== `public-story-${removed.id}`),
  };
}

export function migrateStoryWorldBooks(stories: Story[], roles: StoryRole[], books: StoryWorldBook[]) {
  const migrated = stories.map((story) => ({
    ...story, worldEntries: [...(story.worldEntries ?? [])], worldSelection: [...(story.worldSelection ?? [])],
  }));
  const roleCatalog = roles.map(({ worldEntries: _legacyWorldEntries, ...role }) => role);
  for (const story of migrated) {
    if (story.playerRoleId || !story.player.name.trim()) continue;
    const id = `legacy-player:${story.id}`;
    if (!roleCatalog.some((role) => role.id === id)) {
      roleCatalog.push({ id, name: story.player.name, background: story.player.background,
        avatar: story.player.avatar, personality: "", voice: "", goal: "" });
    }
    story.playerRoleId = id;
  }
  const storyWorldBooks = [...books];
  for (const role of roles) {
    if (!role.worldEntries?.length || books.some((book) => book.id === `role-${role.id}`)) continue;
    storyWorldBooks.push({ id: `role-${role.id}`, title: role.name, entries: role.worldEntries });
  }

  const publicBooks = storyWorldBooks.flatMap((book) => {
    const legacyStoryId = book.id.startsWith("story-") ? book.id.slice(6) : undefined;
    const legacyRoleId = book.id.startsWith("role-") ? book.id.slice(5) : undefined;
    const formerOwner = legacyStoryId ?? (book.id.startsWith("public-story-") ? book.id.slice(13) : undefined);
    if (formerOwner && !migrated.some((story) => story.id === formerOwner || story.worldSelection.some((link) => link.bookId === book.id))) return [];
    if (!legacyStoryId && !legacyRoleId) return [book];

    const attached = migrated.filter((story) => story.worldSelection.some((link) => link.bookId === book.id));
    const owner = legacyStoryId
      ? migrated.find((story) => story.id === legacyStoryId)
      : attached.length === 1 && storyUsesRole(attached[0], legacyRoleId ?? "") ? attached[0] : undefined;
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

  const usedRoleIds = new Set(migrated.flatMap((story) => [...storyCastIds(story), story.playerRoleId]));
  return {
    storyRoles: roleCatalog.map((role) => ({
      ...role, hiddenFromPicker: usedRoleIds.has(role.id) ? false : role.hiddenFromPicker ?? true,
    })),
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

export function makeContinuation(
  source: Conversation | undefined, keepRecent: number,
  scope?: { include: StoryContextFilter; singleSpeaker?: string; previousChapters: Conversation[] },
): Conversation["continuation"] {
  if (!source || source.incognito) return;
  const include = scope?.include;
  const inherited = source.continuation;
  const priorSummary = inherited?.summary ?? "";
  const relevant = scope ? [...scope.previousChapters, source].flatMap((chat) => {
    const originals = new Map(chat.messages.filter((message) => !message.requestError).map((message) => [message.id, message]));
    return [...(chat.summaryArchive ?? []), chat.summary].flatMap((snapshot) => {
      if (!snapshot) return [];
      if (!snapshot.blocks?.length) return storySummaryPassages(snapshot.text, scope.include);
      return snapshot.blocks.filter((block) => {
        const original = block.source && originals.get(block.source.messageId);
        const attribution = block.source && original?.content.includes(block.source.quote) ? storyMessageText(original) : undefined;
        return scope.include([block.text, ...(block.tags ?? [])].join("\n"), attribution);
      }).map((block) => block.text);
    });
  }) : [source.summary?.text];
  const summaries = [...(include ? storySummaryPassages(priorSummary, include) : [priorSummary]), ...relevant].filter(Boolean);
  const summary = (include ? [...new Set(summaries)] : summaries).join("\n\n");
  const retainLines = (lines?: string[]) => (lines ?? []).filter((line) => !include || include(line));
  const recent = source.messages.slice(source.summary?.upToIndex ?? 0);
  const lines = scope ? scopedStoryRounds(recent, scope) : recent.flatMap((message) => {
    if ((message.role !== "user" && message.role !== "assistant") || message.requestError) return [];
    const body = [message.content.trim(), ...(message.storyWritings ?? []).map((item) => item.body)].filter(Boolean).join("\n");
    return body ? [`${message.role === "user" ? "用户" : "对话角色"}：${body}`] : [];
  });
  const history = [...retainLines(inherited?.recent), ...lines];
  const uncovered = retainLines(inherited?.uncovered);
  if (!summary && !history.length && !uncovered.length) return;
  const keep = Math.max(2, Math.min(40, keepRecent || 16));
  return { sourceId: source.id, summary, recent: history.slice(-keep),
    uncovered: [...uncovered, ...history.slice(0, -keep)] };
}

function scopedStoryRounds(
  messages: Conversation["messages"], { include, singleSpeaker }: { include: StoryContextFilter; singleSpeaker?: string },
) {
  function sceneLine(message: Conversation["messages"][number]) {
    if ((message.role !== "user" && message.role !== "assistant") || message.requestError) return "";
    const body = omitFileBlocks(storyMessageText(message)).trim();
    const speaker = message.role === "user" ? "用户" : singleSpeaker || "对话角色";
    return body ? `${speaker}：${body}` : "";
  }

  return messages.flatMap((message, index) => {
    const next = messages[index + 1];
    const previous = messages[index - 1];
    if (message.role === "assistant" && previous?.role === "user" && sceneLine(previous)) return [];
    const line = sceneLine(message);
    if (!line) return [];
    const reply = message.role === "user" && next?.role === "assistant" ? sceneLine(next) : "";
    const round = [line, reply].filter(Boolean).join("\n");
    return include(round, singleSpeaker) ? [round] : [];
  });
}

export function continuationText(continuation: Conversation["continuation"]) {
  if (!continuation) return "";
  return [
    continuation.summary && `上一窗口的摘要\n${continuation.summary}`,
    continuation.uncovered.length && `上一窗口尚未压缩的经过\n${continuation.uncovered.join("\n")}`,
    continuation.recent.length && `上一窗口的近期原文（按时间）\n${continuation.recent.join("\n")}`,
  ].filter(Boolean).join("\n\n");
}

export function storyInstruction(story: Story, roles: StoryRole[], player: ReturnType<typeof storyPlayer>, window?: StoryWindow) {
  const cast = roles.map(({ name, background, personality, voice, goal }) => [
    `【${name}】`, background && `背景：${background}`, personality && `性格：${personality}`,
    voice && `说话方式：${voice}`, goal && `目标：${goal}`,
  ].filter(Boolean).join("\n")).join("\n\n");
  const names = roles.map((role) => role.name).join("、");
  const playerTraits = [
    player.personality && `性格：${player.personality}`, player.voice && `说话方式：${player.voice}`,
    player.goal && `目标：${player.goal}`,
  ].filter(Boolean).join("。");
  const opening = window?.opening ?? (window?.start === "branch" ? "" : story.opening);
  return [
    `正在演绎《${story.title}》。AI 主角：${names}。用户扮演 ${player.name || "自己的角色"}。`,
    cast,
    player.background && `玩家角色背景：${player.background}`,
    playerTraits && `玩家角色设定：${playerTraits}`,
    player.relationship && `双方关系：${player.relationship}`,
    window?.roleIds && "本窗口选中的角色是当前出场的主角。旧剧情里的其他主角可以出现在共同经历的回忆中，在当前场景留在场外。",
    roles.length > 1 && "按场景只让需要出场的角色行动或说话。多个主角同场时，每段台词开头写实际说话者的角色名加全角冒号。叙述直接写剧情正文，去掉段首的叙事标签。各人的经历、语气、记忆和已知信息保持独立。不要代写用户角色。",
    opening && (window?.start === "branch" ? `本分支的起点或走向：${opening}` : `开场设定：${opening}`),
    `用${story.perspective === "first" ? "第一" : "第三"}人称叙事。${story.supportingCast ? "可以描写环境和扮演必要的配角。" : "只扮演上面列出的主角，环境描写适量。"}用户决定自己的行动、台词和内心。根据已有进展续演，开场设定只在故事起点使用。`,
    '只有出现值得长期记住的新剧情事实时，可用 story-memory 围栏代码块，内容是 JSON 字符串数组，每项一条事实，写明实际涉及的角色名。把设定、推测和事实区别开。',
    '需要交付 Word、PDF 或网页时，用 document 或 html 围栏。剧情网页和动画用自包含的 html 围栏，CSS 和脚本内嵌，完成后自动进入本剧本文件库。剧中的日记和信直接写入剧情。',
  ].filter(Boolean).join("\n\n");
}

export function storyResponse(raw: string) {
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
          return [typeof note.title === "string" ? note.title.trim() : "", note.body.trim()].filter(Boolean).join("\n\n");
        }
      }
      return "";
    } catch {
      return type === "story-note" && !body.trimStart().startsWith("{") ? body.trim() : "";
    }
  });
  const prose = text.includes("旁白") ? preserveFileBlocks(text, (outside) =>
    preserveMarkdownLiterals(outside, (body) => body.replace(/^[ \t]{0,3}(?:旁白[：:]|\*\*旁白[：:]\*\*)[ \t]*/gmu, ""))) : text;
  return { text: prose.trim(), memories: [...new Set(memories)].slice(0, 6) };
}

export function storyMessageText(message: Conversation["messages"][number]) {
  return [message.content, ...(message.storyWritings ?? []).map((note) =>
    `【${note.kind === "diary" ? "日记" : "信件"} · ${note.author} · ${note.title}】\n${note.body}`)].filter(Boolean).join("\n\n");
}
