import {createServer} from "node:https";
import {X509Certificate, randomUUID} from "node:crypto";
import {readFileSync,writeFileSync,renameSync,mkdirSync,realpathSync,statSync,unlinkSync} from "node:fs";
import {resolve,join,basename} from "node:path";
import {createInterface} from "node:readline";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {networkInterfaces} from "node:os";
import {createPairing,isPrivateIpv4} from "./private-pairing.mjs";
import {createTaskController} from "./task-controller.mjs";
import {createLanRouter} from "./lan-router.mjs";

const [host, portText, certFile, keyFile, projectDir, stateDir] = process.argv.slice(2);
const port = Number(portText);
try {
  if (!isPrivateIpv4(host) || !Object.values(networkInterfaces()).flat().some(x=>x?.address===host) ||
      !Number.isInteger(port) || port<1024 || port>65535 || !certFile || !keyFile || !projectDir || !stateDir) {
    throw new Error("用法：node workspace-host/start.mjs <本机局域网IPv4> <端口> <cert.pem> <key.pem> <项目目录> <私有状态目录>");
  }
  const root=realpathSync(projectDir), state=resolve(stateDir);
  if (!statSync(root).isDirectory()) throw new Error("项目目录无效");
  mkdirSync(state,{recursive:true,mode:0o700});
  const lock=join(state,"running.lock");
  writeFileSync(lock,String(process.pid),{flag:"wx",mode:0o600});
  process.once("exit",()=>{try{unlinkSync(lock);}catch{}});
  const cert=readFileSync(certFile), key=readFileSync(keyFile), x509=new X509Certificate(cert);
  if (x509.checkIP(host)!==host || Date.parse(x509.validTo)<=Date.now() || Date.parse(x509.validFrom)>Date.now()) {
    throw new Error("证书必须有效，并包含本机选定 IP 的 SAN");
  }
  const proj={id:"project-"+Buffer.from(root).toString("base64url").slice(-48),name:basename(root).slice(0,80)};
  function restore(file){
    try {return JSON.parse(readFileSync(join(state,file),"utf8"));}
    catch(err){if(err.code==="ENOENT")return [];throw err;}
  }
  function save(file,data){
    const target=join(state,file), tmp=target+"."+randomUUID()+".tmp";
    try {writeFileSync(tmp,JSON.stringify(data),{flag:"wx",mode:0o600,flush:true});renameSync(tmp,target);}
    finally {try {unlinkSync(tmp);} catch {}}
  }
  const pairs=createPairing({initial:restore("pairings.json"),write:r=>save("pairings.json",r)});
  let rows=restore("tasks.json");
  const runGit=promisify(execFile);
  const tasks=createTaskController({
    projects:[proj.id],initial:rows,
    persist(row){const next=[...rows.filter(r=>r.id!==row.id),row];save("tasks.json",next);rows=next;},
    async readBranch(id,signal){
      if(id!==proj.id || realpathSync(projectDir)!==root) throw new Error("PROJECT_CHANGED");
      const env={...process.env};
      for(const k of Object.keys(env)) if(k.toUpperCase().startsWith("GIT_")) delete env[k];
      const options={cwd:root,signal,env,windowsHide:true,timeout:5000,maxBuffer:8192};
      const top=await runGit("git",["rev-parse","--show-toplevel"],options);
      if(realpathSync(top.stdout.trim())!==root) throw new Error("CHOOSE_REPOSITORY_ROOT");
      const branch=await runGit("git",["rev-parse","--abbrev-ref","HEAD"],options);
      return branch.stdout.trim()==="HEAD"?"未检出分支":branch.stdout.trim();
    }
  });
  const server=createServer({cert,key,minVersion:"TLSv1.2",requestTimeout:10000,headersTimeout:5000,
    maxHeaderSize:8192},createLanRouter({pairs,tasks,projects:[proj]}));
  server.maxConnections=16;
  server.on("error",err=>{console.error("无法开启工作区："+err.message);process.exit(1);});
  server.listen(port,host,()=>{
    console.log("工作区："+host+":"+port);
    console.log("证书 SHA-256："+x509.fingerprint256);
    console.log("命令：pair / list / approve <任务ID> / revoke <设备ID> / quit");
  });
  const input=createInterface({input:process.stdin,output:process.stdout});
  input.on("line",async line=>{
    const [cmd,id,...extra]=line.trim().split(/\s+/);
    if(extra.length)return;
    try {
      if(cmd==="pair"&&!id)console.log("五分钟有效的一次性配对码："+pairs.issueLocal().code);
      else if(cmd==="list"&&!id)console.table(rows.filter(r=>r.state==="awaiting-approval").map(r=>({任务:r.id,设备:r.device,项目:proj.name,权限:r.action})));
      else if(cmd==="approve"&&id)console.log("任务结果：",await tasks.approveLocal(id));
      else if(cmd==="revoke"&&id)console.log(pairs.revokeLocal(id)?"已撤销":"设备不存在");
      else if(cmd==="quit"&&!id)input.close();
    } catch(err){console.log("操作未完成：",err.message);}
  });
  input.on("close",()=>server.close(()=>process.exit(0)));
  process.on("SIGINT",()=>input.close());
} catch(e){console.error(e.message); process.exitCode=1;}
