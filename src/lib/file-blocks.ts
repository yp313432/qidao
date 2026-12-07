export const MAX_HTML_CHARS = 240_000;

type FileBlock = { format: "html" | "document"; title: string; content: string; closed: boolean; index: number; raw: string };

export function fileBlocks(text: string): FileBlock[] {
  const blocks: FileBlock[] = [];
  const fences = /^[ \t]{0,3}(`{3,}|~{3,})([^\r\n]*)\r?\n/gm;
  for (let opening; (opening = fences.exec(text));) {
    const marker = opening[1];
    const info = opening[2].trim().match(/^(html|document)(?:[ \t]+(.+))?$/i);
    const end = new RegExp(`^[ \\t]{0,3}${marker[0]}{${marker.length},}[ \\t]*(?=\\r?$)`, "gm");
    const start = fences.lastIndex;
    end.lastIndex = start;
    const closing = end.exec(text);
    if (info) blocks.push({
      format: info[1].toLowerCase() as FileBlock["format"],
      title: info[2]?.trim() ?? "",
      content: text.slice(start, closing?.index).trim(),
      closed: Boolean(closing),
      index: opening.index,
      raw: text.slice(opening.index, closing ? end.lastIndex : text.length),
    });
    if (!closing) break;
    fences.lastIndex = end.lastIndex;
  }
  return blocks;
}

export function preserveFileBlocks(text: string, transform: (text: string) => string): string {
  const blocks = fileBlocks(text);
  if (!blocks.length) return transform(text);
  // Keep the file contents intact while the existing chat-text normalizer removes its markup.
  let marker = "YISLE_FILE_BLOCK";
  while (text.includes(marker)) marker += "_";
  let start = 0;
  const hidden = blocks.map((block, index) => {
    const part = text.slice(start, block.index) + marker + index + "_END";
    start = block.index + block.raw.length;
    return part;
  }).join("") + text.slice(start);
  return transform(hidden).replace(new RegExp(marker + "(\\d+)_END", "g"), (_, index) => blocks[Number(index)].raw);
}

export function omitFileBlocks(text: string): string {
  const blocks = fileBlocks(text);
  let start = 0;
  const pieces = blocks.map((block) => {
    const part = text.slice(start, block.index);
    start = block.index + block.raw.length;
    return part;
  });
  return [...pieces, text.slice(start)].join("\n");
}

/** Keep HTML source outside of chat bubbles, even before the closing fence arrives. */
export function separateChatHtml(text: string): { body: string; pages: FileBlock[] } {
  const blocks = fileBlocks(text).filter((block) => block.format === "html");
  if (!blocks.length) return { body: text, pages: [] };
  let offset = 0;
  let body = "";
  for (const block of blocks) {
    body += text.slice(offset, block.index);
    offset = block.index + block.raw.length;
  }
  return { body: (body + text.slice(offset)).trim(), pages: blocks.filter((block) => block.closed && block.content) };
}
