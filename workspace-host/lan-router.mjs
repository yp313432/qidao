import {isPrivateIpv4} from "./private-pairing.mjs";

const MAX_BYTES = 4096;
const AUTH = /^Bearer ([A-Za-z0-9_-]{43})$/;
const TASK = /^\/v1\/tasks\/([a-f0-9-]{36})(\/stop)?$/;

async function jsonBody(req) {
  if (String(req.headers["content-type"] ?? "").split(";")[0] !== "application/json") throw new Error("INVALID_BODY");
  let count=0, chunks=[];
  for await (const part of req) {
    count+=part.length;
    if(count>MAX_BYTES) throw new Error("INVALID_BODY");
    chunks.push(part);
  }
  let body;
  try {body=JSON.parse(Buffer.concat(chunks));} catch {throw new Error("INVALID_BODY");}
  if (!body || typeof body!=="object" || Array.isArray(body)) throw new Error("INVALID_BODY");
  return body;
}

// Pass this only to an HTTPS server. The network API cannot issue invitations,
// approve tasks, change projects, run arbitrary commands, or access host files.
export function createLanRouter({pairs,tasks,projects}) {
  return async function route(req,res) {
    const send=(status,data)=>{
      if(res.destroyed || res.headersSent) return;
      res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
      res.end(JSON.stringify(data));
    };
    if (!req.socket.encrypted || !isPrivateIpv4(req.socket.remoteAddress) || req.headers.origin) return send(403,{error:"PRIVATE_NATIVE_CLIENT_ONLY"});
    const method=req.method,path=req.url;
    try {
      if (path==="/v1/pair" && method==="POST") {
        const body=await jsonBody(req);
        if (Object.keys(body).length!==1 || !Object.hasOwn(body,"code")) return send(400,{error:"INVALID_BODY"});
        return send(200,pairs.redeem(body.code));
      }
      const token=AUTH.exec(req.headers.authorization ?? "")?.[1];
      const device=token && pairs.authenticate(token);
      if (!device) return send(401,{error:"NOT_PAIRED"});
      if(path==="/v1/projects" && method==="GET") return send(200,{projects:projects.map(p=>({id:p.id,name:p.name}))});
      if(path==="/v1/tasks" && method==="GET") return send(200,{tasks:tasks.list(device)});
      if(path==="/v1/tasks" && method==="POST") {
        const body=await jsonBody(req);
        // Recheck authentication after consuming a streamed body.
        if(pairs.authenticate(token)!==device) return send(401,{error:"NOT_PAIRED"});
        return send(200,tasks.submit(device,body));
      }
      const match=TASK.exec(path??"");
      if(match && !match[2] && method==="GET") return send(200,tasks.get(device,match[1]));
      if(match?.[2] && method==="POST") return send(200,tasks.stop(device,match[1]));
      return send(404,{error:"NOT_FOUND"});
    } catch (error) {
      if(["INVALID_TASK","INVALID_BODY"].includes(error?.message)) return send(400,{error:error.message});
      if(error?.message==="PAIRING_DENIED") return send(401,{error:"PAIRING_DENIED"});
      if(error?.message==="TASK_NOT_FOUND") return send(404,{error:"TASK_NOT_FOUND"});
      if(["REQUEST_ID_CONFLICT","DEVICE_LIMIT","TASK_LIMIT"].includes(error?.message)) return send(409,{error:error.message});
      return send(500,{error:"HOST_ERROR"});
    }
  };
}
