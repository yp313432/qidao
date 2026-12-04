import { UpstreamSitePicker } from "./upstream-site-picker";
import { UpstreamKeySwitch } from "./upstream-key-switch";
import { UpstreamSettingsSheet } from "./upstream-settings-sheet";
import { UpstreamNetworkSettings } from "./upstream-network-settings";
import {
  normalizeUpstreamAddress,
  readLocalUpstreamSites,
  upstreamAddressId,
  upstreamDirectory,
  writeLocalUpstreamSite,
  type LocalUpstreamSite,
} from "@/lib/upstream-directory";
import type { Settings } from "@/lib/types";
import { ChatGptPlanSettings } from "./chatgpt-plan-settings";
import {
  chatGptPlanAvailable,
  chatModelSelection,
  readChatGptPlanStatus,
} from "@/lib/chatgpt-plan";
import { useRef, useState } from "react";
import { Check, ChevronRight } from "lucide-react";
import { getModel, MODELS } from "@/lib/models";
import { probeUpstreamModels } from "@/lib/platform";
import { probeEffortSupport, type EffortProbeResult } from "@/lib/effort-probe";
import { UpstreamDiagnostics } from "./upstream-diagnostics";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";
import { ProbeLine, Section } from "./me-widgets";

export function ModelUpstreamSettings() {
  const settings = useApp((s) => s.settings);
  const patch = useApp((s) => s.patchSettings);
  const modelNow = useApp((s) => s.model);
  const setModel = useApp((s) => s.setModel);
  const chatSelection = chatModelSelection(settings);
  const chatGptActive = chatSelection.plan;
  // 拉取上游模型名：省得用户猜（猜错只会得到一句看不懂的英文报错）
  const [models, setModels] = useState<string[]>([]);
  const [modelMsg, setModelMsg] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  /**
   * 「拉取可用模型」的结果**不再平铺成一片胶囊**（用户：一次拉出 68 个，
   * 铺好几屏、滑不动，屏幕外那些点不到）。改成跟聊天页模型选择器一样的
   * **居中弹层**：搜索过滤 + 列表自己滚 + 当前项反色打勾。
   */
  const [modelPickOpen, setModelPickOpen] = useState(false);
  /** 弹层里的搜索词（几十个名字里一个个翻太累） */
  const [modelPickQuery, setModelPickQuery] = useState("");
  const [openChan, setOpenChan] = useState<"custom" | "gpt" | "network" | "diagnostics" | "">("");
  const [sitePicker, setSitePicker] = useState(false);
  const [rememberKey, setRememberKey] = useState(false);
  const [siteError, setSiteError] = useState("");
  const [site, setSite] = useState<LocalUpstreamSite>();
  type UpstreamFields = Pick<
    Settings,
    | "customBaseUrl"
    | "customApiKey"
    | "upstreamModel"
    | "upstreamModels"
    | "toolProbeOk"
    | "toolProbeAt"
    | "effortProbeOk"
    | "effortProbeAt"
  >;
  const [draft, setDraft] = useState<UpstreamFields>();
  const patchDraft = (fields: Partial<UpstreamFields>) =>
    setDraft((current) => current && { ...current, ...fields });
  const planAttempt = useRef(0);
  const [switchingPlan, setSwitchingPlan] = useState(false);
  /** 「检测强度支持」的进行中 / 结果（跟工具探测一个套路，见 lib/effort-probe） */
  const [effortBusy, setEffortBusy] = useState(false);
  const [effortResult, setEffortResult] = useState<EffortProbeResult | null>(null);
  function openCustom() {
    if (probing || effortBusy) return;
    ++planAttempt.current;
    setSwitchingPlan(false);
    const {
      customBaseUrl,
      customApiKey,
      upstreamModel,
      upstreamModels,
      toolProbeOk,
      toolProbeAt,
      effortProbeOk,
      effortProbeAt,
    } = settings;
    const address = upstreamAddressId(customBaseUrl);
    const stored = readLocalUpstreamSites().find((row) => row.address === address);
    setSite(
      stored ??
        [...upstreamDirectory.official, ...upstreamDirectory.relay].find(
          (row) => row.address === address,
        ),
    );
    setRememberKey(stored?.keys?.some((row) => row.value === customApiKey.trim()) ?? false);
    setDraft({
      customBaseUrl,
      customApiKey,
      upstreamModel,
      upstreamModels,
      toolProbeOk,
      toolProbeAt,
      effortProbeOk,
      effortProbeAt,
    });
    setSiteError("");
    setSitePicker(false);
    setModels(upstreamModels);
    setModelPickOpen(false);
    setModelPickQuery("");
    setModelMsg(null);
    setEffortResult(null);
    setOpenChan("custom");
  }

  function selectSite(next: LocalUpstreamSite) {
    setSite(next);
    setSitePicker(false);
    if (upstreamAddressId(draft?.customBaseUrl ?? "") === next.address) return;
    const active = next.address === upstreamAddressId(settings.customBaseUrl);
    const key = (active && settings.customApiKey.trim()) || next.keys?.[0]?.value || "";
    setRememberKey(next.keys?.some((row) => row.value === key) ?? false);
    changeAddress(next.address, key, active ? settings.upstreamModel : next.model);
  }

  function changeKey(key: string) {
    if (key.trim() === draft?.customApiKey.trim()) {
      patchDraft({ customApiKey: key });
      return;
    }
    changeAddress(draft?.customBaseUrl ?? "", key, draft?.upstreamModel);
  }

  function changeAddress(address: string, key = "", model = "") {
    patchDraft({
      customBaseUrl: address,
      customApiKey: key,
      upstreamModel: model,
      upstreamModels: [],
      effortProbeOk: undefined,
      effortProbeAt: undefined,
      toolProbeOk: undefined,
      toolProbeAt: undefined,
    });
    setModels([]);
    setModelMsg(null);
    setEffortResult(null);
    setSiteError("");
  }

  function saveCustom() {
    if (!draft) return;
    const address = normalizeUpstreamAddress(draft.customBaseUrl);
    const key = draft.customApiKey.trim();
    const model = draft.upstreamModel.trim();
    if (!address || !key || !model) return;
    const directoryAddress = upstreamAddressId(address);
    const selectedSite =
      site?.address === directoryAddress
        ? site
        : [...upstreamDirectory.official, ...upstreamDirectory.relay].find(
            (row) => row.address === directoryAddress,
          );
    const localSite = readLocalUpstreamSites().find((row) => row.address === directoryAddress);
    try {
      writeLocalUpstreamSite(
        {
          address,
          name: localSite?.name ?? selectedSite?.name ?? new URL(address).host,
          custom: localSite?.custom ?? !selectedSite,
          model,
          usedAt: Date.now(),
        },
        { value: key, remember: rememberKey },
      );
    } catch {
      setSiteError("无法保存到本机。");
      return;
    }
    const previousAddress = upstreamAddressId(settings.customBaseUrl);
    const priorAddresses = settings.savedUpstreamAddresses ?? [];
    patch({
      ...draft,
      savedUpstreamAddresses:
        previousAddress && previousAddress !== directoryAddress
          ? [...new Set([previousAddress, ...priorAddresses])]
          : settings.savedUpstreamAddresses,
      customBaseUrl: address,
      customApiKey: key,
      upstreamModel: model,
      chatGptPlanEnabled: false,
    });
    setOpenChan("");
  }

  async function switchPlan() {
    if (chatGptActive || switchingPlan) return;
    const token = ++planAttempt.current;
    const model = settings.chatGptPlanModel;
    if (!chatGptPlanAvailable() || !model) {
      setOpenChan("gpt");
      return;
    }
    setSwitchingPlan(true);
    try {
      const status = await readChatGptPlanStatus();
      if (token !== planAttempt.current) return;
      if (status.allowed) patch({ chatGptPlanEnabled: true });
      else setOpenChan("gpt");
    } catch {
      if (token === planAttempt.current) setOpenChan("gpt");
    } finally {
      if (token === planAttempt.current) setSwitchingPlan(false);
    }
  }

  async function probeModels() {
    if (!draft) return;
    setProbing(true);
    setModelMsg(null);
    setModels([]);
    // 走 lib/platform：App 里没有 /api/models 这个服务端接口，
    // 它会直接问上游（否则拿到 HTML，报一句看不懂的 Unexpected token '<'）。
    const json = await probeUpstreamModels(draft.customBaseUrl, draft.customApiKey);
    if (json.ok && json.models?.length) {
      setModels(json.models);
      // 存进设置里 —— 对话框那个模型选择器显示的就是这份列表
      patchDraft({ upstreamModels: json.models });
      // 68 个名字平铺在页面上没法用，直接开居中弹层让他挑
      setModelPickQuery("");
      setModelPickOpen(true);
      setModelMsg(null);
    } else {
      setModelMsg(json.message ?? "没拉到模型列表，手动填吧");
    }
    setProbing(false);
  }

  /**
   * 检测「三档强度」是不是真的能调（开思考能开、关思考能关）。
   *
   * 结论写进设置（`effortProbeOk`）—— 聊天那侧只有测过才敢发 `thinking` /
   * `reasoning_effort`，不然老网关会因为多出来的字段整轮 400。
   * 跟上面的工具探测是同一个套路：用户自己点、自己看结论、结论落盘。
   */
  async function runEffortProbe() {
    if (!draft) return;
    setEffortBusy(true);
    setEffortResult(null);
    try {
      const result = await probeEffortSupport({
        baseUrl: draft.customBaseUrl,
        apiKey: draft.customApiKey,
        model: draft.upstreamModel,
      });
      setEffortResult(result);
      patchDraft({ effortProbeOk: result.ok, effortProbeAt: Date.now() });
    } catch (err) {
      // effort-probe 自己吞掉所有失败，这里只兜它真抛出来的意外（别让整页白掉）
      setEffortResult({
        ok: false,
        httpOk: false,
        reasoningOn: false,
        reasoningOff: false,
        latencyMs: 0,
        error: `检测没跑起来：${(err as Error).message || "未知错误"}`,
        rawSnippet: "",
      });
    } finally {
      setEffortBusy(false);
    }
  }

  /**
   * 这条通道配没配齐（三样都有才算）。
   * 现在一次只用一条通道 —— 用户原话："在设置里配了就哪个，聊天页就显示当前那个"。
   */
  const chanCustom = Boolean(
    (settings.customBaseUrl ?? "").trim() &&
    (settings.customApiKey ?? "").trim() &&
    (settings.upstreamModel ?? "").trim(),
  );
  /** 设置页显示的档位 = 聊天页当前用的那档（同一个 `model`） */
  const curModel = getModel(
    modelNow ?? "sonnet",
  ); /** 三档是不是"测过且真能调" —— 决定下面那句提示是"已确认"还是"还没测" */
  const effortOk = draft?.effortProbeOk === true;
  const draftReady = Boolean(
    draft &&
    normalizeUpstreamAddress(draft.customBaseUrl) &&
    draft.customApiKey.trim() &&
    draft.upstreamModel.trim(),
  );
  const editingBusy = probing || effortBusy;
  const draftAddress = upstreamAddressId(draft?.customBaseUrl ?? "");
  const savedKeys = draftAddress
    ? (readLocalUpstreamSites().find((row) => row.address === draftAddress)?.keys ?? [])
    : [];
  return (
    <>
      <Section title="用哪个">
        <div role="group" aria-label="聊天线路">
          {[
            {
              id: "custom",
              title: "自定义上游",
              active: !chatGptActive && chanCustom,
              subtitle: chanCustom ? `${settings.upstreamModel} · ${curModel.label}` : "还没配置",
              select: () => {
                if (!chanCustom) return openCustom();
                ++planAttempt.current;
                setSwitchingPlan(false);
                patch({ chatGptPlanEnabled: false });
              },
              configure: openCustom,
            },
            {
              id: "gpt",
              title: "ChatGPT 计划",
              active: chatGptActive,
              subtitle: switchingPlan
                ? "正在检查本机授权…"
                : chatGptActive
                  ? chatSelection.label || "未选模型"
                  : "使用 ChatGPT 订阅额度",
              select: () => void switchPlan(),
              configure: () => setOpenChan("gpt"),
            },
          ].map(({ id, title, active, subtitle, select, configure }) => (
            <div key={id} className="flex items-stretch border-b border-line/60 last:border-0">
              <button
                type="button"
                aria-pressed={active}
                onClick={select}
                disabled={id === "gpt" && switchingPlan}
                className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3.5 text-left"
              >
                <span
                  className={cn(
                    "grid size-4 shrink-0 place-items-center rounded-full border",
                    active ? "border-fg" : "border-line",
                  )}
                >
                  {active && <span className="size-[7px] rounded-full bg-fg" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium">{title}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-muted">{subtitle}</span>
                </span>
              </button>
              <button
                type="button"
                aria-label={`配置${title}`}
                onClick={configure}
                className="grid w-12 shrink-0 place-items-center text-muted"
              >
                <ChevronRight className="size-4" />
              </button>
            </div>
          ))}
        </div>
      </Section>

      {openChan === "custom" && draft && (
        <UpstreamSettingsSheet
          title={modelPickOpen ? "选择上游模型" : sitePicker ? "选择站点" : "自定义上游"}
          onClose={() => {
            if (modelPickOpen) setModelPickOpen(false);
            else if (sitePicker) setSitePicker(false);
            else setOpenChan("");
          }}
          footer={
            !sitePicker &&
            !modelPickOpen && (
              <button
                type="button"
                className="k-btn k-btn--primary k-btn--block"
                disabled={!draftReady || editingBusy}
                onClick={saveCustom}
              >
                保存并使用
              </button>
            )
          }
        >
          {modelPickOpen ? (
            <div className="flex flex-col gap-1">
              <input
                type="search"
                className="k-input w-full"
                placeholder="搜索模型名"
                aria-label="搜索模型"
                value={modelPickQuery}
                onChange={(e) => setModelPickQuery(e.target.value)}
              />
              {models
                .filter((model) =>
                  model.toLowerCase().includes(modelPickQuery.trim().toLowerCase()),
                )
                .map((model) => (
                  <button
                    key={model}
                    type="button"
                    className="k-row flex w-full justify-between gap-2 text-left"
                    aria-pressed={draft.upstreamModel === model}
                    onClick={() => {
                      patchDraft({
                        upstreamModel: model,
                        effortProbeOk: undefined,
                        effortProbeAt: undefined,
                        toolProbeOk: undefined,
                        toolProbeAt: undefined,
                      });
                      setModelPickOpen(false);
                    }}
                  >
                    <span className="break-all">{model}</span>
                    {draft.upstreamModel === model && <Check className="size-4 shrink-0" />}
                  </button>
                ))}
            </div>
          ) : sitePicker ? (
            <UpstreamSitePicker
              legacy={[settings.customBaseUrl, ...(settings.savedUpstreamAddresses ?? [])]}
              onPick={selectSite}
              onRemove={(address) => {
                if (draftAddress !== address) return;
                setSite(undefined);
                setRememberKey(false);
                changeAddress("");
              }}
            />
          ) : (
            <div>
              <button
                type="button"
                className="k-row mb-2 flex w-full justify-between gap-2 text-left"
                disabled={editingBusy}
                onClick={() => setSitePicker(true)}
              >
                <span className="min-w-0">
                  <span className="block">{site?.name || "选择站点"}</span>
                  {draft.customBaseUrl && (
                    <span className="block break-all text-xs text-muted">
                      {draft.customBaseUrl}
                    </span>
                  )}
                </span>
                <ChevronRight className="size-4 shrink-0" />
              </button>
              <label className="block text-sm">
                API 密钥
                <input
                  type="password"
                  value={draft.customApiKey}
                  autoComplete="off"
                  disabled={editingBusy}
                  className="k-input w-full"
                  onChange={(e) => changeKey(e.target.value)}
                />
              </label>
              <div className="mt-2">
                <UpstreamKeySwitch
                  key={draftAddress}
                  keys={savedKeys}
                  value={draft.customApiKey}
                  disabled={editingBusy}
                  onPick={(key) => {
                    changeKey(key);
                    setRememberKey(true);
                  }}
                />
              </div>
              <label className="my-2 flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={rememberKey}
                  disabled={editingBusy}
                  onChange={(e) => setRememberKey(e.target.checked)}
                />
                在本机记住这把密钥
              </label>
              {siteError && (
                <p className="k-note" role="status">
                  {siteError}
                </p>
              )}
              <div className="mt-2 flex items-center gap-2">
                <input
                  value={draft.upstreamModel}
                  onChange={(e) =>
                    patchDraft({
                      upstreamModel: e.target.value,
                      effortProbeOk: undefined,
                      effortProbeAt: undefined,
                      toolProbeOk: undefined,
                      toolProbeAt: undefined,
                    })
                  }
                  placeholder="上游模型名，例如 deepseek-v4-pro"
                  aria-label="上游模型名"
                  disabled={editingBusy}
                  className="h-11 min-w-0 flex-1 rounded-[var(--k-card-radius)] border border-line/70 bg-transparent px-3 text-[13px] outline-none"
                />
                {/* 次级操作：不是"主按钮"，所以用 chip 底 + 边线，别跟三档抢视觉 */}
                <button
                  type="button"
                  disabled={
                    !normalizeUpstreamAddress(draft.customBaseUrl) ||
                    !draft.customApiKey.trim() ||
                    editingBusy
                  }
                  onClick={probeModels}
                  data-opt=""
                  className="h-11 shrink-0 rounded-[var(--k-card-radius)] border border-line/70 px-3.5 text-[12px] font-medium disabled:opacity-40"
                >
                  {probing ? "问上游…" : "拉取可用模型"}
                </button>
              </div>
              {modelMsg && <p className="mt-1.5 text-[11px] leading-4 text-warn">{modelMsg}</p>}
              {models.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setModelPickQuery("");
                    setModelPickOpen(true);
                  }}
                  data-opt=""
                  className="mt-2 flex w-full items-center justify-between gap-2 rounded-[var(--k-card-radius)] border border-line/70 px-3 py-2.5 text-left"
                >
                  <span className="min-w-0">
                    <span className="block text-[12px] font-medium">
                      拉到 {models.length} 个模型 —— 点这里挑一个
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[11px] text-muted">
                      当前：{draft.upstreamModel || "还没选"}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted" />
                </button>
              )}

              {/*
                    推理强度：**点选**，不是滑杆（用户："要不改成点的，不然不好适配"）。
                    三个点背后是真参数（thinking 开关 + reasoning_effort），
                    但只有测过（effortProbeOk）才真发 —— 见 lib/effort-probe.ts。
                  */}
              <details className="mt-4 border-t border-line pt-3">
                <summary className="cursor-pointer text-sm">高级设置</summary>
                <label className="mt-2 block text-xs">
                  API 地址
                  <input
                    value={draft.customBaseUrl}
                    disabled={editingBusy}
                    autoCapitalize="none"
                    className="k-input w-full"
                    onChange={(e) => {
                      const address = e.target.value;
                      if (upstreamAddressId(address) === upstreamAddressId(draft.customBaseUrl)) {
                        patchDraft({ customBaseUrl: address });
                        return;
                      }
                      setSite(undefined);
                      setRememberKey(false);
                      changeAddress(address);
                    }}
                  />
                </label>
                <p className="mt-3 mb-1.5 text-[12px] text-muted">推理强度</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {MODELS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      data-opt={modelNow === m.id ? undefined : ""}
                      onClick={() => setModel(m.id)}
                      className={cn(
                        "rounded-[var(--k-card-radius)] border py-2.5 text-[13px] font-medium transition-colors",
                        modelNow === m.id ? "choice-on data-pill" : "choice-off",
                      )}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <p
                  className={cn("mt-1.5 text-[11px] leading-4", effortOk ? "text-ok" : "text-warn")}
                >
                  {effortOk
                    ? "已确认：这台上游支持调强度，三档会真的改变推理深度。"
                    : draft.effortProbeOk === false
                      ? "这台上游不支持调强度 —— 只按默认深度回答，所以这里不摆档位。"
                      : "还没测过：点一下「检测强度支持」，测过三档才真的生效。"}
                </p>

                {/* 这一页真正要用户点的那一下 —— 主按钮，跟全局一致用黑底白字 */}
                <button
                  type="button"
                  disabled={!draftReady || editingBusy}
                  onClick={runEffortProbe}
                  className="k-btn k-btn--primary k-btn--block mt-2 disabled:border-line/70 disabled:bg-transparent disabled:text-subtle"
                >
                  {effortBusy ? "正在试着开关思考，稍等…" : "检测强度支持"}
                </button>
                {effortResult && !effortBusy && (
                  <div className="mt-2 flex flex-col gap-2">
                    <ProbeLine label="能开思考（回了思考内容）" pass={effortResult.reasoningOn} />
                    <ProbeLine label="能关思考（关了就不思考）" pass={effortResult.reasoningOff} />
                    <p
                      className={cn(
                        "mt-1.5 text-[11px] leading-4",
                        effortResult.ok ? "text-ok" : "text-warn",
                      )}
                    >
                      {effortResult.ok
                        ? "三档真能拉开差距，已经按档位发了。"
                        : (effortResult.error ?? "没测出结果，换个模型再试试。")}
                    </p>
                  </div>
                )}
                <p className="mt-2 text-[11px] leading-4 text-subtle">
                  密钥只存在这台设备里，不进代码、不进仓库。
                </p>
              </details>
            </div>
          )}
        </UpstreamSettingsSheet>
      )}
      {openChan === "gpt" && (
        <UpstreamSettingsSheet title="ChatGPT 计划" onClose={() => setOpenChan("")}>
          <ChatGptPlanSettings onUse={() => setOpenChan("")} />
        </UpstreamSettingsSheet>
      )}
      <Section title="网络">
        <button
          type="button"
          className="k-row flex w-full justify-between"
          onClick={() => setOpenChan("network")}
        >
          网络环境
          <ChevronRight className="size-4" />
        </button>
        <button
          type="button"
          className="k-row flex w-full justify-between"
          onClick={() => setOpenChan("diagnostics")}
        >
          中转站质量检测
          <ChevronRight className="size-4" />
        </button>
      </Section>
      {openChan === "diagnostics" && <UpstreamDiagnostics onClose={() => setOpenChan("")} />}
      {openChan === "network" && (
        <UpstreamSettingsSheet title="网络环境" onClose={() => setOpenChan("")}>
          <UpstreamNetworkSettings />
        </UpstreamSettingsSheet>
      )}
    </>
  );
}
