import { sourceMessage } from "./summary-blocks.ts";
import type { Conversation, MemoryOrigin } from './types';

// Not part of the public tool schema. A delayed permission card retains the
// original reply even if the user moves to another window.
export type MemoryTurn = { conversationId: string; messageId: string };
export const actionTurns = new WeakMap<object, MemoryTurn>();

export function sourceForTurn(chat: Conversation | undefined, turn: MemoryTurn | undefined, quote?: string) {
  if (!turn || !chat || chat.id !== turn.conversationId || chat.storyId || chat.incognito) return;
  const end = chat.messages.findIndex(m => m.id === turn.messageId && m.role === 'assistant');
  if (end < 1) return;
  const before = chat.messages.slice(0, end);
  const latest = before.slice().reverse().find(m => m.role === 'user');
  if (!latest) return;
  const text = quote?.trim();
  let origin: MemoryOrigin | undefined;
  if (text && text.length >= 4 && text.length <= 80) {
    const matches = before.filter(m => (m.role === 'user' || m.role === 'assistant') && m.content.includes(text));
    if (matches.length === 1) origin = { conversationId: chat.id, messageId: matches[0].id, quote: text };
  }
  return { origin, turn: { conversationId: chat.id, messageId: latest.id } };
}

export function coolingIds(messages: Conversation["messages"], replyId: string, query: string) {
  if (/还记得|记不记得|还记不记得|之前|以前|那次|当时|回忆|再说一遍|上次|约定|记忆库/.test(query)) return new Set<string>();
  const end = messages.findIndex(m => m.id === replyId);
  const ids = new Set<string>();
  for (let i = end - 1, n = 0; i >= 0 && n < 2; i--) {
    const m = messages[i];
    if (m.role !== "assistant" || m.requestError || !m.content.trim()) continue;
    for (const id of m.recallIds ?? []) ids.add(id);
    n++;
  }
  return ids;
}

export function recallQuery(last:string, recent:string[]) {
  const text = last.trim();
  if (!text || /^(?:好的?|好滴|知道了|收到|哈哈+|嗯+|哦+|ok|行|[。！!～~\s])+$/iu.test(text)) return "";
  return (/^(?:那|这|它|他|她|后来|然后|继续|上次|之前|还记得)/.test(text)
    ? [text,...recent.slice(1,3)].join("\n") : text).slice(0,800);
}

export function checkOrigin(chats:readonly Conversation[], origin?:MemoryOrigin) {
  if (!origin) return true;
  const chat = chats.find(c=>c.id===origin.conversationId && !c.storyId && !c.incognito);
  const m = chat && sourceMessage(chat,origin.messageId);
  return !!m && (m.role==="user" || m.role==="assistant") && m.content.includes(origin.quote);
}
