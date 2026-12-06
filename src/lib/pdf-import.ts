import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

const fontFiles = import.meta.glob<string>([
  "/node_modules/pdfjs-dist/cmaps/*.bcmap",
  "/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}",
], { eager: true, import: "default", query: "?url&no-inline" });
const fontUrls = new Map(Object.entries(fontFiles).map(([path, url]) => [path.split("/").at(-1), url]));

class PdfBinaryData {
  async fetch({ filename }: { filename: string }) {
    const url = fontUrls.get(filename);
    if (!url) throw new Error("无法加载 PDF 内置字形数据");
    const response = await fetch(url);
    if (!response.ok) throw new Error("无法加载 PDF 内置字形数据");
    return new Uint8Array(await response.arrayBuffer());
  }
}

export async function openPdf(data: ArrayBuffer) {
  const task = getDocument({
    data,
    useWorkerFetch: false,
    useWasm: false,
    disableFontFace: true,
    BinaryDataFactory: PdfBinaryData,
  });
  try {
    return await task.promise;
  } catch (error) {
    await task.destroy();
    throw error;
  }
}
