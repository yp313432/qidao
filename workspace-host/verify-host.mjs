import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,readFileSync,mkdirSync} from "node:fs";
import {networkInterfaces,tmpdir} from "node:os";
import {join} from "node:path";
import {spawn,execFileSync} from "node:child_process";
import {request} from "node:https";
import {createServer} from "node:net";
import {isPrivateIpv4} from "./private-pairing.mjs";
let host;
try { host=Object.values(networkInterfaces()).flat().find(n=>n&&isPrivateIpv4(n.address))?.address; } catch { /* sandbox may hide interfaces */ }

test("private HTTPS host: pair, approve locally, return Git branch, reconnect after restart",{skip:!host,timeout:20000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),"yisle-workspace-"));
  let proc;
  const repo=join(dir,"project"), state=join(dir,"state");
  try {
    mkdirSync(repo);
    execFileSync("git",["init","-b","fixture",repo]);
    execFileSync("git",["-C",repo,"-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-m","fixture"]);
    const cert=join(dir,"cert.pem"), key=join(dir,"key.pem");
    execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=Yisle Fixture","-addext",`subjectAltName=IP:${host}`,"-keyout",key,"-out",cert],{stdio:"ignore"});
    const reservation=createServer();
    const port=await new Promise((resolve,reject)=>{reservation.once("error",reject);reservation.listen(0,host,()=>{const p=reservation.address().port;reservation.close(()=>resolve(p));});});
    let output="";
    const wait=async pattern=>{
      for(let i=0;i<80;i++){const match=pattern.exec(output);if(match)return match;if(proc.exitCode!==null)throw new Error(output);await new Promise(r=>setTimeout(r,50));}
      throw new Error("host response deadline");
    };
    const start=async()=>{
      output="";
      proc=spawn(process.execPath,["workspace-host/start.mjs",host,String(port),cert,key,repo,state],{stdio:"pipe"});
      proc.stdout.on("data",d=>{output+=d;});proc.stderr.on("data",d=>{output+=d;});
      await wait(/证书 SHA-256/);
    };
    const stop=async()=>{const child=proc;await new Promise(resolve=>{child.once("exit",resolve);child.stdin.end("quit\n");});};
    const call=(path,method="GET",token,body,trust=true)=>new Promise((resolve,reject)=>{
      const opts={hostname:host,port,path,method,ca:trust?readFileSync(cert):undefined,headers:{"Content-Type":"application/json",...(token?{Authorization:`Bearer ${token}`}:{})}};
      const req=request(opts,res=>{let data="";res.setEncoding("utf8");res.on("data",s=>{data+=s;});res.on("end",()=>resolve({status:res.statusCode,data:JSON.parse(data)}));});
      req.on("error",reject); req.end(body?JSON.stringify(body):undefined);
    });
    await start();
    await assert.rejects(call("/v1/projects","GET",undefined,undefined,false));
    proc.stdin.write("pair\n");
    const [,code]=await wait(/一次性配对码：([A-Za-z0-9_-]{43})/);
    const pairing=await call("/v1/pair","POST",undefined,{code});
    assert.equal(pairing.status,200);
    const {token}=pairing.data;
    const project=(await call("/v1/projects","GET",token)).data.projects[0].id;
    const task=(await call("/v1/tasks","POST",token,{requestId:"safe-branch",project,action:"git.currentBranch"})).data;
    assert.equal(task.state,"awaiting-approval");
    proc.stdin.write(`approve ${task.id}\n`);
    await wait(/fixture/);
    assert.equal((await call("/v1/tasks/"+task.id,"GET",token)).data.result,"fixture");
    await stop();await start();
    assert.equal((await call("/v1/tasks","GET",token)).data.tasks[0].result,"fixture");
    await stop();
  } finally {if(proc&&proc.exitCode===null)proc.kill();rmSync(dir,{recursive:true,force:true});}
});
