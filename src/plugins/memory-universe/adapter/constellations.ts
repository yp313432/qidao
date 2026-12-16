import { eventKey } from "../../../lib/experience.ts";
import type { Conversation, EmotionEventRecord, Memory, MemoryOrigin } from "../../../lib/types";
import { sourceMessage, summaryBlockRefs, verifiedSummaryQuote } from "../../../lib/summary-blocks.ts";
import { toUniverse } from "./qidao-memory.ts";
import type { Memory as Star } from "../types";

const topic = (s?: string) => {
  const name = s?.trim();
  return name && name.length >= 2 && name.length <= 32 &&
    !/^(日常|聊天|心情|情绪|偏好|生活|约定|工作|计划|项目|其他|今天|昨天|明天|学习|记录|经历|回忆|对话|共同经历|重要日子)$/.test(name) ? name : undefined;
};
const sourceKey = (chat: string, message: string) => JSON.stringify([chat, message]);

// Summary events are views of live records. No second copy survives deletion.
export function constellations(memories: Memory[], conversations: Conversation[], emotions: EmotionEventRecord[]) {
  const data = toUniverse(memories);
  const chats = new Map(conversations.filter(c => !c.storyId && !c.incognito).map(c => [c.id, c]));
  const sources = new Map<string, Star[]>();
  const feelings = new Map<string,string>();
  for (const e of emotions) {
    if (e.turn) {
      const key = sourceKey(e.turn.conversationId, e.turn.messageId);
      if (!feelings.has(key)) feelings.set(key, e.primaryEmotion);
    }
  }
  const bind = (star: Star, origin: MemoryOrigin) => {
    const chat = chats.get(origin.conversationId);
    const msg = chat && sourceMessage(chat,origin.messageId);
    if (!msg || !origin.quote || !msg.content.includes(origin.quote)) return;
    const key = sourceKey(origin.conversationId, msg.id);
    star.quote = origin.quote;
    star.speaker = msg.role === "user" ? "你" : "他";
    star.feeling = feelings.get(key);
    const group = sources.get(key) ?? [];
    group.push(star);
    sources.set(key, group);
  };
  const byId = new Map(memories.map(m => [m.id, m]));
  for (const star of data.memories) {
    const m = byId.get(star.id)!;
    star.arc = topic(m.arc);
    if (m.perspective === "scene") star.category = "scene";
    if (m.origin) bind(star, m.origin);
  }
  const titles = new Map<string,string>();
  for (const chat of chats.values()) {
    for (const summary of [...(chat.summaryArchive ?? []), chat.summary]) {
      if (summary) titles.set("summary:" + chat.id + ":" + summary.upToIndex, summary.title || "对话回顾");
    }
  }
  const events = new Set<string>();
  const threads = new Map<string, Star>();
  const ordered = summaryBlockRefs([...chats.values()]).sort((a,b) =>
    a.conversationId.localeCompare(b.conversationId) || (b.upToIndex ?? 0) - (a.upToIndex ?? 0));
  const scenes = new Map<string,Star>();
  for (const ref of ordered) {
    const thread = eventKey(ref);
    if (!thread || !ref.source || scenes.has(thread)) continue;
    const group = sources.get(sourceKey(ref.conversationId,ref.source.messageId));
    const scene = group?.find(s=>s.category === "scene" && s.quote === ref.source?.quote);
    if (scene) scenes.set(thread,scene);
  }
  for (const ref of ordered) {
    if (!ref.source) continue;
    const chat = chats.get(ref.conversationId)!;
    const evidence = verifiedSummaryQuote(ref, chat);
    if (!evidence) continue;
    const message = sourceMessage(chat,evidence.messageId)!;
    const key = sourceKey(chat.id, message.id);
    const title = titles.get(ref.summaryId);
    const arc = topic(ref.tags[0]);
    const associated = sources.get(key) ?? [];
    for (const star of associated) {
      if (star.category === "event" || star.quote !== evidence.quote) continue;
      star.summaryId = ref.summaryId;
      star.summaryTitle = title;
      star.arc ??= arc;
    }
    if (ref.experience === null) continue;
    const identity = key + JSON.stringify([ref.text, evidence.quote]);
    if (events.has(identity) || (!ref.experience && associated.some(s => s.content === ref.text && s.quote === evidence.quote))) continue;
    events.add(identity);
    const date = new Date(message.createdAt || ref.updatedAt);
    const star: Star = {
      id: ref.id, category: "event", title: ref.text.slice(0,14), content: ref.text,
      tags: ref.tags, arc, importance: 0.42, summaryId: ref.summaryId, summaryTitle: title,
      createdAt: [date.getFullYear(), String(date.getMonth()+1).padStart(2,"0"), String(date.getDate()).padStart(2,"0")].join("-"),
    };
    bind(star, { conversationId: chat.id, messageId: message.id, quote: evidence.quote });
    const thread = eventKey(ref);
    if (!thread) {
      data.memories.push(star);
      continue;
    }
    // A deliberate, source-backed scene takes precedence over a virtual star.
    // Preserve the objective chronology underneath the subjective text.
    const scene = scenes.get(thread);
    const current = threads.get(thread);
    const target = current ?? (scene && !scene.steps ? scene : star);
    if (!current) {
      threads.set(thread, target);
      if (target === star) data.memories.push(star);
    }
    if (target !== star) {
      const group = sources.get(key)!;
      group.splice(group.indexOf(star), 1);
      if (!group.includes(target)) group.push(target);
    }
    target.arc ??= arc;
    target.tags = [...new Set([...(target.tags ?? []), ...ref.tags])];
    (target.steps ??= []).push({summaryId:ref.summaryId, title, date:star.createdAt,
      text:ref.text, quote:evidence.quote, speaker:star.speaker!, feeling:star.feeling});
  }
  const groups = new Map<string,Star[]>();
  for (const star of data.memories) {
    if (!star.arc) continue;
    star.tags = [...new Set([...(star.tags ?? []), star.arc])];
    const name = star.arc.toLowerCase();
    const group = groups.get(name) ?? [];
    group.push(star);
    groups.set(name, group);
  }
  // Adjacent points only, even for a long-running project.
  const edges = new Map(data.relationships.map(e => [JSON.stringify([e.sourceId,e.targetId].sort()),e]));
  for (const group of [...groups.values(), ...sources.values()]) {
    group.sort((a,b) => a.createdAt.localeCompare(b.createdAt));
    for (let i=1;i<group.length;i++) {
      const a=group[i-1].id, b=group[i].id;
      edges.set(JSON.stringify([a,b].sort()),{ sourceId:a, targetId:b, strength:0.94 });
    }
  }
  return { memories: data.memories, relationships: [...edges.values()] };
}
