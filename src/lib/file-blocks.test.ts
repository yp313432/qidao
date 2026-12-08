import assert from "node:assert/strict";
import test from "node:test";
import { fileBlocks, omitFileBlocks, preserveFileBlocks, separateChatHtml } from "./file-blocks.ts";

const html = '```html 动画\n<script>const n = 0 || 1; const data = {"kind":"docs.write"};</script>\n```';

test("finished HTML fences retain script source through chat cleanup and stay outside action parsing", () => {
  const value = `预览在这里\n${html}\n再试一次`;
  assert.equal(fileBlocks(value)[0].title, "动画");
  assert.match(fileBlocks(value)[0].content, /0 \|\| 1/);
  assert.equal(preserveFileBlocks(value, (text) => text.replace(/预览|\|\|/g, "")), value.replace("预览", ""));
  assert.doesNotMatch(omitFileBlocks(value), /docs\.write/);
});

test("standard fenced code and incomplete document streams are recognized correctly", () => {
  const other = '````markdown\n```html\n<p>只是一条例子</p>\n```\n````\n';
  const open = '```document 开题报告\n正文还在生成';
  assert.deepEqual(fileBlocks(other), []);
  assert.equal(fileBlocks(open)[0].closed, false);
  assert.equal(fileBlocks(open + "\n```")[0].closed, true);
});

test("chat keeps the document and surrounding text in the body, separating completed HTML previews", () => {
  const doc = "```document 说明\n里头的正文\n```";
  const preview = separateChatHtml(`前言\n${html}\n${doc}\n后记\n\x60\x60\x60html 在生成\n<p>一半`);
  assert.deepEqual(preview.pages.map((page) => page.title), ["动画"]);
  assert.equal(preview.body, `前言\n\n${doc}\n后记`);
  assert.equal(separateChatHtml(html).body, "");
});

test("raw HTML with surrounding prose becomes a preview without mutating CSS or scripts", () => {
  const html = '<style>.dialogue{color:#2c3e50}</style> <div class="dialogue"><div>“你来了。”</div></div> <script>const a = "</div>";</script><p>窗外还在下雨。</p>';
  const text = '我测试一下 ' + html + ' 然后继续。';
  const separated = separateChatHtml(text);
  assert.equal(separated.pages.length, 1);
  assert.equal(separated.pages[0].content, html);
  assert.equal(separated.body, '我测试一下  然后继续。');
  assert.equal(preserveFileBlocks(text, (body) => body.replaceAll("div", "changed")), text);
  assert.equal(omitFileBlocks(text).includes("<script>"), false);
});

test("raw HTML examples in Markdown code and stray or incomplete tags stay literal", () => {
  const fence = String.fromCharCode(96).repeat(3);
  const tick = String.fromCharCode(96);
  const text = '标签示例 ' + tick + '<div>这里是代码</div>' + tick + '\n\n' + fence + 'markdown\n<div>原样保留</div>\n' + fence + '\n\n没闭合的 <section>';
  assert.deepEqual(separateChatHtml(text), { body: text, pages: [] });
  const full = '<!doctype html><html><head><title>示例</title></head><body><p>成品</p></body></html>';
  assert.equal(separateChatHtml(full).pages[0].content, full);
});
