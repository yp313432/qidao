import { isVerbatimQuote, splitQuote } from "./quote.ts";

type MessageText = { id: string; role: string; content?: string };

export function earlierUserSpeechQuotes(messages: readonly MessageText[], replyId: string): string[] {
  const end = messages.findIndex((message) => message.id === replyId);
  if (end < 0) return [];
  return messages.slice(0, end).filter((message) => message.role === "user")
    .map((message) => splitQuote(message.content ?? "").body);
}

/** The spoken version is separate from the stored, quoted message. */
export function replySpeechText(raw: string, earlierUser: readonly string[] = [], streaming = false): string {
  const lines = raw.trimStart().split(/\r?\n/);
  const spoken: string[] = [];
  let literal = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (literal) {
      spoken.push(line);
      if (fence && fence[0] === literal[0] && fence.length >= literal.length) literal = "";
      continue;
    }
    if (fence) {
      literal = fence;
      spoken.push(line);
      continue;
    }
    if (/^[ \t]{0,3}(?:>[ \t]*)?引用[ \t]*[：:]/.test(line)) continue;
    // Do not feed a partial quote header to the sentence splitter. Its punctuation
    // could otherwise synthesize the user's words before the closing newline.
    if (streaming && i === lines.length - 1 && raw.endsWith(line) &&
        (/^[ \t]{0,3}>/.test(line) || ["引", "引用"].includes(line.trim()))) continue;
    const bare = /^[ ]{0,3}>[ \t]*([^\s>].*)$/.exec(line)?.[1];
    if (bare && earlierUser.some((text) => isVerbatimQuote(bare, text))) continue;
    spoken.push(line);
  }
  return spoken.join("\n").trimStart();
}
