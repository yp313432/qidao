import assert from "node:assert/strict";
import test from "node:test";
import { planPromptCache, wirePromptCache, markHistoryVolatile, type ClaudeCacheTrace } from "./prompt-cache.ts";
import { anthropicPayload } from "./anthropic-messages.ts";
import { mergeUserMessages } from "./chat-send-queue.ts";
import type { ApiMessage } from "./chat-client.ts";

const model="claude-opus-5-5";
const openai="https://aihubmix.com/v1";
const fixed: ApiMessage = {role:"system",content:"稳定人设与世界书 ".repeat(300)};
const before: ApiMessage[] = [{role:"user",content:"这是旧消息"}, {role:"assistant",content:"旧回复"}];
const after: ApiMessage[] = [{role:"user",content:"这是图之后的旧消息"}, {role:"assistant",content:"图之后的旧回复"}];
const latest: ApiMessage = {role:"user",content:"当轮问题和每轮变化的动态状态"};
const image = (url: string): ApiMessage => ({role:"user",content:[
  {type:"text",text:"这张图以前发过"},{type:"image_url",image_url:{url}},
]});
function fixture(middle: ApiMessage, ended = after) {
  const history = mergeUserMessages([...before, middle, ...ended, latest]);
  const messages = [fixed, ...history], hint = planPromptCache(messages, history, "yisle-test");
  let oaiTrace: ClaudeCacheTrace|undefined, nativeTrace: ClaudeCacheTrace|undefined;
  const open = wirePromptCache(messages,[],openai,model,hint,true,tr=>{oaiTrace=tr;});
  const native = anthropicPayload(model,30,messages,[],hint,true,tr=>{nativeTrace=tr;});
  assert.deepEqual(nativeTrace,oaiTrace);
  return {open,native,trace:oaiTrace};
}

test("immutable image stays at its original location, and the second breakpoint advances across it on the next turn",()=>{
  const picture=image("data:image/png;base64,iVBORw0KGgo=");
  const first=fixture(picture);
  const next=fixture(picture,[...after,{role:"user",content:"又一条稳定消息"},{role:"assistant",content:"再一条完整回复"}]);
  assert.deepEqual(first.trace,{fixed:true,historyThrough:4});
  assert.deepEqual(next.trace,{fixed:true,historyThrough:6});
  assert.deepEqual(first.open.messages[3]?.content, next.open.messages[3]?.content);
  assert.equal(first.native.messages[2]?.content.some(x=>x.type==="image"),true);
  assert.equal(typeof first.open.messages.at(-1)?.content,"string");
  assert.equal(first.native.messages.at(-1)?.content.at(-1)?.cache_control,undefined);
  assert.doesNotMatch(JSON.stringify(first.open),/historyThrough|stoppedAt/);
  assert.doesNotMatch(JSON.stringify(first.native),/historyThrough|stoppedAt/);
});

test("mutable image URLs, file receipts, and unfinished replies still stop the rolling prefix with the right reason",()=>{
  for(const [middle,reason] of [
    [image("https://example.invalid/changes.png"),"unstable-content"],
    [markHistoryVolatile({role:"user",content:"暂不把这份文件当成固定原文"} as ApiMessage,"attachment"),"attachment"],
    [markHistoryVolatile({role:"user",content:"上一轮没有完成"} as ApiMessage,"unfinished"),"unfinished"],
  ] as const) {
    const hit=fixture(middle);
    assert.deepEqual(hit.trace,{fixed:true,historyThrough:2,stoppedAt:{historyMessage:3,reason}});
  }
});

test("if selected history changed after planning the rolling mark is omitted from the actual wire trace",()=>{
  const history=[...before, ...after,latest];
  const hint=planPromptCache([fixed,...history],history,"yisle-test");
  const rewritten=[fixed, history[0]!, {...history[1]!,content:"已编辑"},...history.slice(2)];
  let trace: ClaudeCacheTrace|undefined;
  wirePromptCache(rewritten,[],openai,model,hint,true,t=>{trace=t;});
  assert.deepEqual(trace,{fixed:true});
});
