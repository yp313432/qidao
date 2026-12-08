import assert from "node:assert/strict";
import { test } from "node:test";
import { containsMarkdownQuote, markdownQuoteBlocks } from "./markdown-quotes.ts";

test("consecutive Markdown quote lines stay together, including quoted blank lines", () => {
  assert.deepEqual(markdownQuoteBlocks("前言\r\n> 第一行\r\n> 第二行\r\n>\r\n> 下一段\r\n结尾"), [
    { quoted: false, text: "前言" },
    { quoted: true, text: "第一行\n第二行\n\n下一段" },
    { quoted: false, text: "结尾" },
  ]);
});

test("comparison operators and escaped quote markers remain literal", () => {
  const text = "3 > 2\n\\> 原样";
  assert.equal(containsMarkdownQuote(text), false);
  assert.deepEqual(markdownQuoteBlocks(text), [{ quoted: false, text }]);
});
