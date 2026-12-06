import { useState } from "react";
import { KButton } from "@/components/ui-kit";
import { connectCloudAutonomy, setCloudAutonomyEnabled, testCloudAutonomy, useCloudAutonomy } from "@/lib/cloud-autonomy";
import { IS_APP } from "@/lib/platform";
import { useApp } from "@/lib/store";
import { Row } from "./me-widgets";

const TEST_RESULTS: Record<string, string> = {
  pushed: "消息已保存，推送服务已接收。查看锁屏通知。",
  saved: "消息已保存。推送还没连上，下次打开会同步到对话。",
  push_failed: "消息已保存，荣耀推送发送失败。检查推送配置。",
  model_failed: "上游没有返回可用回复，请检查中转站、密钥和模型。",
  configuration_changed: "配置刚变了，用新配置再试一次。",
  idle: "这轮没有生成消息。",
  paused: "当前上游或会话不能在云端运行。",
  busy: "已有一轮在跑，稍等再试。",
};

export function CloudAutonomySetting() {
  const { connection, status, pushToken, error } = useCloudAutonomy();
  const notifications = useApp((s) => s.settings.notifications);
  const [expanded, setExpanded] = useState(false);
  const [endpoint, setEndpoint] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState("");
  if (!IS_APP) return null;

  async function act(operation: () => Promise<void>) {
    setNote("");
    setPending(true);
    try { await operation(); }
    catch (e) { setNote(e instanceof Error ? e.message : "操作没有成功，请重试。"); }
    finally { setPending(false); }
  }

  return (
    <div className="flex flex-col gap-2">
      {!connection || expanded ? (
        <>
          <KButton disabled={pending} onClick={() => {
            setPassword("");
            setExpanded(!expanded);
          }}>{expanded ? (connection ? "取消更换口令" : "收起连接设置") : "连接云端自主活动"}</KButton>
          {expanded && <div className="flex flex-col gap-2">
            <p className="k-hint">{connection ? "填入 Worker 当前的 SYNC_KEY。" : "连接后可把当前会话和自定义上游交给自己的 Worker。"}</p>
            <label className="k-hint">Worker 地址
              <input className="k-input w-full" type="url" value={connection?.endpoint ?? endpoint} autoCapitalize="none" autoCorrect="off"
                placeholder="https://…workers.dev" onChange={(e) => setEndpoint(e.target.value)} disabled={pending || Boolean(connection)} />
            </label>
            <label className="k-hint">连接口令
              <input className="k-input w-full" type="password" value={password} autoComplete="off"
                onChange={(e) => setPassword(e.target.value)} disabled={pending} />
            </label>
            <KButton disabled={pending || !(connection?.endpoint ?? endpoint).trim() || !password.trim()} onClick={() => void act(async () => {
              await connectCloudAutonomy(connection?.endpoint ?? endpoint, password);
              setPassword("");
              setExpanded(false);
            })}>{connection ? "验证并保存" : "连接"}</KButton>
          </div>}
        </>
      ) : (
        <>
          <Row label="云端自主活动" hint="开启后同步当前普通会话的近期文字、人设、摘要和自定义 API 密钥到你的 Worker。"
            checked={connection.enabled} disabled={pending} onChange={(value) => void act(() => setCloudAutonomyEnabled(value))} />
          {connection.enabled && <p className="k-hint">
            {status?.configured ? "云端已收到上游设置。" : "等待普通会话和自定义 API 上游。"}
            {notifications && (status?.pushReady && pushToken ? " 荣耀推送设备已登记。" : " 荣耀推送等待配置。")}
          </p>}
          <div className="k-hstack flex-wrap">
            <KButton disabled={pending || !connection.enabled} onClick={() => void act(async () => {
              const { result } = await testCloudAutonomy();
              setNote(TEST_RESULTS[result] ?? "测试结果未知。");
            })}>生成一条测试消息</KButton>
            <KButton disabled={pending} onClick={() => {
              setNote("");
              setExpanded(true);
            }}>更换连接口令</KButton>
            <KButton disabled={pending} onClick={() => void act(() => setCloudAutonomyEnabled(false, true))}>断开连接</KButton>
          </div>
        </>
      )}
      {(note || error) && <p className="k-hint" role="status">{note || error}</p>}
    </div>
  );
}
