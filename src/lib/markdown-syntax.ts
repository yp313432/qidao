const blockSyntax = /^ {0,3}(?:`{3,}|~{3,}|\$\$|#{1,6}(?:\s|$)|>|(?:[-+*]|\d{1,9}[.)])\s|(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|=+)\s*$|\[[^\]\n]+\]:)|^(?: {4}|\t)\S|^\s*\|.*\||^\s*\|?\s*:?-{3,}:?\s*\|/m;
const inlineSyntax = /[`*_~$\[<&\\@]|https?:\/\/|\bwww\./i;

/** Keep blocks, definitions and whitespace-sensitive Markdown together across chat bubbles. */
export function needsMarkdownLayout(text: string) {
  return blockSyntax.test(text) || / {2,}\r?\n|\\\r?\n|^ {0,3}\\\[/m.test(text);
}

export function hasMarkdownSyntax(text: string) {
  return inlineSyntax.test(text) || needsMarkdownLayout(text);
}

export function isMarkdownRule(text: string) {
  return /^ {0,3}(?:\*(?:\s*\*){2,}|-(?:\s*-){2,}|_(?:\s*_){2,})\s*$/.test(text.trimEnd());
}

export function normalizeMarkdownMath(text: string) {
  if (!text.includes("\\(") && !text.includes("\\[")) return text;
  return preserveMarkdownLiterals(text, (value) => value
    .replace(/(?<!\\)\\\[\s*([\s\S]*?)\s*\\\]/g, (_, body) => `\n\n$$\n${body}\n$$\n\n`)
    .replace(/(?<!\\)\\\(([^\r\n]+?)\\\)/g, (_, body) => `$${body}$`));
}

/** Leave quoted code, literal fences and math intact while stripping chat control markup. */
export function preserveMarkdownLiterals(text: string, transform: (prose: string) => string): string {
  // The application's action fences (qidao/json) are still handled by the control parser.
  const tokens = /^((?: {0,3}>[ \t]?)* {0,3})(`{3,}|~{3,}|\$\$)([^\r\n]*)(?:\r?\n|$)|(`+|\$)([^\r\n]+?)\4/gm;
  let marker = "YISLE_LITERAL";
  while (text.includes(marker)) marker += "_";
  let cursor = 0;
  let output = "";
  const values: string[] = [];
  for (let token; (token = tokens.exec(text));) {
    let end = tokens.lastIndex;
    if (token[2]) {
      const fence = token[2];
      const closer = fence === "$$" ? "\\$\\$" : `${fence[0]}{${fence.length},}`;
      if (fence !== "$$" || !token[3].includes("$$")) {
        const depth = token[1].split(">").length - 1;
        const prefix = depth ? `(?: {0,3}>[ \\t]?){${depth}}` : "";
        const closing = new RegExp(`^${prefix} {0,3}${closer}[ \\t]*(?=\\r?$)`, "gm");
        closing.lastIndex = end;
        end = closing.exec(text) ? closing.lastIndex : text.length;
        tokens.lastIndex = end;
      }
      if (/^\s*qidao\s*$/i.test(token[3]) || /^\s*json\s*$/i.test(token[3])
        && /"(?:kind|name)"\s*:\s*"[^"]*[:.]|"(?:primaryEmotion|secondaryEmotions)"/.test(text.slice(token.index, end))) continue;
    }
    output += text.slice(cursor, token.index) + marker + values.length + "_END";
    values.push(text.slice(token.index, end));
    cursor = end;
  }
  if (!values.length) return transform(text);
  return transform(output + text.slice(cursor)).replace(new RegExp(marker + "(\\d+)_END", "g"), (_, index) => values[Number(index)]);
}
