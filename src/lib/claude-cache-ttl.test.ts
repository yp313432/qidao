import assert from "node:assert/strict";
import test from "node:test";
import { anthropicPayload, consumeAnthropicSse } from "./anthropic-messages.ts";
import type { ApiMessage, ChatDelta } from "./chat-client.ts";
import { type ClaudeCacheTrace, claudeCacheTtlRoute, planPromptCache, selectedClaudeCacheTtl, wirePromptCache } from "./prompt-cache.ts";
import { cacheHitRate, mergeReportedUsage, normalizeUsage } from "./request-accounting.ts";

const base = "https://aihubmix.com/v1";
const model = "claude-opus-5-5";
const history: ApiMessage[] = [
  { role: "user", content: "旧问题" }, { role: "assistant", content: "旧回复" },
  { role: "user", content: "现在的问题" },
];
const messages: ApiMessage[] = [
  { role: "system", content: "稳定人设与世界书 ".repeat(300) }, ...history,
];
const directives = (body: unknown) => JSON.stringify(body).match(/"cache_control":\{[^{}]*\}/g) ?? [];

test("selectable TTL is conservative, defaults to 5m, and is isolated by upstream/protocol", () => {
  assert.equal(claudeCacheTtlRoute(base, model, "openai", true), "aihubmix:openai");
  assert.equal(claudeCacheTtlRoute(base, model, "anthropic"), "aihubmix:anthropic");
  assert.equal(claudeCacheTtlRoute("https://api.anthropic.com", model, "anthropic"), "anthropic");
  assert.equal(claudeCacheTtlRoute("https://openrouter.ai/api/v1", "anthropic/" + model), "openrouter:openai");
  assert.equal(claudeCacheTtlRoute(base, model), undefined);
  assert.equal(claudeCacheTtlRoute(base, model, "anthropic", false), undefined);
  assert.equal(claudeCacheTtlRoute(base, "gemini-4", "openai", true), undefined);
  assert.equal(claudeCacheTtlRoute(base, "claude-sonnet-4-0", "openai", true), undefined);
  assert.equal(claudeCacheTtlRoute("https://aihubmix.com.example/v1", model, "openai", true), undefined);
  assert.equal(claudeCacheTtlRoute("http://aihubmix.com/v1", model, "openai", true), undefined);
  const upstream = { customBaseUrl: base, upstreamModel: model, upstreamClaudeCache: true };
  assert.equal(selectedClaudeCacheTtl(upstream), "5m");
  assert.equal(selectedClaudeCacheTtl(upstream, {"aihubmix:openai": "1h"}), "1h");
  assert.equal(selectedClaudeCacheTtl({ ...upstream, upstreamProtocol: "anthropic" }, {"aihubmix:openai": "1h"}), "5m");
});

test("wire payload switches 5m → 1h → 5m without moving either breakpoint in both protocols", () => {
  for (const protocol of ["openai", "anthropic"] as const) {
    for (const ttl of ["5m", "1h", "5m"] as const) {
      const hint = planPromptCache(messages, history, "yisle-test", ttl);
      let trace: ClaudeCacheTrace | undefined;
      const observe = (value: ClaudeCacheTrace) => { trace = value; };
      const wire = protocol === "openai"
        ? wirePromptCache(messages, [], base, model, hint, true, observe)
        : anthropicPayload(model, 40, messages, [], hint, true, observe, base);
      const marks = directives(wire);
      assert.equal(marks.length, 2, `${protocol} ${ttl}`);
      assert.equal(marks.every((mark) => mark.includes('"ttl":"1h"') === (ttl === "1h")), true);
      assert.deepEqual(trace, {fixed:true, historyThrough:2, requestedTtl:ttl});
      assert.doesNotMatch(JSON.stringify(wire), /requestedTtl|historyThrough/);
    }
  }
});

test("unknown hosts do not receive explicit one-hour cache even with a stale hint", () => {
  const hint = planPromptCache(messages, history, "yisle-test", "1h");
  for (const payload of [
    wirePromptCache(messages, [], "https://other.example/v1", model, hint, true),
    anthropicPayload(model, 40, messages, [], hint, true, undefined, "https://other.example/v1"),
  ]) {
    assert.equal(directives(payload).length, 2);
    assert.doesNotMatch(JSON.stringify(payload), /"ttl"/);
  }
});

test("only explicit per-duration upstream usage confirms a write, without changing input accounting", async () => {
  const mix = normalizeUsage({
    prompt_tokens: 35979, completion_tokens: 75,
    claude_cache_tokens_details: { cache_read_input_tokens: 34121, cache_creation_input_tokens: 172,
      cache_write_5_minutes_input_tokens: 0, cache_write_1_hour_input_tokens: 172 },
  }, base)!;
  assert.equal(mix.prompt, 35979);
  assert.equal(cacheHitRate(mix)!.toFixed(1), "94.8");
  assert.equal(mix.cacheWritten1h, 172);
  assert.equal(mergeReportedUsage(mix,{completion:100})?.cacheWritten1h,172);
  assert.equal(normalizeUsage({prompt_tokens:4000,prompt_tokens_details:{cached_tokens:3999}},base)?.cacheWritten1h,undefined);

  const events = [
    {type:"message_start",message:{usage:{input_tokens:10,cache_read_input_tokens:1700,
      cache_creation_input_tokens:200,cache_creation:{ephemeral_5m_input_tokens:0,ephemeral_1h_input_tokens:200}}}},
    {type:"message_delta",usage:{output_tokens:8}},
    {type:"message_stop"},
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  const values: ChatDelta[] = [];
  await consumeAnthropicSse(new Response(events).body!, (delta) => values.push(delta));
  assert.deepEqual(values.filter((delta) => delta.usage).at(-1)?.usage, {
    prompt:1910,completion:8,cached:1700,total:1918,cacheWritten:200,cacheWritten5m:0,cacheWritten1h:200,
  });
});
