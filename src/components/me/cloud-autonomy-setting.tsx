import { useState } from "react";
import { KButton } from "@/components/ui-kit";
import { connectCloudAutonomy, googlePushAvailable, isIsolatedGooglePushTest, sendIsolatedGooglePushTest, stopIsolatedGooglePushTest, setCloudAutonomyEnabled, setGooglePushEnabled, testCloudAutonomy, testGooglePush, useCloudAutonomy, type CloudTestResult } from "@/lib/cloud-autonomy";
import { IS_APP } from "@/lib/platform";
import { useApp } from "@/lib/store";
import { Row } from "./me-widgets";

const TEST_RESULTS: Record<string, string> = {
  pushed: "消息已保存，推送服务已接收。查看锁屏通知。",
  saved: "消息已保存。推送还没连上，下次打开会同步到对话。",
  push_failed: "消息已保存，系统推送发送失败。检查推送配置。",
  model_failed: "上游没有返回可用回复，请检查中转站、密钥和模型。",
  configuration_changed: "配置刚变了，用新配置再试一次。",
  idle: "这轮没有生成消息。",
  paused: "当前上游或会话不能在云端运行。",
  busy: "已有一轮在跑，稍等再试。",
};

function testMessage({ result, detail }: CloudTestResult): string {
  if (result !== "model_failed") return TEST_RESULTS[result] ?? "测试结果未知。";
  switch (detail?.code) {
    case "http_error": {
      const status = detail.status;
      if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599) {
        return `上游返回 HTTP ${status}。`;
      }
      return "上游拒绝了云端请求。";
    }
    case "timeout": return "云端等待上游回复超时（timeout）。";
    case "output_limit": return "模型用完了输出额度，正文仍为空（output_limit）。";
    case "empty_response": return "上游返回了空正文（empty_response）。";
    case "invalid_response": return "上游返回了无法解析的内容（invalid_response）。";
    case "response_error": return "上游在流式回复中报告了错误（response_error）。";
    case "response_too_large": return "上游的流式回复超过了读取上限（response_too_large）。";
    case "request_failed": return "云端请求上游失败（request_failed）。";
    default: return TEST_RESULTS.model_failed;
  }
}

export function CloudAutonomySetting() {
  const { connection, status, pushToken, error, googlePushEnabled, googlePushRegistered } = useCloudAutonomy();
  const notifications = useApp((s) => s.settings.notifications);
  const [expanded, setExpanded] = useState(false);
  const [endpoint, setEndpoint] = useState("");
  const [password, setPassword] = useState("");
  const [testExpanded, setTestExpanded] = useState(false);
  const [testKey, setTestKey] = useState("");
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
          {googlePushAvailable() && <>
            <Row label="Google 云端通知" hint="只登记此设备，不开启云端自主活动，也不上传聊天。"
              checked={googlePushEnabled} disabled={pending || isIsolatedGooglePushTest()} onChange={(value) => void act(() => setGooglePushEnabled(value))} />
            {googlePushEnabled && <p className="k-hint">{googlePushRegistered ? "设备已登记。" : "等待 Google 登记设备。"}</p>}
            {googlePushEnabled && <KButton disabled={pending} onClick={() => void act(async () => {
              const { result } = await testGooglePush();
              setNote(result === "pushed" ? "Google 已接收发送请求，是否送达以手机通知为准。" :
                result === "not_registered" ? "设备还没登记，稍后再试。" :
                  result === "not_configured" ? "这个 Worker 没配置 Google 推送。" :
                    result === "notifications_disabled" ? "先在 Android 设置里允许 Yisle 发送通知。" :
                      "Google 推送未发出，请检查 Worker 权限和配置。");
            })}>测推送（不耗模型额度）</KButton>}
          </>}
          {connection.enabled && <p className="k-hint">
            {status?.configured ? "云端已收到上游设置。" : "等待普通会话和自定义 API 上游。"}
            {notifications && (status?.pushReady && pushToken ? " 荣耀推送设备已登记。" : " 荣耀推送等待配置。")}
          </p>}
          <div className="k-hstack flex-wrap">
            <KButton disabled={pending || !connection.enabled} onClick={() => void act(async () => {
              setNote(testMessage(await testCloudAutonomy()));
            })}>生成一条测试消息</KButton>
            <KButton disabled={pending} onClick={() => {
              setNote("");
              setExpanded(true);
            }}>更换连接口令</KButton>
            <KButton disabled={pending} onClick={() => void act(() => setCloudAutonomyEnabled(false, true))}>断开连接</KButton>
          </div>
        </>
      )}
      {googlePushAvailable() && !expanded && <>
        <KButton disabled={pending} onClick={() => {
          setTestExpanded(!testExpanded);
          setTestKey("");
          setNote("");
        }}>{testExpanded ? "收起独立推送测试" : "独立推送测试"}</KButton>
        {testExpanded && <div className="flex flex-col gap-2">
          <p className="k-hint">只连 yisle-push-test。不切换当前云端连接，不同步聊天、模型密钥或任务。</p>
          <label className="k-hint">测试 Worker 连接口令
            <input className="k-input w-full" type="password" autoComplete="off" value={testKey}
              disabled={pending} onChange={(event) => setTestKey(event.target.value)} />
          </label>
          <KButton disabled={pending || !testKey.trim()} onClick={() => void act(async () => {
            const { result } = await sendIsolatedGooglePushTest(testKey);
            setNote(result === "pushed" ? "Google 已受理，请在手机通知栏确认是否收到。"
              : result === "not_registered" ? "设备还没登记，稍等再点一次。"
              : result === "not_configured" ? "测试 Worker 尚未配置 Google 推送。"
              : result === "notifications_disabled" ? "请在 Android 设置里允许 Yisle 发送通知。"
              : "Google 推送未发出，请检查测试 Worker 配置。");
          })}>发送测试通知（不耗模型额度）</KButton>
          {isIsolatedGooglePushTest() && <KButton disabled={pending} onClick={() => void act(async () => {
            const { removed } = await stopIsolatedGooglePushTest(testKey);
            setTestKey("");
            setNote(removed ? "独立测试已结束，测试设备登记已撤销。" : "本机已停止接收测试通知。");
          })}>结束独立测试</KButton>}
        </div>}
      </>}
      {(note || error) && <p className="k-hint" role="status">{note || error}</p>}
    </div>
  );
}
