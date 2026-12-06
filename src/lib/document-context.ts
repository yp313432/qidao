import type { Attachment, ChatMessage, DocumentText } from "./types";

type ReadableAttachment = Attachment & { document: DocumentText };

function searchTerms(text: string) {
  const words = [...text.toLowerCase().matchAll(/[a-z\d]{2,}|[\p{Script=Han}]{2,}/gu)].map(([word]) => word);
  return new Set(words.flatMap((word) => /\p{Script=Han}/u.test(word)
    ? Array.from(word, (_, index) => word.slice(index, index + 2)).filter((term) => term.length === 2)
    : [word]));
}

function sectionScore(text: string, terms: Set<string>) {
  const normalized = text.toLowerCase();
  let score = 0;
  for (const term of terms) if (normalized.includes(term)) score += term.length;
  return score;
}

/** Make a fresh excerpt for this request, independently of chat-history trimming. */
export function documentContext(messages: readonly ChatMessage[], charBudget: number): string {
  const last = [...messages].reverse().find((message) => message.role === "user");
  if (!last) return "";
  const query = last.content.toLowerCase().slice(0, 1200);
  const terms = searchTerms(query);
  const page = Number(query.match(/(?:第\s*(\d+)\s*页|page\s*(\d+))/i)?.slice(1).find(Boolean)) || undefined;
  const currentIds = new Set(last.attachments?.map((item) => item.id));
  const documents = messages.filter((item) => item.role === "user").flatMap((item) => item.attachments ?? [])
    .filter((item): item is ReadableAttachment => Boolean(item.document?.sections.length)).reverse();
  const picks = documents.map((file, index) => {
    const { name, document } = file;
    const stem = name.toLowerCase().replace(/\.[^.]+$/, "");
    const sections = document.sections.map((section, order) => ({
      ...section, order,
      score: (page && section.page === page ? 1_000 : 0) + sectionScore(section.text, terms),
    }));
    const relevance = Math.max(0, ...sections.map((section) => section.score));
    const named = query.includes(name.toLowerCase()) || (stem.length >= 2 && query.includes(stem));
    const current = currentIds.has(file.id);
    return { file, sections, relevance, index, named, current };
  });
  const selected = picks.some((item) => item.current || item.named)
    ? picks.filter((item) => item.current || item.named).slice(0, 8)
    : picks.sort((a, b) => b.relevance - a.relevance || a.index - b.index).slice(0, 1);
  if (!selected.length || charBudget < 200) return "";
  const perFile = Math.floor(charBudget / selected.length);
  return selected.map(({ file, sections }) => {
    const header = `【附件资料：${file.name.replace(/[\r\n]/g, " ").slice(0, 100)}】`;
    const body = sections.sort((a, b) => b.score - a.score || a.order - b.order);
    const chosen = [];
    let remaining = perFile - header.length - 50;
    let clipped = false;
    for (const section of body) {
      if (remaining < 55) break;
      if (page && body[0].page === page && section.page !== page) break;
      const prefix = section.page ? `[第 ${section.page} 页] ` : "";
      const excerpt = section.text.slice(0, remaining - prefix.length - 3);
      clipped ||= excerpt.length < section.text.length;
      chosen.push({ order: section.order, text: prefix + excerpt });
      remaining -= prefix.length + excerpt.length + 2;
    }
    const partial = clipped || chosen.length < sections.length || remaining <= 55 || file.document.truncated || file.document.unreadablePages;
    return [header + (partial ? "（当前提供可读节选）" : ""), ...chosen.sort((a, b) => a.order - b.order).map((part) => part.text)].join("\n\n");
  }).join("\n\n");
}
