import { useEffect, useRef, useState } from "react";
import { useApp } from "@/lib/store";
import { normalizeUpstreamAddress } from "@/lib/upstream-directory";
import {
  measureRelaySample,
  probeUpstreamModel,
  type RelaySample,
  type UpstreamProbeResult,
} from "@/lib/upstream-probe";
import { ModelIdentityCheck } from "./model-identity-check";
import { UpstreamSettingsSheet } from "./upstream-settings-sheet";
import { UpstreamSitePicker } from "./upstream-site-picker";

const SAMPLE_COUNT = 3;

function median(values: (number | undefined)[]) {
  const sorted = values
    .filter((value): value is number => value !== undefined)
    .sort((a, b) => a - b);
  if (!sorted.length) return undefined;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

export function UpstreamDiagnostics({ onClose }: { onClose: () => void }) {
  const settings = useApp((state) => state.settings);
  const [base, setBase] = useState(settings.customBaseUrl);
  const [key, setKey] = useState(settings.customApiKey);
  const [model, setModel] = useState(settings.upstreamModel);
  const [mode, setMode] = useState<"quality" | "identity">("quality");
  const [identityBusy, setIdentityBusy] = useState(false);
  const [pickSite, setPickSite] = useState(false);
  const [extended, setExtended] = useState(false);
  const [busy, setBusy] = useState(false);
  const locked = busy || identityBusy;
  const [samples, setSamples] = useState<RelaySample[]>([]);
  const [protocol, setProtocol] = useState<UpstreamProbeResult>();
  const [status, setStatus] = useState("");
  const [tested, setTested] = useState<{ base: string; model: string }>();
  const running = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => running.current?.abort(), []);

  async function run() {
    const address = normalizeUpstreamAddress(base);
    if (running.current || !address || !key.trim() || !model.trim()) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setSamples([]);
    setProtocol(undefined);
    setTested({ base: address, model: model.trim() });
    const target = { base: address, key, model, signal: controller.signal };
    try {
      for (let index = 0; index < SAMPLE_COUNT; index++) {
        setStatus(`正在测第 ${index + 1} / ${SAMPLE_COUNT} 次`);
        const sample = await measureRelaySample(target);
        controller.signal.throwIfAborted();
        setSamples((previous) => [...previous, sample]);
        if (/^HTTP (401|402|403|429)$/.test(sample.detail ?? "")) {
          setStatus("上游拒绝请求，已停止本轮。");
          return;
        }
      }
      if (extended) {
        setStatus("正在检查模型清单、分词、思考和工具调用");
        setProtocol(await probeUpstreamModel(target));
      }
      setStatus("检测结束");
    } catch {
      setStatus(
        controller.signal.aborted ? "已停止，保留完成的样本。" : "检测未完成，请检查地址和网络。",
      );
    } finally {
      running.current = undefined;
      setBusy(false);
    }
  }

  const complete = samples.filter((sample) => sample.complete);
  const firstText = median(complete.map((sample) => sample.firstTextMs));
  const speed = median(complete.map((sample) => sample.charsPerSecond));
  return (
    <UpstreamSettingsSheet
      title={pickSite ? "选择检测站点" : "中转站质量检测"}
      onClose={pickSite ? () => setPickSite(false) : onClose}
    >
      {pickSite ? (
        <UpstreamSitePicker
          legacy={[settings.customBaseUrl, ...(settings.savedUpstreamAddresses ?? [])]}
          onPick={(site) => {
            setBase(site.address);
            const current = site.address === normalizeUpstreamAddress(settings.customBaseUrl);
            setKey(site.key ?? (current ? settings.customApiKey : ""));
            setModel(site.model ?? (current ? settings.upstreamModel : ""));
            setPickSite(false);
          }}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <div role="group" aria-label="检测类型" className="grid grid-cols-2 gap-2">
            {(
              [
                ["quality", "速度与稳定性"],
                ["identity", "模型验真"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={mode === id ? "k-btn k-btn--primary" : "k-btn"}
                aria-pressed={mode === id}
                disabled={locked}
                onClick={() => setMode(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="k-btn"
            disabled={locked}
            onClick={() => setPickSite(true)}
          >
            选择站点
          </button>
          <label className="block text-sm">
            API 地址
            <input
              className="k-input w-full"
              value={base}
              disabled={locked}
              autoCapitalize="none"
              onChange={(event) => {
                if (normalizeUpstreamAddress(event.target.value) !== normalizeUpstreamAddress(base))
                  setKey("");
                setBase(event.target.value);
              }}
            />
          </label>
          <label className="block text-sm">
            API 密钥
            <input
              className="k-input w-full"
              type="password"
              value={key}
              disabled={locked}
              autoComplete="off"
              onChange={(event) => setKey(event.target.value)}
            />
          </label>
          <label className="block text-sm">
            模型 ID
            <input
              className="k-input w-full"
              value={model}
              disabled={locked}
              onChange={(event) => setModel(event.target.value)}
            />
          </label>
          {mode === "identity" ? (
            <ModelIdentityCheck base={base} apiKey={key} model={model} onBusy={setIdentityBusy} />
          ) : (
            <>
              <p className="k-note">发送 3 次固定请求，可能消耗额度。</p>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={extended}
                  disabled={busy}
                  onChange={(event) => setExtended(event.target.checked)}
                />
                加测协议兼容性（额外 1 次清单查询与 4 次聊天请求）
              </label>
              {busy ? (
                <button type="button" className="k-btn" onClick={() => running.current?.abort()}>
                  停止检测
                </button>
              ) : (
                <button
                  type="button"
                  className="k-btn k-btn--primary"
                  onClick={() => void run()}
                  disabled={!normalizeUpstreamAddress(base) || !key.trim() || !model.trim()}
                >
                  开始检测
                </button>
              )}
              {status && (
                <p className="k-note" role="status">
                  {status}
                </p>
              )}
              {tested && samples.length > 0 && (
                <section aria-label="检测结果" className="border-t border-line pt-3">
                  <p className="break-all text-sm font-medium">{tested.model}</p>
                  <p className="k-note break-all">{tested.base}</p>
                  <p className="my-2 text-sm">
                    正常完成 {complete.length}/{samples.length} · 答案校验{" "}
                    {complete.filter((row) => row.correct).length}/{samples.length}
                  </p>
                  <p className="text-sm">
                    首字中位数 {firstText === undefined ? "未测得" : `${firstText} ms`}
                    {" · "}流式速度中位数 {speed === undefined ? "未测得" : `${speed} 字符/秒`}
                  </p>
                  <ul className="mt-2 space-y-2">
                    {samples.map((sample, index) => (
                      <li key={index} className="k-note">
                        第 {index + 1} 次 ·{" "}
                        {sample.mode === "stream"
                          ? `${sample.chunks} 个正文分片`
                          : sample.mode === "buffered"
                            ? "整段返回"
                            : "无可用响应"}
                        {" · "}总耗时 {sample.totalMs} ms
                        {sample.firstTextMs !== undefined && ` · 首字 ${sample.firstTextMs} ms`}
                        {sample.detail && ` · ${sample.detail}`}
                      </li>
                    ))}
                  </ul>
                  {samples.some((sample) => sample.mode === "buffered") && (
                    <p className="k-note mt-2">
                      整段返回可能来自站点，也可能来自 Android 原生网络回退。该样本没有流式速度。
                    </p>
                  )}
                  <p className="k-note mt-2">
                    固定题检查格式和内容完整性。同模型、同网络的结果才适合横比。
                  </p>
                </section>
              )}
              {protocol && (
                <section aria-label="协议兼容性" className="space-y-2 border-t border-line pt-3">
                  {protocol.items.map((item) => (
                    <div key={item.key}>
                      <p className="text-sm">
                        {item.label} ·{" "}
                        {item.pass === true ? "通过" : item.pass === false ? "未通过" : "未确认"}
                      </p>
                      <p className="k-note">{item.detail}</p>
                    </div>
                  ))}
                  {protocol.verdict.map((line) => (
                    <p key={line} className="k-note">
                      {line}
                    </p>
                  ))}
                  <p className="k-note">
                    分词数只能辅助对比，上游返回的模型名和用量可能由站点改写。
                  </p>
                </section>
              )}
            </>
          )}
        </div>
      )}
    </UpstreamSettingsSheet>
  );
}
