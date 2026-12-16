import assert from "node:assert/strict";
import test from "node:test";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {createServer,request} from "node:https";
import {createPairing} from "./private-pairing.mjs";
import {createTaskController} from "./task-controller.mjs";
import {createLanRouter} from "./lan-router.mjs";
test("HTTPS loopback fixture with simulated private peer: pair, submit, approve and read",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"yisle-tls-fixture-"));
  let server;
  try {
    const cert=join(dir,"cert.pem"),key=join(dir,"key.pem");
    execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=Fixture","-addext","subjectAltName=IP:127.0.0.1","-keyout",key,"-out",cert],{stdio:"ignore"});
    const ca=readFileSync(cert), pairs=createPairing({write:()=>{}});
    const tasks=createTaskController({projects:["paper"],persist:()=>{},readBranch:async()=> "local-fixture"});
    const route=createLanRouter({pairs,tasks,projects:[{id:"paper",name:"Paper"}]});
    // Transport really uses TLS over loopback; only the source address is faked
    // in this fixture. The production server never populates peer metadata itself.
    server=createServer({cert:ca,key:readFileSync(key),minVersion:"TLSv1.2"},(req,res)=>route({
      headers:req.headers, method:req.method,url:req.url, socket:{encrypted:req.socket.encrypted,remoteAddress:"192.168.4.2"},
      [Symbol.asyncIterator]:()=>req[Symbol.asyncIterator]()
    },res));
    await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
    const call=(path,method="GET",token,body,trust=true)=>new Promise((resolve,reject)=>{
      const req=request({hostname:"127.0.0.1",port:server.address().port,path,method,ca:trust?ca:undefined,
        headers:{"Content-Type":"application/json",...(token?{Authorization:`Bearer ${token}`}:{})}
      },res=>{let data="";res.setEncoding("utf8");res.on("data",d=>{data+=d;});res.on("end",()=>resolve([res.statusCode,JSON.parse(data)]));});
      req.on("error",reject);
      req.end(body?JSON.stringify(body):undefined);
    });
    await assert.rejects(call("/v1/tasks","GET",undefined,undefined,false));
    const [,pair]=await call("/v1/pair","POST",undefined,{code:pairs.issueLocal().code});
    const [,task]=await call("/v1/tasks","POST",pair.token,{requestId:"x1",project:"paper",action:"git.currentBranch"});
    assert.equal(task.state,"awaiting-approval");
    assert.equal((await call(`/v1/tasks/${task.id}/approve`,"POST",pair.token))[0],404);
    await tasks.approveLocal(task.id);
    assert.equal((await call(`/v1/tasks/${task.id}`,"GET",pair.token))[1].result,"local-fixture");
  } finally { if(server?.listening) await new Promise(ok=>server.close(ok));rmSync(dir,{recursive:true,force:true}); }
});
