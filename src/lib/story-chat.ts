import { streamChat, type ApiMessage, type ChatDelta, type ChatRequest } from "@/lib/chat-client";
import { chatRequestUpstream } from "@/lib/chatgpt-plan";
import { modeOf } from "@/lib/awareness";
import { pickWorldEntries, segmentRule } from "@/lib/prompt";
import { recallMemories } from "@/lib/recall";
import { blockToRecallable, summaryBlockRefs } from "@/lib/summary-blocks";
import { inConversationScope, storyInstruction, storyResponse } from "@/lib/story";
import { useApp } from "@/lib/store";
import { maybeSummarize } from "@/lib/summarizer";
import { estimateTokens } from "@/lib/tokens";

export async function runStoryTurn(input: {
  conversationId: string;
  messageId: string;
  history: ApiMessage[];
  continuation: string;
  summary?: string;
  signal: AbortSignal;
}) {
  const state = useApp.getState();
  const { settings } = state;
  const story = state.stories.find((item) => item.id === state.conversations.find((chat) => chat.id === input.conversationId)?.storyId);
  const role = state.storyRoles.find((item) => item.id === story?.roleId);
  if (!story || !role) throw new Error("剧本的角色卡已丢失，请重新选择主角。");
  const latestUser = [...input.history].reverse().find((message) => message.role === "user");
  const query = typeof latestUser?.content === "string" ? latestUser.content : latestUser?.content
    .flatMap((part) => part.type === "text" ? [part.text] : []).join("\n") ?? "";
  const world = pickWorldEntries(story.worldEntries.filter((entry) => entry.position === "system" || entry.keywords?.length), query);
  const localMemories = story.memories.filter((memory) => memory.status === "active" && memory.source !== input.messageId);
  const dailyMemories = story.readGlobalMemory && modeOf("memory") !== "deny"
    ? state.memories.filter((memory) => memory.status === "active") : [];
  const blocks = settings.recallEnabled !== false
    ? summaryBlockRefs(state.conversations.filter((chat) => inConversationScope(chat, story.id)))
      .filter((ref) => ref.conversationId !== input.conversationId).map(blockToRecallable) : [];
  const recalled = settings.recallEnabled !== false && query.trim()
    ? await recallMemories(query.slice(0, 800), {
      list: [...localMemories, ...blocks], limit: 5, timeoutMs: 3500, signal: input.signal,
    }).catch(() => null) : null;
  if (input.signal.aborted) return;
  const memoryText = [...new Set([...(recalled?.items ?? []).map(({ memory }) => memory.content),
    ...localMemories.slice(0, 4).map((memory) => memory.content)])].slice(0, 8).join("\n");
  const globalText = dailyMemories.slice(0, 5).map((memory) => memory.content.slice(0, 300)).join("\n");
  const system = [
    storyInstruction(story, role),
    settings.segmentReply !== false && segmentRule(),
    world.always.length && `【常驻世界书】\n${world.always.join("\n")}`,
    world.hit.length && `【本轮提及的设定】\n${world.hit.join("\n")}`,
    globalText && `【用户允许参考的日常偏好】只参考交互习惯，剧中身份和世界以剧本为准。\n${globalText}`,
    memoryText && `【本剧本经历】\n${memoryText}`,
    input.continuation && `【上一章】\n${input.continuation}`,
    input.summary && `【本章前情摘要】\n${input.summary}`,
  ].filter(Boolean).join("\n\n");
  const messages: ApiMessage[] = [{ role: "system", content: system }, ...input.history];
  const request: ChatRequest = {
    model: state.model, name: story.player.name, aiName: role.name, style: settings.replyStyle,
    ...chatRequestUpstream(settings), maxTokens: settings.maxTokens, effortOn: settings.effortProbeOk === true,
    messages: input.history, assembled: messages, assembledMessages: messages, tools: [],
  };
  const started = Date.now();
  let raw = "";
  let thinking = "";
  let error = "";
  let usage: ChatDelta["usage"];
  let lastFlush = 0;
  await streamChat(request, (delta) => {
    if (delta.error) error = delta.error;
    if (delta.thinking) thinking += delta.thinking;
    if (delta.content) raw += delta.content;
    if (delta.usage) usage = delta.usage;
    if (!delta.content && !delta.thinking || Date.now() - lastFlush < 100) return;
    lastFlush = Date.now();
    useApp.getState().patchMessage(input.conversationId, input.messageId, {
      content: storyResponse(raw, role.name).text, thinking,
    });
  }, input.signal).catch((failure: unknown) => {
    if (!input.signal.aborted) error = failure instanceof Error ? failure.message : "请求失败";
  });
  const result = storyResponse(raw, role.name);
  if (!result.text && !result.writings.length && !input.signal.aborted && !error) error = "上游没有返回正文";
  const app = useApp.getState();
  const target = app.conversations.find((chat) => chat.id === input.conversationId && chat.storyId === story.id);
  if (!target?.messages.some((message) => message.id === input.messageId)) return;
  app.finalizeAssistant(input.conversationId, input.messageId, {
    content: result.text, storyWritings: result.writings,
    thinking, thinkingDurationMs: thinking ? Date.now() - started : 0, usage, status: "", requestError: error || undefined,
  });
  if (error || input.signal.aborted) return;
  useApp.setState((current) => ({ stories: current.stories.map((item) => item.id === story.id
    ? { ...item, memories: item.memories.filter((memory) => memory.source !== input.messageId) } : item) }));
  for (const memory of result.memories) app.addStoryMemory(story.id, memory, input.messageId);
  await maybeSummarize({ conversationId: input.conversationId, history: input.history,
    systemTokens: estimateTokens(system), toolTokens: 0 });
}
