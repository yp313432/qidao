export const MAX_HTML_CHARS = 240_000;

type FileBlock = { format: "html" | "document"; title: string; content: string; closed: boolean; index: number; raw: string };

function scanFences(text: string) {
  const blocks: FileBlock[] = [];
  const ranges: { start: number; end: number }[] = [];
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
    ranges.push({ start: opening.index, end: closing ? end.lastIndex : text.length });
    if (!closing) break;
    fences.lastIndex = end.lastIndex;
  }
  return { blocks, ranges };
}


export function fileBlocks(text: string): FileBlock[] {
  return scanFences(text).blocks;
}

const elementStart = /<(?:!doctype\s+html\b|html\b|head\b|body\b|title\b|style\b|script\b|div\b|section\b|article\b|main\b|aside\b|header\b|footer\b|figure\b|details\b|h[1-6]\b|p\b|ul\b|ol\b|table\b|button\b|form\b|canvas\b|svg\b)/gi;
const rawElement = /^(?:script|style|textarea|title)$/;
const leadingMetadata = /^(?:!doctype|comment|head|title|style|script|link|meta|base)$/;
const voidElement = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;

function pastedPages(chunk: string, offset: number): FileBlock[] {
  if (!chunk.includes("<")) return [];
  const pages: FileBlock[] = [];
  // Inline code spans and their HTML examples remain source text.
  const literal = Array.from(chunk.matchAll(/(\x60+)[^\r\n]*?\1/g), (match) => ({
    start: match.index, end: match.index + match[0].length,
  }));
  const tokens = /<!--[\s\S]*?-->|<(!doctype|\/?[a-z][a-z0-9:-]*)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
  const starts = new RegExp(elementStart.source, "gi");
  const limit = chunk.length;
  let literalIndex = 0;
  let incomplete = 0;

  function readElement(start: number): { name: string; end: number } | undefined {
    if (chunk[start] !== "<") return;
    tokens.lastIndex = start;
    const opening = tokens.exec(chunk);
    if (!opening || opening.index !== start || opening[1]?.startsWith("/")) return;
    const name = opening[1]?.toLowerCase() ?? "comment";
    if (name === "!doctype" || name === "comment" || voidElement.test(name) || /\/>$/.test(opening[0])) return { name, end: tokens.lastIndex };

    const skipRaw = (tag: string) => {
      const end = new RegExp("</" + tag + "[ \\t\\r\\n]*>", "gi");
      end.lastIndex = tokens.lastIndex;
      if (!end.exec(chunk)) return false;
      tokens.lastIndex = end.lastIndex;
      return true;
    };
    if (rawElement.test(name)) return skipRaw(name) ? { name, end: tokens.lastIndex } : undefined;
    let depth = 1;
    for (let token; (token = tokens.exec(chunk));) {
      const item = token[1]?.toLowerCase();
      if (!item) continue;
      if (item === "/" + name && --depth === 0) return { name, end: tokens.lastIndex };
      if (item === name && !/\/>$/.test(token[0])) depth++;
      if (item !== name && rawElement.test(item) && !skipRaw(item)) return;
      if (tokens.lastIndex - start > MAX_HTML_CHARS) return;
    }
  }

  for (let match; (match = starts.exec(chunk));) {
    const start = match.index;
    while (literal[literalIndex] && literal[literalIndex].end <= start) literalIndex++;
    if (literal[literalIndex] && start >= literal[literalIndex].start) continue;
    let part = readElement(start);
    if (!part) {
      if (++incomplete === 8) break;
      continue;
    }
    let end = part.end;
    let visual = !leadingMetadata.test(part.name);
    while (end < limit && end - start <= MAX_HTML_CHARS) {
      const next = end + (/^\s*/.exec(chunk.slice(end))?.[0].length ?? 0);
      part = readElement(next);
      if (!part) break;
      visual ||= !leadingMetadata.test(part.name);
      end = part.end;
    }
    starts.lastIndex = end;
    if (!visual) continue;
    const raw = chunk.slice(start, end);
    pages.push({ format: "html", title: "", content: raw, closed: true, index: offset + start, raw });
  }
  return pages;
}

function chatFileBlocks(text: string): FileBlock[] {
  const { blocks, ranges } = scanFences(text);
  if (!text.includes("<")) return blocks;
  let previous = 0;
  for (const range of ranges) {
    blocks.push(...pastedPages(text.slice(previous, range.start), previous));
    previous = range.end;
  }
  blocks.push(...pastedPages(text.slice(previous), previous));
  return blocks.sort((a, b) => a.index - b.index);
}

export function chatHtmlBlocks(text: string) {
  return chatFileBlocks(text).filter((block) => block.format === "html");
}

export function isHtmlFile(file: { name: string; mime: string }) {
  return /\.html?$/i.test(file.name) || /^text\/html(?:$|;)/i.test(file.mime);
}

export function preserveFileBlocks(text: string, transform: (text: string) => string): string {
  const blocks = chatFileBlocks(text);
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
  const blocks = chatFileBlocks(text);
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
  const blocks = chatHtmlBlocks(text);
  if (!blocks.length) return { body: text, pages: [] };
  let offset = 0;
  let body = "";
  for (const block of blocks) {
    body += text.slice(offset, block.index);
    offset = block.index + block.raw.length;
  }
  return { body: (body + text.slice(offset)).trim(), pages: blocks.filter((block) => block.closed && block.content) };
}
