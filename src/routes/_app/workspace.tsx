import { createFileRoute, Link } from "@tanstack/react-router";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { KButton } from "@/components/ui-kit";

type Task = { id: string; requestId: string; action: string; state: string; result?: string; interruption?: string };
type Project = { id: string; name: string };
type Kind = "demo.ping" | "git.currentBranch";
const actions: Record<string, string> = { "demo.ping": "测试连接", "git.currentBranch": "只读：查看 Git 分支" };
const labels: Record<string, string> = { "awaiting-approval": "等电脑确认", running: "执行中", done: "完成",
  stopped: "已停止", expired: "已过期", failed: "失败" };
const bridge = registerPlugin<{
  status(): Promise<{ paired: boolean; host: string; deviceId: string }>;
  pair(options: { host: string; port: number; fingerprint: string; code: string }): Promise<{ deviceId: string }>;
  forget(): Promise<void>;
  command(options: { operation: "projects" | "tasks" | "submit" | "stop"; id?: string; kind?: Kind; project?: string; requestId?: string }):
    Promise<{ projects?: Project[]; tasks?: Task[] } & Partial<Task>>;
}>("YisleWorkspace");
export const Route = createFileRoute("/_app/workspace")({ component: WorkspacePage });

function WorkspacePage() {
  const available = Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("YisleWorkspace");
  const [paired, setPaired] = useState(false);
  const [host, setHost] = useState("");
  const [port, setPort] = useState("7849");
  const [fingerprint, setFingerprint] = useState("");
  const [code, setCode] = useState("");
  const [verified, setVerified] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [project, setProject] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const request = useRef<{kind: Kind; project: string; id: string} | null>(null);

  const refresh = useCallback(async () => {
    const p = await bridge.command({operation: "projects"});
    const r = await bridge.command({operation: "tasks"});
    const list = p.projects ?? [];
    setProjects(list);
    setProject(old => list.some(item => item.id === old) ? old : list[0]?.id ?? "");
    setTasks((r.tasks ?? []).slice().reverse());
  }, []);
  useEffect(() => {
    if (!available) return;
    bridge.status().then(async s => {
      setPaired(s.paired);
      if (s.paired) { setHost(s.host); await refresh(); }
    }).catch(() => setNote("暂时连不上电脑，可以点重连。"));
  }, [available, refresh]);

  async function act(run: () => Promise<void>) {
    setBusy(true); setNote("");
    try { await run(); }
    catch (e) { setNote(e instanceof Error ? e.message : "操作失败，请检查连接。"); }
    finally { setBusy(false); }
  }
  async function submit(kind: Kind) {
    const old = request.current;
    const id = old?.kind === kind && old.project === project ? old.id : crypto.randomUUID();
    request.current = {kind, project, id};
    await bridge.command({operation: "submit", kind, project, requestId: id});
    await refresh();
    request.current = null;
    setNote("已提交。请在电脑确认这条任务，再点刷新结果。");
  }

  return <main className="mx-auto flex w-full max-w-lg flex-col gap-4 p-5">
    <header className="flex items-center gap-4">
      <Link to="/" className="k-hint">返回对话</Link>
      <h1 className="text-2xl font-semibold">工作区</h1>
    </header>
    <p className="k-hint">{!available ? "请在 Android 版使用局域网工作区。" : paired ? "已保存电脑配对。断线后可重连查看原任务。" : "先在电脑开启工作区，手机与电脑连接同一个 Wi-Fi。"}</p>
    {available && (paired ? <section className="k-card flex flex-col gap-3">
      <p>电脑：{host}</p>
      <div className="flex flex-wrap gap-2">
        <KButton disabled={busy} onClick={() => void act(refresh)}>重连 / 刷新结果</KButton>
        <KButton disabled={busy} onClick={() => void act(async()=>{
          await bridge.forget(); setPaired(false); setTasks([]); setProjects([]); setProject("");
          setCode(""); setFingerprint(""); setVerified(false); request.current=null;
          setNote("本机已断开。如果不要这台手机再连接，请在电脑撤销配对。");
        })}>断开本机</KButton>
      </div>
      <label>项目 <select className="k-input" value={project} disabled={busy} onChange={e=>setProject(e.target.value)}>
        <option value="" disabled>请选择</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <div className="flex flex-wrap gap-2">
        <KButton disabled={busy || !project} onClick={() => void act(()=>submit("demo.ping"))}>测试连接</KButton>
        <KButton disabled={busy || !project} onClick={() => void act(()=>submit("git.currentBranch"))}>读取当前 Git 分支</KButton>
      </div>
      <ul className="flex flex-col gap-2">
        {tasks.map(t=><li key={t.id} className="k-card flex flex-col gap-1 p-3">
          <strong>{actions[t.action] ?? "工作区任务"}</strong>
          <span>{labels[t.state] ?? "未知"}{t.interruption ? "（电脑已重启）" : ""}</span>
          {t.result && <span className="break-all">{t.result}</span>}
          {(t.state==="running" || t.state==="awaiting-approval") && <KButton disabled={busy}
            onClick={() => void act(async()=>{await bridge.command({operation:"stop",id:t.id});await refresh();})}>停止任务</KButton>}
        </li>)}
      </ul>
    </section> : <section className="k-card flex flex-col gap-3">
      <label>电脑局域网 IP <input className="k-input w-full" value={host} onChange={e=>{setHost(e.target.value); setVerified(false);}} placeholder="192.168.1.20" /></label>
      <label>端口 <input className="k-input w-full" value={port} onChange={e=>{setPort(e.target.value); setVerified(false);}} inputMode="numeric" /></label>
      <label>电脑证书指纹 <input className="k-input w-full" value={fingerprint} onChange={e=>{setFingerprint(e.target.value);setVerified(false);}} autoComplete="off" /></label>
      <label><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)} /> 我已核对电脑上显示的 SHA-256 指纹</label>
      <label>一次性配对码 <input className="k-input w-full" type="password" autoComplete="off" value={code} onChange={e=>setCode(e.target.value)} /></label>
      <KButton disabled={busy||!verified||!host.trim()||!fingerprint.trim()||!code.trim()} onClick={()=>void act(async()=>{
        await bridge.pair({host:host.trim(),port:Number(port),fingerprint:fingerprint.trim(),code:code.trim()});
        setCode("");setPaired(true);await refresh();
      })}>配对电脑</KButton>
    </section>)}
    {note && <p role="status" className="k-hint">{note}</p>}
  </main>;
}
