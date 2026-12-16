import test from 'node:test';
import assert from 'node:assert/strict';
import { autoLinks, closeFact, isLive, planMemoryWrite, reinforce, sweepMemories } from './memory.ts';
import { coarseRecall, recallMemories } from './recall.ts';
import { coolingIds, sourceForTurn } from './memory-turn.ts';
import { constellations } from '../plugins/memory-universe/adapter/constellations.ts';
import type { Conversation, Memory, EmotionEventRecord } from './types';

const mem = (id:string, content:string):Memory => ({id, content, kind:'preference', createdAt:1, updatedAt:1,
  confidence:1, strength:1, links:[], tags:[], recallCount:0, status:'active'});
const coffee = {...mem('coffee','我喜欢喝咖啡'),tags:['咖啡']};
const tea = mem('tea','我喜欢喝奶茶');
test('coexisting preferences, reversals and subjective recollection',()=>{
  assert.deepEqual(planMemoryWrite([coffee],tea),{});
  assert.equal(planMemoryWrite([coffee],{content:'我喜欢喝咖啡。'}).duplicate,coffee);
  assert.equal(planMemoryWrite([coffee],{content:'我不喜欢喝咖啡了'}).previous,coffee);
  assert.deepEqual(planMemoryWrite([coffee],{content:'我不喜欢喝咖啡了',perspective:'scene'}),{});
  assert.deepEqual(planMemoryWrite([coffee],{content:'她不喜欢喝咖啡了'}),{});
  assert.deepEqual(autoLinks([coffee],mem('a','周末散步')),[]);
});
test('nightly cleanup protects different objects, pins, history and links',()=>{
  const list = [coffee,tea,{...coffee,id:'copy'}, {...coffee,id:'pin',pinned:true}, {...tea,id:'b',content:'看电影',links:['copy']}];
  const r=sweepMemories(list,{},10);
  assert.equal(r.list.length,5);
  assert.deepEqual(r.merged,[{keep:'coffee',drop:'copy'}]);
  assert.equal(r.list[3].status,'active');
  assert.deepEqual(r.list[4].links,['coffee']);
  assert.equal(reinforce([coffee,tea],['tea','coffee'],10)[0].links.length,0);
});
test('expired, future and equal-time cross-window caches',async()=>{
  const old=closeFact(coffee,30);
  const find=async (now:number,m:Memory)=> (await recallMemories('咖啡',{list:[m],semantic:false,now})).items.map(i=>i.memory.id);
  assert.deepEqual(await find(29,old),['coffee']);
  assert.deepEqual(await find(30,old),[]);
  assert.deepEqual(await find(29,{...old,id:'different'}),['different']);
  assert.deepEqual(await find(29,{...old,validFrom:32}),[]);
  assert.equal(isLive(old,31),false);
});
test('link improves candidate selection, never forces an answer', async()=>{
  const list=[{...coffee,links:['tea']}, ...Array.from({length:500},(_,i)=>({...mem(String(i),'无关'),updatedAt:100+i})),tea];
  assert.ok(coarseRecall(list,'咖啡').some(i=>i.memory.id==='tea'));
  const r=await recallMemories('咖啡',{list,semantic:false});
  assert.deepEqual(r.items.map(i=>i.memory.id),['coffee']);
});
const chat = {id:'c',messages:[{id:'u',role:'user',content:'一起把星云做出来了',createdAt:1000},
  {id:'a',role:'assistant',content:'好',createdAt:2000,recallIds:['coffee']},{id:'b',role:'assistant',content:'',createdAt:3000}],
  summary:{title:'小岛',text:'完成星云',updatedAt:2000,upToIndex:2,blocks:[{text:'做好了星云',tags:['Yisle'],source:{messageId:'u',quote:'把星云做出来了'}}]}} as Conversation;
const turn={conversationId:'c',messageId:'a'};
test('cooldown is scoped to successful replies, explicit recall bypasses it',()=>{
  assert.ok(coolingIds(chat.messages,'b','晚安').has('coffee'));
  assert.equal(coolingIds(chat.messages,'b','还记得吗').size,0);
  assert.equal(coolingIds(chat.messages.map(m=>({...m,requestError:'failed'})),'b','晚安').size,0);
});
test('only unique verbatim evidence from the right daily window can bind',()=>{
  const source=sourceForTurn(chat,turn,'把星云做出来了')!;
  assert.equal(source.origin?.messageId,'u');
  assert.equal(sourceForTurn(chat,turn,'编造的原话')?.origin,undefined);
  assert.equal(sourceForTurn({...chat,incognito:true},turn),undefined);
  const scene:Memory={...mem('s','我的感受'),perspective:'scene',origin:source.origin};
  const emotions=[{turn:source.turn,primaryEmotion:'开心'}] as EmotionEventRecord[];
  const d=constellations([scene],[chat],emotions);
  assert.deepEqual(d.memories.map(s=>[s.category,s.arc,s.feeling,s.summaryTitle]),[['scene','Yisle','开心','小岛'],['event','Yisle','开心','小岛']]);
  assert.equal(d.relationships.length,1);
  for(const c of [{...chat,incognito:true},{...chat,storyId:'plot'},{...chat,messages:[]}]) {
    const clean=constellations([scene],[c],emotions);
    assert.equal(clean.memories.length,1);
    assert.equal(clean.memories[0].quote,undefined);
    assert.equal(clean.memories[0].feeling,undefined);
  }
});
