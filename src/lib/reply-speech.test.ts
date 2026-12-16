import assert from "node:assert/strict";
import { test } from "node:test";
import { earlierUserSpeechQuotes, replySpeechText } from "./reply-speech.ts";

test("reply text keeps the visual source untouched and only projects the spoken words", () => {
  const body = "我知道啦。\n晚点聊。";
  for (const header of ["> 引用：好吧！", "引用：好吧！", "> 好吧！"]) {
    const original = header + "\n\n" + body;
    assert.equal(replySpeechText(original, ["好吧！"]), body);
    assert.equal(original, header + "\n\n" + body);
  }
  assert.equal(replySpeechText("> 引用：好吧！", ["好吧！"]), "");
  assert.equal(replySpeechText("用“引用”这个词造句。"), "用“引用”这个词造句。");
});

test("live speech never releases an unfinished quote header or its punctuation", () => {
  for (const raw of [">", "> 好", "> 好吧！", "> 引用：好吧！", "引", "引用", "引用：好吧！？"]) {
    assert.equal(replySpeechText(raw, ["好吧！"], true), "");
  }
  assert.equal(replySpeechText("> 好吧！\n\n我明白。下一句", ["好吧！"], true), "我明白。下一句");
  assert.equal(replySpeechText("第一句。\n引用：你说的。\n最后一句。", [], true), "第一句。\n最后一句。");
});

test("bare quote verification sees only user prose before this reply", () => {
  const input = [
    { id: "1", role: "user", content: "> 引用：助手那句\n\n好吧" },
    { id: "2", role: "assistant", content: "助手的话" },
    { id: "3", role: "assistant", content: "这条回复" },
    { id: "4", role: "user", content: "未来的话" },
  ];
  const earlier = earlierUserSpeechQuotes(input, "3");
  assert.deepEqual(earlier, ["好吧"]);
  assert.equal(replySpeechText("> 未来的话\n\n正文。", earlier), "> 未来的话\n\n正文。");
});

test("literal code and unlabelled non-user Markdown quotations are preserved", () => {
  const code = "```text\n引用：这是代码\n```\n正文。";
  assert.equal(replySpeechText(code), code);
  const story = "> 引用之外的文章原句\n\n这是我的解释。";
  assert.equal(replySpeechText(story), story);
});
