import type { Memory } from "../plugins/memory-universe/types";
import type { SummaryBlock } from "./summary";

const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// A display hint only. Neither create a memory nor modify recall scores.
export function matchSummaryStar(
  summary: { text: string; title?: string; blocks?: SummaryBlock[] },
  stars: Memory[],
) {
  const blocks = summary.blocks ?? [];
  const text = normalize([summary.title, summary.text, ...blocks.map((b) => b.text)].join(" "));
  const tags = new Set(
    blocks
      .flatMap((b) => b.tags ?? [])
      .map(normalize)
      .filter((t) => t.length >= 2),
  );
  let best: Memory | undefined,
    score = 0;
  for (const star of stars) {
    const content = normalize(star.content);
    const same = [...new Set((star.tags ?? []).map(normalize))].filter((t) => tags.has(t));
    let next = same.length >= 2 ? same.length : 0;
    if (content.length >= 4 && text.includes(content)) next += 100 + content.length;
    else if (content.length >= 7) {
      for (let i = 0; i <= content.length - 7; i++)
        if (text.includes(content.slice(i, i + 7))) {
          next += 10;
          break;
        }
    }
    if (next > score) {
      best = star;
      score = next;
    } else if (next === score) best = undefined;
  }
  return best;
}
