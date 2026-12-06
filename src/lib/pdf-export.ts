import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import fontUrl from "../../node_modules/@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf?url";

let fontFile: Promise<ArrayBuffer> | undefined;

function loadFont() {
  return fontFile ??= fetch(fontUrl).then((response) => {
    if (!response.ok) throw new Error("中文字体无法加载");
    return response.arrayBuffer();
  }).catch((error) => {
    fontFile = undefined;
    throw error;
  });
}

export async function createPdf(title: string, lines: { text: string; depth: number }[]): Promise<Blob> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await loadFont(), { subset: true });
  const supported = new Set(font.getCharacterSet());
  const paper: [number, number] = [595.28, 841.89];
  const margin = 47;
  const maxWidth = paper[0] - 2 * margin;
  let page = pdf.addPage(paper);
  let y = paper[1] - margin;
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "word" }) : undefined;

  function drawLine(text: string, size: number) {
    if (y - size < margin) {
      page = pdf.addPage(paper);
      y = paper[1] - margin;
    }
    page.drawText(text, { x: margin, y: y - size, size, font, color: rgb(0.12, 0.11, 0.14) });
    y -= size * 1.65;
  }

  function paragraph(text: string, size: number) {
    if (!text.trim()) { y -= 8; return; }
    const safe = Array.from(text.replace(/\t/g, "    ")).map((character) =>
      supported.has(character.codePointAt(0)!) ? character : "□").join("");
    let line = "";
    const segments = segmenter ? Array.from(segmenter.segment(safe), ({ segment }) => segment) : Array.from(safe);
    for (const segment of segments) {
      if (font.widthOfTextAtSize(line + segment, size) <= maxWidth) { line += segment; continue; }
      if (line) drawLine(line.trimEnd(), size);
      line = "";
      for (const character of segment.trimStart()) {
        if (font.widthOfTextAtSize(line + character, size) > maxWidth) {
          drawLine(line, size);
          line = "";
        }
        line += character;
      }
    }
    if (line) drawLine(line.trimEnd(), size);
    y -= 3;
  }

  paragraph(title, 22);
  y -= 12;
  for (const { text, depth } of lines) paragraph(text, depth ? Math.max(12, 17 - depth) : 11);
  const bytes = await pdf.save();
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}
