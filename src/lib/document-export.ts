export type ExportFormat = "docx" | "pdf";
export function exportFilename(title: string, extension: string) {
  const suffix = `.${extension}`;
  const stem = title.toLowerCase().endsWith(suffix) ? title.slice(0, -suffix.length) : title;
  const name = stem.replace(/[<>:"/\\|?*\x00-\x1F]/g, " ").replace(/[ .]+$/g, "").trim().slice(0, 100);
  return `${name || "Yisle 文档"}${suffix}`;
}

function cleanInline(line: string) {
  return line.replace(/!?\[([^\]\n]+)\]\([^\n)]+\)/g, "$1")
    .replace(/\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`/g, (_, bold, strong, code) => bold ?? strong ?? code);
}

function documentLines(content: string) {
  return content.replace(/\r\n?/g, "\n").split("\n")
    .filter((line) => !/^\s*(?:`{3,}|~{3,}|\|?(?:\s*:?-+:?\s*\|)+\s*)\s*$/.test(line))
    .map((raw) => {
      const heading = raw.match(/^\s*(#{1,6})\s+(.+)$/);
      const text = cleanInline(heading?.[2] ?? raw.replace(/^\s*[-*+]\s+/, "• ").replace(/^\s*>\s?/, ""));
      return { text: text.replace(/\|\s*$/, "").replace(/^\s*\|/, "").replace(/\s*\|\s*/g, "    "), depth: heading?.[1].length ?? 0 };
    });
}

export async function exportDocument(title: string, content: string, format: ExportFormat): Promise<Blob> {
  const lines = documentLines(content);
  if (format === "pdf") {
    const { createPdf } = await import("./pdf-export");
    return createPdf(title, lines);
  }
  const { Document, HeadingLevel, Packer, Paragraph } = await import("docx");
  const headings = [
    HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
    HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6,
  ];
  const document = new Document({
    title,
    styles: { default: { document: { run: { font: { ascii: "Calibri", eastAsia: "等线" }, size: 22 } } } },
    sections: [{ children: [
      new Paragraph({ text: title, heading: HeadingLevel.TITLE }),
      ...lines.map(({ text, depth }) => new Paragraph({
        text, ...(depth ? { heading: headings[depth - 1] } : { spacing: { after: 100 } }),
      })),
    ] }],
  });
  return Packer.toBlob(document);
}
