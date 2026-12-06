import type { DocumentText } from "./types";

export const MAX_DOCUMENT_BYTES = 24 * 1024 * 1024;
const MAX_DOCUMENT_TEXT = 240_000;
const MAX_PDF_PAGES = 240;

export function documentFormat(name: string, mime = ""): "docx" | "pdf" | undefined {
  if (/\.docx$/i.test(name)) return "docx";
  if (/\.pdf$/i.test(name)) return "pdf";
  if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (mime === "application/pdf") return "pdf";
}

function documentCollector() {
  const sections: DocumentText["sections"] = [];
  let remaining = MAX_DOCUMENT_TEXT;
  let truncated = false;
  return {
    add(text: string, page?: number) {
      const clean = text.trim();
      const kept = clean.slice(0, remaining);
      remaining -= kept.length;
      if (kept.length < clean.length) truncated = true;
      for (const part of kept.match(/[^]{1,1600}(?:\n|$)|[^]{1,1600}/g) ?? []) {
        if (part.trim()) sections.push({ text: part.trim(), ...(page ? { page } : {}) });
      }
    },
    full: () => remaining === 0,
    result: (extra: Partial<DocumentText> = {}): DocumentText => ({ sections, truncated, ...extra }),
  };
}

const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WORD_STRICT_NS = "http://purl.oclc.org/ooxml/wordprocessingml/main";

function wordText(paragraph: Element, ns: string): string {
  return Array.from(paragraph.getElementsByTagNameNS(ns, "*")).map((node) => {
    if (node.localName === "t") return node.textContent ?? "";
    if (node.localName === "tab") return "\t";
    if (node.localName === "br" || node.localName === "cr") return "\n";
    return "";
  }).join("");
}

async function readWord(file: File): Promise<DocumentText> {
  const { unzipSync, strFromU8 } = await import("fflate");
  const archive = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (entry) => entry.name === "word/document.xml" && entry.originalSize <= 12_000_000,
  });
  const entry = archive["word/document.xml"];
  if (!entry) throw new Error("Word 文件缺少正文或正文过大");
  const xml = strFromU8(entry);
  const dom = new DOMParser().parseFromString(xml, "application/xml");
  const ns = dom.documentElement.namespaceURI;
  if (ns !== WORD_NS && ns !== WORD_STRICT_NS) throw new Error("Word 正文打不开或已损坏");
  const body = dom.getElementsByTagNameNS(ns, "body")[0];
  if (!body) throw new Error("Word 文件缺少正文");
  const lines = Array.from(body.getElementsByTagNameNS(ns, "p")).map((paragraph) => {
    const content = wordText(paragraph, ns);
    const style = paragraph.getElementsByTagNameNS(ns, "pStyle")[0]?.getAttributeNS(ns, "val") ?? "";
    const heading = style.match(/^(?:heading|标题)\s*([1-6])$/i);
    return heading && content ? `${"#".repeat(Number(heading[1]))} ${content}` : content;
  });
  const out = documentCollector();
  out.add(lines.filter((line) => line.trim()).join("\n"));
  return out.result();
}

export async function readDocument(file: File, format: "docx" | "pdf"): Promise<DocumentText> {
  if (file.size > MAX_DOCUMENT_BYTES) throw new Error("文件超过 24 MB");
  if (format === "docx") return readWord(file);
  const { openPdf } = await import("./pdf-import");
  const pdf = await openPdf(await file.arrayBuffer());
  const out = documentCollector();
  let unreadablePages = 0;
  let page = 1;
  try {
    for (; page <= Math.min(MAX_PDF_PAGES, pdf.numPages) && !out.full(); page++) {
      const current = await pdf.getPage(page);
      try {
        const { items } = await current.getTextContent();
        const lines: string[] = [];
        let line = "";
        let previousEnd: number | undefined;
        let baseline: number | undefined;
        for (const item of items) {
          if (!("str" in item)) continue;
          const [, , , , x, y] = item.transform;
          const newLine = baseline !== undefined && Math.abs(y - baseline) > Math.max(2, Math.abs(item.height) * 0.5);
          if (newLine && line) { lines.push(line); line = ""; previousEnd = undefined; }
          if (line && previousEnd !== undefined && x - previousEnd > Math.max(1, item.height * 0.2)) line += " ";
          line += item.str;
          baseline = y;
          previousEnd = x + item.width;
          if (item.hasEOL) { lines.push(line); line = ""; previousEnd = undefined; }
        }
        if (line) lines.push(line);
        const body = lines.join("\n");
        if (body.trim()) out.add(body, page);
        else unreadablePages++;
      } finally {
        current.cleanup();
      }
    }
    const result = out.result({ pages: pdf.numPages, unreadablePages });
    return { ...result, truncated: result.truncated || page <= pdf.numPages };
  } finally {
    await pdf.destroy();
  }
}
