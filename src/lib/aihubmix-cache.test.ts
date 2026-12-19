import assert from "node:assert/strict";
import test from "node:test";
import { planPromptCache, wirePromptCache, claudeCachePoints } from "./prompt-cache.ts";
import { estimateTokens } from "./tokens.ts";
import { normalizeUsage, cacheHitRate, mergeReportedUsage } from "./request-accounting.ts";

test("published hyphenated model IDs mark a sufficiently long fixed prefix in both protocols", () => {
  const base = "https://aihubmix.com/v1";
  const text = "stable prefix ".repeat(430);
  assert.ok(estimateTokens(text) >= 1024 && estimateTokens(text) < 2048);
  const history = [{role:"user",content:"hello"}];
  const messages = [{role:"system",content:text}, ...history];
  const hint = planPromptCache(messages, history, "yisle-test");
  for (const model of ["claude-opus-5-5", "claude-opus-5.5", "claude-sonnet-4-6", "claude-sonnet-4-6-think", "claude-opus-4-8"]) {
    assert.deepEqual([...claudeCachePoints(messages, [], model, hint)], [0], model);
    assert.ok(Array.isArray(wirePromptCache(messages, [], base, model, hint, true).messages[0]!.content));
  }
  for (const model of ["claude-opus-4-6", "claude-opus-4-7", "claude-haiku-4-5"]) {
    assert.equal(claudeCachePoints(messages, [], model, hint).size, 0, model);
  }
});

test("AIHubMix OpenAI Claude cache write and read are not lost or divided by uncached input alone", () => {
  const base = "https://aihubmix.com/v1";
  const write = normalizeUsage({
    prompt_tokens: 22, completion_tokens: 90, total_tokens: 112,
    claude_cache_tokens_details: { cache_creation_input_tokens: 6266, cache_read_input_tokens: 0 },
  }, base)!;
  assert.deepEqual(write, {prompt:6288, completion:90, total:6378, cached:0, cacheWritten:6266});
  const read = normalizeUsage({
    prompt_tokens: 600, completion_tokens: 80, total_tokens: 680, prompt_tokens_details: { cached_tokens: 6266 },
    claude_cache_tokens_details: { cache_creation_input_tokens: 0, cache_read_input_tokens: 6266 },
  }, base)!;
  assert.deepEqual(read, {prompt:6866, completion:80, total:6946, cached:6266, cacheWritten:0});
  assert.ok(cacheHitRate(read)! < 100);
  assert.equal(mergeReportedUsage(write, {completion:91})?.cacheWritten, 6266);
  assert.equal(normalizeUsage({prompt_tokens:6866, prompt_tokens_details:{cached_tokens:6266}},base)?.prompt,6866);
  assert.equal(normalizeUsage({prompt_tokens:6866, claude_cache_tokens_details:{cache_read_input_tokens:6266}},"https://other.example")?.prompt,6866);
});

test("AIHubMix already-inclusive Claude usage matches the dashboard instead of doubling input", () => {
  const usage = normalizeUsage({
    prompt_tokens: 35979, completion_tokens: 75, total_tokens: 36054,
    prompt_tokens_details: { cached_tokens: 34121 },
    claude_cache_tokens_details: { cache_read_input_tokens: 34121, cache_creation_input_tokens: 172 },
  }, "https://aihubmix.com/v1")!;
  assert.deepEqual(usage, {prompt:35979, completion:75, total:36054, cached:34121, cacheWritten:172});
  assert.equal(cacheHitRate(usage)!.toFixed(1), "94.8");
});

test("AIHubMix already-inclusive first writes are not added again", () => {
  const usage = normalizeUsage({
    prompt_tokens: 35539, completion_tokens: 138,
    claude_cache_tokens_details: { cache_read_input_tokens: 0, cache_creation_input_tokens: 33690 },
  }, "https://aihubmix.com/v1")!;
  assert.deepEqual(usage, {prompt:35539, completion:138, total:35677, cached:0, cacheWritten:33690});
});
