import { useEffect, useRef, useState } from "react";
import { getModel } from "@/lib/models";
import { useApp } from "@/lib/store";
import {
  normalizeUpstreamAddress,
  readLocalUpstreamSites,
  upstreamAddressId,
  upstreamDirectory,
  upstreamKeyLabel,
  writeLocalUpstreamSite,
} from "@/lib/upstream-directory";
import {
  measureRelaySample,
  probeRelayFingerprint,
  probeRelayTools,
  stopsRelayCheck,
  type RelayFingerprint,
  type RelaySample,
  type RelayToolResult,
} from "@/lib/upstream-probe";
import { UpstreamSettingsSheet } from "./upstream-settings-sheet";
import { UpstreamSitePicker } from "./upstream-site-picker";
import { UpstreamKeySwitch } from "./upstream-key-switch";

const STREAM_ATTEMPTS = 3;

function seconds(ms?: number) {
  return ms === undefined ? "—" : `${(ms / 1000).toFixed(1)} 秒`;
}

function streamingResult(samples: RelaySample[]) {
  if (samples.some((sample) => sample.streamedText)) return "观察到逐段出字";
  if (samples.some((sample) => sample.mode === "stream" && sample.hasText)) {
    return "收到流式回复，正文一次到齐";
  }
  if (samples.some((sample) => sample.mode === "whole" && sample.hasText))
    return "请求流式时，站点整段返回";
  return samples.length ? "流式未确认" : "未测";
}

function timingNote(sample: RelaySample) {
  if (sample.detail) return `等了 ${seconds(sample.elapsedMs)}，${sample.detail}`;
  if (!sample.exact) return "已回完，回复与固定文字有差异";
  if (sample.mode === "whole") return "整段返回";
}

