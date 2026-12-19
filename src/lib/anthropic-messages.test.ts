import assert from "node:assert/strict";
import test from "node:test";
import { anthropicEndpoint, anthropicHeaders, anthropicPayload, consumeAnthropicSse, consumeAnthropicWhole } from "./anthropic-messages.ts";
import { planPromptCache, wantsClaudeCache, wirePromptCache } from "./prompt-cache.ts";
import { createDeltaAccumulator } from "./tool-calls.ts";
import type { ApiMessage, ChatDelta } from "./chat-client.ts";

const model = "claude-sonnet-4-6";
const relay = "https://relay.example/tenant/v1";
const fixed: ApiMessage = { role: "system", content: "固定人设和世界书".repeat(800) };
const summary: ApiMessage = { role: "system", content: "摘要" };
const history: ApiMessage[] = [{ role: "user", content: "旧话" }, { role: "assistant", content: "旧回复" }, { role: "user", content: "新问题和实时状态" }];

test("Anthropic addresses and headers keep the specified host and do not embed a key", () => {
  assert.equal(anthropicEndpoint("https://api.anthropic.com", "messages"), "https://api.anthropic.com/v1/messages");
  assert.equal(anthropicEndpoint(relay + "/messages/", "models"), relay + "/models");
  assert.throws(() => anthropicEndpoint("https://relay.example?key=secret", "messages"));
  assert.equal(anthropicHeaders("synthetic-key")["x-api-key"], "synthetic-key");
});

test("OpenAI relay cache is opt-in, uses content blocks, and does not get an OpenRouter-only session id", () => {
  const messages = [fixed, summary, ...history];
  const hint = planPromptCache(messages, history, "yisle-demo");
  assert.equal(wantsClaudeCache(relay, model), false);
  assert.deepEqual(wirePromptCache(messages, [], relay, model, hint), { messages });
  const enabled = wirePromptCache(messages, [], relay, model, hint, true);
  assert.equal(enabled.session_id, undefined);
  assert.deepEqual(enabled.messages[0]!.content, [{type:"text", text:fixed.content, cache_control:{type:"ephemeral"}}]);
  assert.deepEqual(wirePromptCache(messages, [], "https://openrouter.ai/api/v1", "anthropic/claude-sonnet-4.6", hint, false), { messages });
});

test("Native marks only stable system and previous assistant; tool results follow matching tool_use IDs", () => {
  const messages = [fixed, summary, ...history];
  const hint = planPromptCache(messages, history, "yisle-demo");
  const tools = [{type:"function",function:{name:"lookup",parameters:{type:"object"}}}];
  const payload = anthropicPayload(model, 200, [...messages, {
    role:"assistant", content:"", tool_calls:[{id:"toolu_a",type:"function",function:{name:"lookup",arguments:'{"q":"tea"}'}}],
  }, {role:"tool",tool_call_id:"toolu_a",content:"answer"}], tools, hint);
  assert.equal(payload.system?.[0]?.text, fixed.content);
  assert.deepEqual(payload.system?.[0]?.cache_control, {type:"ephemeral"});
  assert.deepEqual(payload.messages[1]?.content[0]?.cache_control, {type:"ephemeral"});
  assert.equal(payload.messages[2]?.content[0]?.cache_control, undefined);
  assert.deepEqual(payload.tools?.[0]?.input_schema, {type:"object"});
  assert.deepEqual(payload.messages.at(-2)?.content, [{type:"tool_use",id:"toolu_a",name:"lookup",input:{q:"tea"}}]);
  assert.deepEqual(payload.messages.at(-1)?.content, [{type:"tool_result",tool_use_id:"toolu_a",content:[{type:"text",text:"answer"}]}]);
});

const event = (x: object) => "event: event\r\ndata: " + JSON.stringify(x) + "\r\n\r\n";
function stream(text: string) {
  return new ReadableStream<Uint8Array>({ start(c) {
    const bytes = new TextEncoder().encode(text);
    for (let i=0;i<bytes.length;i+=13) c.enqueue(bytes.slice(i,i+13));
    c.close();
  } });
}

test("Chunked SSE keeps cache read/write separate, assembles tool args, and does not add cumulative output twice", async () => {
  const sent: ChatDelta[] = [];
  const tools = createDeltaAccumulator();
  const packets = [
    {type:"message_start",message:{usage:{input_tokens:30,cache_creation_input_tokens:100,cache_read_input_tokens:800,output_tokens:1}}},
    {type:"content_block_start",index:0,content_block:{type:"text",text:""}},
    {type:"content_block_delta",index:0,delta:{type:"text_delta",text:"好"}},
    {type:"content_block_start",index:1,content_block:{type:"tool_use",name:"lookup",id:"toolu_a",input:{}}},
    {type:"content_block_delta",index:1,delta:{type:"input_json_delta",partial_json:'{"q":'}},
    {type:"content_block_delta",index:1,delta:{type:"input_json_delta",partial_json:'"咖啡"}'}},
    {type:"message_delta",delta:{stop_reason:"tool_use"},usage:{output_tokens:9}},
    {type:"message_stop"},
  ];
  await consumeAnthropicSse(stream(packets.map(event).join("")), (d) => { sent.push(d); tools.push({tool_calls:d.toolCalls}); });
  assert.equal(sent.map((d)=>d.content??"").join(""),"好");
  assert.equal(sent.filter((d)=>d.finishReason).at(-1)?.finishReason,"tool_calls");
  assert.deepEqual(sent.filter((d)=>d.usage).at(-1)?.usage,{prompt:930,cached:800,completion:9,total:939,cacheWritten:100});
  assert.deepEqual(tools.calls(),[{index:1,id:"toolu_a",name:"lookup",args:'{"q":"咖啡"}'}]);
  assert.equal(sent.at(-1)?.done,true);
});

test("whole responses and SSE errors are distinguished from clean completion", async () => {
  const sent: ChatDelta[]=[];
  consumeAnthropicWhole({content:[{type:"text",text:"hello"}],stop_reason:"end_turn"},(v)=>sent.push(v));
  assert.deepEqual(sent.map((v)=>v.content ?? v.finishReason ?? v.done),["hello","stop",true]);
  await consumeAnthropicSse(stream(event({type:"error",error:{message:"overloaded"}})),(v)=>sent.push(v));
  assert.equal(sent.at(-1)?.error,"overloaded");
  await consumeAnthropicSse(stream(event({type:"ping"})),(v)=>sent.push(v));
  assert.match(sent.at(-1)?.error ?? "",/提前断开/);
});
