import assert from "node:assert/strict";
import test from "node:test";
import { markHistoryVolatile, planPromptCache, wirePromptCache } from "./prompt-cache.ts";
import { dailyCacheChain, dailyRolloverView, makeDailyRollover, rolloverSummaryIndices } from "./chat-rollover.ts";
import { queryRecordPreview } from "./record-query.ts";
import { storyCategoryLookup } from "./story-cache-tools.ts";
import type { ChatMessage, Conversation } from "./types.ts";

const base = "https://openrouter.ai/api/v1";
const model = "anthropic/claude-sonnet-4.6";
const fixed = { role: "system", content: "常驻设定".repeat(400) };
const summary = { role: "system", content: "摘要一" };
const past = [{ role: "user", content: "我的旧话" }, { role: "assistant", content: "已经保存的回复" }];
const now = { role: "user", content: "新问句与实时动态" };
const marker = (m: { content: unknown }) => Array.isArray(m.content) && Boolean(m.content[0]?.cache_control);

test("only documented route receives fixed and rolling marks; future content is never marked", () => {
  const history = [...past, now];
  const messages = [fixed, summary, ...history];
  const hint = planPromptCache(messages, history, "yisle-daily");
  assert.deepEqual(wirePromptCache(messages, [], base, model, hint).messages.map(marker), [true,false,false,true,false]);
  const rewrite = [fixed, { ...summary, content: "摘要二" }, ...history];
  assert.deepEqual(wirePromptCache(rewrite, [], base, model, hint).messages.map(marker), [true,false,false,false,false]);
  for (const other of ["https://api.openai.com/v1", "https://openrouter.ai.fake.example/api/v1"]) {
    assert.deepEqual(wirePromptCache(messages, [], other, model, hint), { messages });
  }
  assert.deepEqual(wirePromptCache(messages, [], base, "openai/gpt-5", hint), { messages });
  assert.equal(typeof messages[0]!.content,"string");
  const raw = [...past, markHistoryVolatile({ role: "user", content: "附件" }), {role:"assistant",content:"附件回复"}, now];
  assert.equal(planPromptCache([fixed, ...raw], raw, "yisle-daily")?.rolling?.index, 2);
});

const msg = (id: string, role: ChatMessage["role"]): ChatMessage => ({ id, role, content: id, thinking: "", thinkingDurationMs: 0, createdAt: 1 });
const conv = (id: string, messages: ChatMessage[]): Conversation => ({ id, title:id, messages, createdAt:1, updatedAt:1, pinned:false, incognito:false });
test("daily new window retains original post-summary messages past 16, not copies or synthetic user prompts", () => {
  const history = Array.from({length:40},(_,i)=>msg(String(i),i%2?"assistant":"user"));
  const prior = {...conv("prior",history), summary:{text:"旧摘要",upToIndex:4,covered:4,tokens:10,sourceTokens:20,updatedAt:1}};
  const next = {...conv("next",[msg("new","user")]),rollover:makeDailyRollover(prior)};
  const view = dailyRolloverView(next,[prior,next]);
  assert.equal(view.summary?.text,"旧摘要");
  assert.equal(view.messages.length,37);
  assert.equal(view.messages[0],history[4]);
  assert.equal(dailyCacheChain(next),dailyCacheChain(prior));
  assert.deepEqual(rolloverSummaryIndices(next,view.carried,16),{upToIndex:0,rolloverCovered:16});
  const compact = {...next,summary:{...prior.summary,text:"新摘要",upToIndex:0,rolloverCovered:16}};
  assert.equal(dailyRolloverView(compact,[prior,compact]).messages[0],history[20]);
  assert.equal(makeDailyRollover({...prior,incognito:true}),undefined);
});

test("tool record previews return stable IDs and exact lookup; story cannot see unrelated files", () => {
  const records = [
    {id:"one",text:"a".repeat(100)+"猫"+"b".repeat(100),at:+new Date(2026,11,14)},
    {id:"two",text:"另一天的猫",at:+new Date(2026,11,15)},
  ];
  const slice = JSON.parse(queryRecordPreview(records,{query:"猫",from:"2026-12-14",to:"2026-12-14"}));
  assert.equal(slice.matches,1);
  assert.match(slice.records[0].preview,/猫/);
  assert.equal(JSON.parse(queryRecordPreview(records,{id:"one"})).record.text,records[0]!.text);
  assert.equal(JSON.parse(queryRecordPreview(records,{from:"2026-02-30"})).ok,false);
  const scope = { allowedMessageIds:new Set(["own"]), entries:[],
    files:["own","other"].map((id)=>({id:`generated:${id}:0`,title:id,kind:"html" as const,source:"",updatedAt:1})) };
  assert.deepEqual(JSON.parse(storyCategoryLookup("剧本文件",scope)).files.map((file: {title:string}) => file.title),["own"]);
});
