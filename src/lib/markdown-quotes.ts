const quoteLine = /^ {0,3}>[ \t]?/;

export function containsMarkdownQuote(text: string) {
  return /^ {0,3}>/m.test(text);
}

/** Consecutive prefixed lines, including an empty “>”, form a single quote. */
export function markdownQuoteBlocks(text: string): { quoted: boolean; text: string }[] {
  if (!containsMarkdownQuote(text)) return [{ quoted: false, text }];
  const blocks: { quoted: boolean; text: string }[] = [];
  let quoted = false;
  let lines: string[] = [];
  function flush() {
    const body = lines.join("\n");
    if (body.trim()) blocks.push({ quoted, text: body });
    lines = [];
  }
  for (const line of text.split(/\r?\n/)) {
    const nextQuoted = quoteLine.test(line);
    if (nextQuoted !== quoted) flush();
    quoted = nextQuoted;
    lines.push(quoted ? line.replace(quoteLine, "") : line);
  }
  flush();
  return blocks;
}
