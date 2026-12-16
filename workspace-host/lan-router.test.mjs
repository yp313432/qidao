import assert from "node:assert/strict";
import test from "node:test";
import {createLanRouter} from "./lan-router.mjs";
import {createPairing} from "./private-pairing.mjs";
import {createTaskController} from "./task-controller.mjs";
function setup(){
  const pairs=createPairing({write:()=>{}});
  const tasks=createTaskController({projects:["home"],persist:()=>{},readBranch:async()=> "main"});
  const route=createLanRouter({pairs,tasks,projects:[{id:"home",name:"Project",path:"must stay local"}]});
  const request=async (method,url,{token,body,origin,encrypted=true,address="192.168.1.42"}={})=>{
    const req={method,url,socket:{encrypted,remoteAddress:address},headers:{'content-type':'application/json',authorization:token&&("Bearer "+token),origin},
      async *[Symbol.asyncIterator](){if(body!==undefined) yield Buffer.from(JSON.stringify(body));}};
    const res={writeHead(status){this.status=status;this.headersSent=true;},end(b){this.body=JSON.parse(b);}};
    await route(req,res);return res;
  };
  return {pairs,tasks,request};
}
test("requires LAN TLS and rejects web origins",async()=>{
  const {request}=setup();
  for(const o of [{encrypted:false},{address:"8.8.8.8"},{origin:"https://example.test"}]) assert.equal((await request("POST","/v1/pair",o)).status,403);
});
test("allows pairing and queued task; no network approval or cross-device lookup",async()=>{
  const {pairs,tasks,request}=setup();
  assert.equal((await request("GET","/v1/tasks")).status,401);
  const {body:{token}}=await request("POST","/v1/pair",{body:{code:pairs.issueLocal().code}});
  assert.deepEqual((await request("GET","/v1/projects",{token})).body,{projects:[{id:"home",name:"Project"}]});
  const {body:row}=await request("POST","/v1/tasks",{token,body:{requestId:"v1",action:"git.currentBranch",project:"home"}});
  assert.equal(row.state,"awaiting-approval");
  assert.equal((await request("POST",`/v1/tasks/${row.id}/approve`,{token})).status,404);
  const second=pairs.redeem(pairs.issueLocal().code).token;
  assert.equal((await request("GET",`/v1/tasks/${row.id}`,{token:second})).status,404);
  await tasks.approveLocal(row.id);
  assert.equal((await request("GET",`/v1/tasks/${row.id}`,{token})).body.result,"main");
});
