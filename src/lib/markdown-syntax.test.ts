import assert from "node:assert/strict";
import { test } from "node:test";
import { hasMarkdownSyntax, isMarkdownRule, needsMarkdownLayout, normalizeMarkdownMath, preserveMarkdownLiterals } from "./markdown-syntax.ts";

test("layout stays together for references, tables, quotes and nested lists", () => {
  for (const text of [
    "参见[^1]。\n\n[^1]: 注释",
    "标题 | 内容\n----- | -----\n进度 | 完成",
    "> 第一行\n> 第二行",
    "1. 第一项\n   - 子项",
  ]) assert.equal(needsMarkdownLayout(text), true);
  assert.equal(needsMarkdownLayout("第一句。还是 **同一段**。"), false);
  assert.equal(hasMarkdownSyntax("中文普通对话。"), false);
  assert.equal(isMarkdownRule("- - -"), true);
  assert.equal(isMarkdownRule("- 一个条目"), false);
});

test("literal code, math and nested fences survive prose cleaning", () => {
  const quoted = "> ~~~js\n> const s = 'foo || bar';\n> ~~~";
  const code = "`foo || bar`";
  const math = "$foo || bar$";
  const text = `foo before\n${quoted}\n\n${code} ${math}\n\nfoo after`;
  const changed = preserveMarkdownLiterals(text, (prose) => prose.replaceAll("foo", "new"));
  assert.equal(changed, `new before\n${quoted}\n\n${code} ${math}\n\nnew after`);
  assert.equal(preserveMarkdownLiterals("~~~js\nfoo  bar", (prose) => prose.replaceAll("foo", "new")), "~~~js\nfoo  bar");
});

test("math delimiter shortcuts do not rewrite code examples", () => {
  const example = "`\\(x\\)`";
  assert.equal(normalizeMarkdownMath(`${example} 公式 \\(y\\)`), `${example} 公式 $y$`);
  assert.equal(normalizeMarkdownMath("\\[y\\]"), "\n\n$$\ny\n$$\n\n");
});
