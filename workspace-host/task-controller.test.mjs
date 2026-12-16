import assert from "node:assert/strict";
import test from "node:test";
import {createTaskController} from "./task-controller.mjs";

test("requires local approval, denies paths and arbitrary actions, isolates devices", async () => {
  const calls = [];
  const records = [];
  const c = createTaskController({projects:["home"],readBranch:async (project)=>{ calls.push(project);return "main"; },persist:x=>records.push(x)});
  const request={requestId:"42",project:"home",action:"git.currentBranch"};
  for (const extra of [{action:"shell.exec"},{cwd:"/tmp"},{project:".."}]) assert.throws(()=>c.submit("A",{...request,...extra}),/INVALID_TASK/);
  const row=c.submit("A",request);
  assert.equal(c.submit("A",request).id,row.id);
  assert.throws(()=>c.submit("A",{...request,action:"demo.ping"}),/CONFLICT/);
  assert.equal(c.get("A",row.id).state,"awaiting-approval");
  assert.deepEqual(calls,[]);
  assert.throws(()=>c.get("B",row.id),/NOT_FOUND/);
  assert.throws(()=>c.stop("B",row.id),/NOT_FOUND/);
  assert.equal((await c.approveLocal(row.id)).result,"main");
  assert.deepEqual(calls,["home"]);
  assert.deepEqual(records.map(x=>x.state),["awaiting-approval","running","done"]);
});
test("stop prevents a late read from overriding terminal state; approval expires",async()=>{
  let clock=0, finish;
  const c=createTaskController({projects:["home"],persist:()=>{},now:()=>clock,readBranch:()=>new Promise(resolve=>{finish=resolve;})});
  const expired=c.submit("A",{requestId:"1",project:"home",action:"demo.ping"});
  clock=300_000;
  assert.equal((await c.approveLocal(expired.id)).state,"expired");
  const row=c.submit("A",{requestId:"2",project:"home",action:"git.currentBranch"});
  const execution=c.approveLocal(row.id);
  assert.equal(c.stop("A",row.id).state,"stopped");
  finish("main");
  assert.equal((await execution).state,"stopped");
});

test("process restart preserves task identity but cancels old approval", async()=>{
  let saved = [];
  const persist = row => { saved = [...saved.filter(x=>x.id!==row.id),row]; };
  const options={projects:["home"],readBranch:()=>{throw Error("must not resume");},persist};
  const a=createTaskController(options);
  const request={requestId:"1",project:"home",action:"git.currentBranch"};
  const row=a.submit("A",request);
  const b=createTaskController({...options,initial:saved});
  assert.equal(b.submit("A",request).id,row.id);
  assert.equal(b.list("A")[0].interruption,"host-restarted");
  assert.deepEqual(b.list("B"),[]);
  await assert.rejects(b.approveLocal(row.id),/NOT_AWAITING_APPROVAL/);
});
