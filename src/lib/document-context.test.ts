import assert from "node:assert/strict";
import test from "node:test";
import type { Attachment, ChatMessage } from "./types.ts";
import { documentContext } from "./document-context.ts";

const source: Attachment = {
  id: "pdf", name: "论文.pdf", mime: "application/pdf", size: 500, kind: "file",
  document: { pages: 3, sections: [
    { page: 1, text: "第一页综述" },
    { page: 2, text: "八段锦研究结果" },
    { page: 3, text: "第三页参考文献" },
  ] },
};

function user(content: string, attachments?: Attachment[]): ChatMessage {
  return { id: content, role: "user", content, attachments, createdAt: 0, thinking: "", thinkingDurationMs: 0 };
}

test("exact page follow-ups can read the original attachment without reinjecting other pages", () => {
  const excerpt = documentContext([user("上传论文", [source]), user("只读第 2 页")], 1500);
  assert.match(excerpt, /\[第 2 页\] 八段锦研究结果/);
  assert.doesNotMatch(excerpt, /第一页综述|第三页参考文献/);
  assert.equal(documentContext([user("在另一个对话里问论文")], 1500), "");
});

test("bounded excerpts report when they omit document text", () => {
  const long = { ...source, document: { sections: [{ text: "正文".repeat(800) }] } };
  const excerpt = documentContext([user("读论文", [long])], 300);
  assert.ok(excerpt.length <= 300);
  assert.match(excerpt, /当前提供可读节选/);
});
