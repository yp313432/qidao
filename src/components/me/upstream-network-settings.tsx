import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { openSystemNetworkSettings, systemNetworkStatus } from "@/lib/shell";
import { probeUpstreamModels } from "@/lib/platform";
import { useApp } from "@/lib/store";
import { chatGptPlanAvailable, getChatGptPlan, readChatGptPlanStatus } from "@/lib/chatgpt-plan";

export function UpstreamNetworkSettings() {
  const android = Capacitor.getPlatform() === "android";
  const settings = useApp((s) => s.settings);
  const [routing, setRouting] = useState<{ vpn: boolean; proxy: string }>();
  const [result, setResult] = useState("");
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    if (!android) return;
    let alive = true;
    const refresh = () =>
      void systemNetworkStatus()
        .then((status) => {
          if (alive) setRouting(status);
        })
        .catch(() => {});
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      alive = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [android]);

  async function testConnection() {
    setTesting(true);
    setResult("");
    try {
      if (settings.chatGptPlanEnabled && chatGptPlanAvailable()) {
        if (!(await readChatGptPlanStatus()).allowed) {
          setResult("请先完成 ChatGPT 计划授权。");
          return;
        }
        const { models } = await getChatGptPlan().models();
        setResult(
          models.length
            ? `ChatGPT 计划已返回 ${models.length} 个模型。`
            : "ChatGPT 计划未返回可用模型。",
        );
        return;
      }
      const response = await probeUpstreamModels(settings.customBaseUrl, settings.customApiKey, settings.upstreamProtocol);
      setResult(
        response.ok
          ? `当前上游已返回 ${response.models?.length ?? 0} 个模型。`
          : (response.message ?? "当前上游未返回模型列表。"),
      );
    } catch (error) {
      setResult(error instanceof Error ? error.message : "连接测试失败。");
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="k-note">
        {android
          ? "使用手机的网络设置。若你已配置系统 VPN，请确保栖岛包含在 VPN 的应用范围内。"
          : "网页版使用服务器连接上游。手机上的代理设置不会改变服务器的网络。"}
      </p>
      {routing && (
        <p className="text-sm">
          {routing.vpn ? "检测到系统 VPN" : "当前网络未检测到 VPN"}
          {routing.proxy && ` · 系统代理 ${routing.proxy}`}
        </p>
      )}
      {android && (
        <div className="flex flex-wrap gap-2">
          {(["vpn", "wifi"] as const).map((page) => (
            <button
              key={page}
              type="button"
              className="k-btn"
              onClick={() =>
                void openSystemNetworkSettings(page).catch(() => setResult("无法打开系统设置。"))
              }
            >
              {page === "vpn" ? "系统 VPN 设置" : "Wi-Fi 设置"}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="k-btn k-btn--block"
        onClick={() => void testConnection()}
        disabled={testing}
      >
        {testing ? "正在测试…" : "测试当前线路"}
      </button>
      {result && (
        <p role="status" className="k-note break-words">
          {result}
        </p>
      )}
    </div>
  );
}
