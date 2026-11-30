import { useEffect, useState } from "react";
import {
  getChatGptPlan,
  chatGptPlanAvailable,
  chatGptPlanCatalogPatch,
  readChatGptPlanStatus,
} from "@/lib/chatgpt-plan";
import { pushToast } from "@/lib/toast";
import { useApp } from "@/lib/store";

export function ChatGptPlanSettings({ onUse }: { onUse: () => void }) {
  const active = useApp((s) => s.settings.chatGptPlanEnabled === true);
  const [selected, setSelected] = useState(() => useApp.getState().settings.chatGptPlanModel ?? "");
  const patch = useApp((s) => s.patchSettings);
  const [status, setStatus] = useState({
    connected: false,
    allowed: false,
    email: "",
    hasRegistration: false,
  });
  const [catalog, setCatalog] = useState(() => useApp.getState().settings.chatGptPlanModels ?? []);
  const [step, setStep] = useState<"local" | "browser" | "models" | "disconnect" | "idle">("local");
  const busy = step !== "idle";
  const [error, setError] = useState("");
  const available = chatGptPlanAvailable();

  useEffect(() => {
    if (!available) return;
    let live = true;
    async function load() {
      try {
        const result = await readChatGptPlanStatus();
        if (live) setStatus(result);
        if (result.allowed && live) {
          setStep("models");
          const catalog = await getChatGptPlan().models();
          if (live) {
            setCatalog(catalog.models);
            setSelected(
              (model) => chatGptPlanCatalogPatch(catalog.models, model).chatGptPlanModel ?? "",
            );
          }
        }
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : "无法读取 ChatGPT 连接");
      } finally {
        if (live) setStep("idle");
      }
    }
    void load();
    return () => {
      live = false;
    };
  }, [available]);

  async function connect(replaceAccount = false) {
    setStep("browser");
    setError("");
    try {
      const chatGptPlan = getChatGptPlan();
      const result = await chatGptPlan.signIn({ replaceAccount });
      setStatus(result);
      if (!result.allowed) {
        setError("已登录 ChatGPT。请授权使用订阅额度后再启用聊天。");
        return;
      }
      setStep("models");
      const catalog = await chatGptPlan.models();
      setCatalog(catalog.models);
      setSelected((model) => chatGptPlanCatalogPatch(catalog.models, model).chatGptPlanModel ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "ChatGPT 授权失败");
    } finally {
      setStep("idle");
    }
  }

  async function disconnect() {
    setStep("disconnect");
    setError("");
    try {
      const chatGptPlan = getChatGptPlan();
      const result = await chatGptPlan.disconnect();
      patch({ chatGptPlanEnabled: false, chatGptPlanModel: "", chatGptPlanModels: [] });
      setCatalog([]);
      setSelected("");
      setStatus((old) => ({ ...old, connected: false, allowed: false, email: "" }));
      if (!result.revoked) setError("已断开本机连接。可在 ChatGPT 的登录连接中撤销远程授权。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "断开 ChatGPT 失败");
    } finally {
      setStep("idle");
    }
  }

  if (!available) return <p className="k-note">在 Yisle 安卓 App 中连接 ChatGPT 计划。</p>;

  return (
    <div className="flex flex-col gap-2">
      <p className="k-note">
        使用 ChatGPT 额度进行手动发起的聊天。授权凭据保存在本机，聊天所需的消息会发送给 OpenAI。
      </p>
      {!status.allowed && (
        <button
          type="button"
          className="k-btn k-btn--block"
          onClick={() => void connect()}
          disabled={busy}
        >
          使用 ChatGPT 继续
        </button>
      )}
      {!status.connected && status.hasRegistration && (
        <button
          type="button"
          className="k-btn k-btn--block"
          disabled={busy}
          onClick={() => void connect(true)}
        >
          连接另一个 ChatGPT 账号
        </button>
      )}
      {status.connected && status.email && <p className="k-note">{status.email}</p>}
      {status.allowed && (
        <>
          <label className="text-sm">
            模型
            <select
              className="k-input mt-1 w-full"
              value={selected}
              disabled={busy}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">选择模型</option>
              {catalog.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="k-btn k-btn--block"
            disabled={busy || !catalog.some((m) => m.id === selected)}
            onClick={() => {
              patch({ ...chatGptPlanCatalogPatch(catalog, selected), chatGptPlanEnabled: true });
              pushToast("聊天已切换到 ChatGPT 计划");
              onUse();
            }}
          >
            {active ? "完成" : "保存并使用"}
          </button>
          <button
            type="button"
            className="k-btn k-btn--block"
            disabled={busy}
            onClick={() => void connect()}
          >
            重新连接 ChatGPT
          </button>
        </>
      )}
      {status.connected && (
        <button
          type="button"
          className="k-btn k-btn--block"
          onClick={() => void disconnect()}
          disabled={busy}
        >
          断开 ChatGPT
        </button>
      )}
      <a
        className="k-note underline"
        href="https://chatgpt.com/settings/usage"
        target="_blank"
        rel="noreferrer"
      >
        在 ChatGPT 查看用量
      </a>
      {step !== "idle" && (
        <p className="k-note" role="status">
          {
            {
              local: "正在读取这台手机的授权状态…",
              browser: "请在系统浏览器完成授权，再回到 Yisle。",
              models: "已授权，正在读取可用模型…",
              disconnect: "正在断开 ChatGPT…",
            }[step]
          }
        </p>
      )}
      {error && (
        <p className="k-note" role="status">
          {error}
        </p>
      )}
    </div>
  );
}
