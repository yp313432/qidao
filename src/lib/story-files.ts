import { chatHtmlBlocks, isHtmlFile, MAX_HTML_CHARS } from "./file-blocks.ts";
import type { Attachment, Conversation, StoryFile } from "./types.ts";

export const STORY_FILE_EXTENSIONS = ".html,.htm,.svg,.gif,.webp,.png,.apng";
export const MAX_STORY_IMAGE_BYTES = 1024 * 1024;

const imageTypes = { gif: "image/gif", webp: "image/webp", png: "image/png", apng: "image/png" } as const;

export function storyFileTitle(source: string, title?: string) {
  return (title?.trim() || /<title[^>]*>([^<]+)<\/title>/i.exec(source)?.[1]?.trim() || "剧情网页").slice(0, 80);
}

export function storyFilesFromMessage(content: string, messageId: string, now: number, attachments?: Attachment[]): StoryFile[] {
  const pages = chatHtmlBlocks(content).flatMap((page, index) =>
    page.closed && page.content && page.content.length <= MAX_HTML_CHARS
      ? [{ id: `generated:${messageId}:${index}:${now}`, title: storyFileTitle(page.content, page.title),
        kind: "html" as const, source: page.content, updatedAt: now }]
      : []);
  const imported = (attachments ?? []).flatMap((file) =>
    isHtmlFile(file) && !file.truncated && file.text?.trim() && file.text.length <= MAX_HTML_CHARS
      ? [{ id: `attached:${messageId}:${file.id}`, title: storyFileTitle(file.text, file.name.replace(/\.html?$/i, "")),
        kind: "html" as const, source: file.text, updatedAt: now }]
      : []);
  return [...pages, ...imported];
}

export function collectStoryFiles(conversations: Conversation[], storyId: string) {
  const files: StoryFile[] = [];
  const seen = new Set<string>();
  for (const chat of conversations) {
    if (chat.storyId !== storyId || chat.incognito) continue;
    for (const message of chat.messages) {
      for (const file of storyFilesFromMessage(message.content, message.id, message.createdAt, message.attachments)) {
        if (seen.has(file.source)) continue;
        seen.add(file.source);
        files.push(file);
      }
    }
  }
  return files.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function addNewStoryFiles(files: StoryFile[], generated: StoryFile[]) {
  const seen = new Set(files.filter((file) => file.kind === "html").map((file) => file.source));
  const additions = generated.filter((file) => {
    if (seen.has(file.source)) return false;
    seen.add(file.source);
    return true;
  });
  return additions.length ? [...additions, ...files] : files;
}

export async function readStoryFile(file: File): Promise<Pick<StoryFile, "title" | "kind" | "source">> {
  const suffix = file.name.match(/\.([^.]+)$/)?.[1].toLowerCase();
  const title = file.name.replace(/\.[^.]+$/, "").trim().slice(0, 80) || file.name.slice(0, 80);
  if (suffix === "html" || suffix === "htm" || suffix === "svg") {
    if (file.size > MAX_HTML_CHARS * 4) throw new Error("文件过大");
    const source = await file.text();
    if (!source.trim() || source.length > MAX_HTML_CHARS) throw new Error("文件为空或过大");
    return { title, kind: suffix === "svg" ? "svg" : "html", source };
  }
  const mime = suffix && Object.hasOwn(imageTypes, suffix) ? imageTypes[suffix as keyof typeof imageTypes] : undefined;
  if (!mime) throw new Error("暂不支持此文件格式");
  if (!file.size || file.size > MAX_STORY_IMAGE_BYTES) throw new Error("动画文件须小于或等于 1 MB");
  const source = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取失败"));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(new Blob([file], { type: mime }));
  });
  return { title, kind: "image", source };
}