export function UpstreamDiagnostics({ onClose }: { onClose: () => void }) {
  const settings = useApp((state) => state.settings);
  const chatMode = useApp((state) => state.model);
  const [base, setBase] = useState(settings.customBaseUrl);
  const [key, setKey] = useState(settings.customApiKey);
  const [model, setModel] = useState(settings.upstreamModel);
  const [pickSite, setPickSite] = useState(false);
  const [edit, setEdit] = useState(
    () =>
      !normalizeUpstreamAddress(settings.customBaseUrl) ||
      !settings.customApiKey.trim() ||
      !settings.upstreamModel.trim(),
  );
  const [busy, setBusy] = useState(false);
  const [samples, setSamples] = useState<RelaySample[]>([]);
  const [whole, setWhole] = useState<RelaySample>();
  const [fingerprint, setFingerprint] = useState<RelayFingerprint>();
  const [tools, setTools] = useState<RelayToolResult>();
  const [status, setStatus] = useState("");
  const [tested, setTested] = useState<{ base: string; model: string; keyLabel: string }>();
  const [keyNotice, setKeyNotice] = useState("");
  const running = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => running.current?.abort(), []);

  const address = normalizeUpstreamAddress(base);
  const directoryAddress = upstreamAddressId(address);
  const localSite = directoryAddress
    ? readLocalUpstreamSites().find((row) => row.address === directoryAddress)
    : undefined;
  const savedKeys = localSite?.keys ?? [];
  const configured = Boolean(address && key.trim() && model.trim());
  const showEditor = edit || !configured;

  function rememberKey() {
    if (!directoryAddress || !key.trim()) return;
    try {
      const builtIn = [...upstreamDirectory.official, ...upstreamDirectory.relay].find(
        (row) => row.address === directoryAddress,
      );
      // 从编辑框输入的地址是主动重新添加。
      writeLocalUpstreamSite(
        {
          address: directoryAddress,
          name: localSite?.name ?? builtIn?.name ?? new URL(directoryAddress).host,
          custom: !builtIn,
          model: localSite?.model ?? (model.trim() || undefined),
        },
        { value: key, remember: true, prefer: false },
      );
      setKeyNotice("已在本机记住这把密钥。");
    } catch {
      setKeyNotice("无法保存密钥到本机。");
    }
  }

  async function run() {
    if (running.current || !configured) return;
    const controller = new AbortController();
    running.current = controller;
    const selectedModel = model.trim();
    const preset = getModel(chatMode);
    const maxTokens =
      settings.maxTokens && settings.maxTokens > 0 ? settings.maxTokens : preset.maxTokens;
    const sameUpstream =
      directoryAddress === upstreamAddressId(settings.customBaseUrl) &&
      selectedModel === settings.upstreamModel.trim() &&
      key.trim() === settings.customApiKey.trim();
    const target = {
      base: address,
      key,
      model: selectedModel,
      maxTokens,
      effort: sameUpstream && settings.effortProbeOk === true ? preset.wire : undefined,
      signal: controller.signal,
    };
    setBusy(true);
    setEdit(false);
    setSamples([]);
    setWhole(undefined);
    setFingerprint(undefined);
    setTools(undefined);
    setTested({ base: address, model: selectedModel, keyLabel: upstreamKeyLabel(key, savedKeys) });

    try {
      for (let index = 0; index < STREAM_ATTEMPTS; index++) {
        setStatus(`正在测第 ${index + 1} 次流式回复`);
        const sample = await measureRelaySample(target, true);
        controller.signal.throwIfAborted();
        setSamples((previous) => [...previous, sample]);
        if (stopsRelayCheck(sample.status)) {
          setStatus("站点拒绝请求，检测已停止。");
          return;
        }
      }

      setStatus("正在测整段回复");
      const buffered = await measureRelaySample(target, false);
      controller.signal.throwIfAborted();
      setWhole(buffered);
      if (stopsRelayCheck(buffered.status)) {
        setStatus("站点拒绝请求，检测已停止。");
        return;
      }

      setStatus("正在测分词");
      const count = await probeRelayFingerprint(target);
      controller.signal.throwIfAborted();
      setFingerprint(count);
      if (stopsRelayCheck(count.status)) {
        setStatus("站点拒绝请求，检测已停止。");
        return;
      }

      setStatus("正在测工具调用");
      const toolCall = await probeRelayTools(target);
      controller.signal.throwIfAborted();
      setTools(toolCall);
      setStatus(stopsRelayCheck(toolCall.status) ? "站点拒绝请求，检测已停止。" : "检测结束");
    } catch {
      setStatus(controller.signal.aborted ? "已停止，保留已完成的结果。" : "检测中断。");
    } finally {
      running.current = undefined;
      setBusy(false);
    }
  }

  const reportedNames = [
    ...new Set([...samples, whole].flatMap((sample) => (sample?.model ? [sample.model] : []))),
  ];
  const anyResponse = samples.some((sample) => sample.hasText) || whole?.hasText;
  const testedOtherTarget = tested && (tested.base !== address || tested.model !== model.trim());
  return (
    <UpstreamSettingsSheet
      title={pickSite ? "选择检测站点" : "中转站检测"}
      onClose={pickSite ? () => setPickSite(false) : onClose}
    >
      {pickSite ? (
        <UpstreamSitePicker
          legacy={[settings.customBaseUrl, ...(settings.savedUpstreamAddresses ?? [])]}
          onRemove={(removed) => {
            if (removed !== directoryAddress) return;
            setBase("");
            setKey("");
            setModel("");
            setKeyNotice("");
            setEdit(true);
          }}
          onPick={(site) => {
            setBase(site.address);
            const same = site.address === directoryAddress;
            const current = site.address === upstreamAddressId(settings.customBaseUrl);
            const nextKey =
              (same && key) || (current && settings.customApiKey) || site.keys?.[0]?.value || "";
            const nextModel =
              (same && model) || (current && settings.upstreamModel) || site.model || "";
            setKey(nextKey);
            setModel(nextModel);
            setKeyNotice("");
            setEdit(!nextKey.trim() || !nextModel.trim());
            setPickSite(false);
          }}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 rounded-2xl border border-line p-3">
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-medium [overflow-wrap:anywhere]">
                {address ? new URL(address).host : "选择检测站点"}
              </p>
              {model.trim() && (
                <p className="k-note truncate" title={model.trim()}>
                  {model.trim()}
                </p>
              )}
            </div>
            <button
              type="button"
              className="k-btn shrink-0"
              disabled={busy}
              onClick={() => setPickSite(true)}
            >
              切换
            </button>
            {configured && (
              <button
                type="button"
                className="k-btn shrink-0"
                disabled={busy}
                aria-expanded={showEditor}
                onClick={() => setEdit(!edit)}
              >
                {showEditor ? "收起" : "编辑"}
              </button>
            )}
          </div>
          <UpstreamKeySwitch
            key={directoryAddress}
            keys={savedKeys}
            value={key}
            disabled={busy}
            onPick={(value) => {
              setKey(value);
              setKeyNotice("");
            }}
          />
          {showEditor && (
            <div className="grid gap-2">
              <label className="text-sm">
                API 地址
                <input
                  className="k-input mt-1 w-full"
                  value={base}
                  disabled={busy}
                  autoCapitalize="none"
                  onChange={(event) => {
                    if (upstreamAddressId(event.target.value) !== directoryAddress) {
                      setKey("");
                      setKeyNotice("");
                    }
                    setBase(event.target.value);
                  }}
                />
              </label>
              <label className="text-sm">
                API 密钥
                <input
                  className="k-input mt-1 w-full"
                  type="password"
                  value={key}
                  disabled={busy}
                  autoComplete="off"
                  onChange={(event) => {
                    setKey(event.target.value);
                    setKeyNotice("");
                  }}
                />
              </label>
              {directoryAddress &&
                key.trim() &&
                !savedKeys.some((row) => row.value === key.trim()) && (
                  <button
                    type="button"
                    className="k-btn justify-self-start"
                    disabled={busy}
                    onClick={rememberKey}
                  >
                    记住这把密钥
                  </button>
                )}
              <label className="text-sm">
                模型 ID
                <input
                  className="k-input mt-1 w-full"
                  value={model}
                  disabled={busy}
                  autoCapitalize="none"
                  onChange={(event) => setModel(event.target.value)}
                />
              </label>
            </div>
          )}
          {keyNotice && (
            <p role="status" className="k-note">
              {keyNotice}
            </p>
          )}
          <p className="k-note">一轮最多 7 次模型测试，可能消耗额度。</p>
          {busy ? (
            <button type="button" className="k-btn" onClick={() => running.current?.abort()}>
              停止检测
            </button>
          ) : (
            <button
              type="button"
              className="k-btn k-btn--primary"
              disabled={!configured}
              onClick={() => void run()}
            >
              开始检测
            </button>
          )}
          {status && (
            <p className={status === "检测结束" ? "sr-only" : "k-note"} role="status">
              {status}
            </p>
          )}
          {tested && (
            <section aria-label="检测结果" className="space-y-2">
              <div>
                <h3 className="text-base font-semibold">检测结果</h3>
                {testedOtherTarget && (
                  <p className="k-note break-all">
                    {new URL(tested.base).host} · {tested.model}
                  </p>
                )}
                <p className="k-note">本轮用的是 {tested.keyLabel}</p>
              </div>
              <div className="divide-y divide-line rounded-2xl border border-line text-sm">
                <div className="space-y-1 px-3 py-2.5">
                  <h4 className="font-semibold">流式与非流式</h4>
                  <p>流式 · {streamingResult(samples)}</p>
                  <p>
                    非流式 ·{" "}
                    {whole?.complete
                      ? `整段返回，${seconds(whole.elapsedMs)}`
                      : whole
                        ? timingNote(whole)
                        : "未测"}
                  </p>
                </div>
                <div className="px-2 py-2.5 sm:px-3">
                  <table
                    aria-label="三次流式计时"
                    className="w-full table-fixed text-center text-xs tabular-nums sm:text-sm"
                  >
                    <thead>
                      <tr className="border-b border-line font-medium">
                        <th scope="col" className="w-[34%] py-2 text-left">
                          流式计时
                        </th>
                        {Array.from({ length: STREAM_ATTEMPTS }, (_, index) => (
                          <th key={index} scope="col" className="py-2">
                            第 {index + 1} 次
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b border-line">
                        <th scope="row" className="py-2 text-left font-medium">
                          首字出字时长
                        </th>
                        {Array.from({ length: STREAM_ATTEMPTS }, (_, index) => (
                          <td key={index} className="whitespace-nowrap py-2">
                            {seconds(samples[index]?.firstTextMs)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <th scope="row" className="py-2 text-left font-medium">
                          整段回复时长
                        </th>
                        {Array.from({ length: STREAM_ATTEMPTS }, (_, index) => (
                          <td key={index} className="whitespace-nowrap py-2">
                            {seconds(
                              samples[index]?.complete ? samples[index].elapsedMs : undefined,
                            )}
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                  {samples.map((sample, index) => {
                    const note = timingNote(sample);
                    return (
                      note && (
                        <p className="k-note pl-1" key={index}>
                          第 {index + 1} 次：{note}。
                        </p>
                      )
                    );
                  })}
                </div>
                <div className="space-y-1 px-3 py-2.5">
                  <h4 className="font-semibold">分词指纹</h4>
                  <p>
                    {fingerprint?.tokens === undefined
                      ? (fingerprint?.detail ?? "未测")
                      : `站点回报 ${fingerprint.tokens} 个输入 Token`}
                  </p>
                  {fingerprint?.tokens !== undefined && (
                    <p className="k-note">暂无同版本、同口径的参考计数</p>
                  )}
                </div>
                <div className="space-y-1 px-3 py-2.5">
                  <h4 className="font-semibold">身份验证</h4>
                  <p className="break-all">请求的模型 · {tested.model}</p>
                  <p className="break-all">
                    站点回报 ·{" "}
                    {reportedNames.join("、") || (anyResponse ? "未回报模型名" : "未取得")}
                  </p>
                  <p className="k-note">身份未确认 · 暂无可信的同版本行为参考</p>
                </div>
                <div className="space-y-1 px-3 py-2.5">
                  <h4 className="font-semibold">工具调用</h4>
                  <p>{tools ? (tools.pass ? "通过" : "未通过本次测试") : "未测"}</p>
                  {tools && <p className="k-note">{tools.detail}</p>}
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </UpstreamSettingsSheet>
  );
}
