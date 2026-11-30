import { useEffect, useRef, useState } from "react";
import { normalizeUpstreamAddress } from "@/lib/upstream-directory";
import {
  auditIdentity,
  checkIdentityCapability,
  identityBudget,
  identityCapabilities,
  identityVersions,
  type IdentityVersion,
} from "@/lib/model-identity";

const referenceGroups = [
  ["GPT", /^gpt-/],
  ["Claude", /^claude-/],
  ["Gemini", /^gemini-/],
  ["DeepSeek", /^deepseek-/],
  ["其他模型", /^(?!gpt-|claude-|gemini-|deepseek-)/],
] as const;

const verdictText = {
  compatible: "与参考未见明显偏离",
  different: "明显偏离参考",
  insufficient: "证据不足",
};

export function ModelIdentityCheck({
  base,
  apiKey,
  model,
  onBusy,
}: {
  base: string;
  apiKey: string;
  model: string;
  onBusy: (busy: boolean) => void;
}) {
  const [selected, setSelected] = useState<IdentityVersion | "" | "capabilities">("");
  const exact = identityVersions.find((version) => version === model.trim().split("/").at(-1));
  const version = selected === "capabilities" ? undefined : selected || exact;
  const [budget, setBudget] = useState<{ version: IdentityVersion; count: number }>();
  const [context, setContext] = useState(false);
  const [officialKey, setOfficialKey] = useState("");
  const [officialModel, setOfficialModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof auditIdentity>>>();
  const [checks, setChecks] = useState<{ label: string; passed: boolean | null }[]>([]);
  const [runLabel, setRunLabel] = useState("");
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!version) return;
    let current = true;
    void identityBudget(version)
      .then((count) => {
        if (current) setBudget({ version, count });
      })
      .catch(() => {
        if (current) setStatus("参考题库加载失败。");
      });
    return () => {
      current = false;
    };
  }, [version]);

  const officialRequested = Boolean(
    version?.startsWith("gpt-") && (officialKey.trim() || officialModel.trim()),
  );
  const officialVersion = officialModel.trim() || version || "";
  const count = budget?.version === version ? budget?.count : undefined;
  const requestCount = 4 + Number(context) + (count ?? 0) * (officialRequested ? 2 : 1);
  const ready = Boolean(
    normalizeUpstreamAddress(base) &&
    apiKey.trim() &&
    model.trim() &&
    (!version || count !== undefined) &&
    (!officialRequested ||
      (version && officialKey.trim() && /^gpt-[\w.-]+$/i.test(officialVersion))),
  );

  async function run() {
    if (!ready || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    onBusy(true);
    setStatus("");
    setChecks([]);
    setResult(undefined);
    setRunLabel(`${model.trim()} · ${new URL(base.trim()).host}`);
    const target = {
      base: base.trim(),
      key: apiKey.trim(),
      model: model.trim(),
      signal: controller.signal,
    };
    try {
      for (const { id, label } of identityCapabilities) {
        if (id === "context" && !context) continue;
        setStatus(`检查${label}…`);
        let passed: boolean | null;
        try {
          passed = await checkIdentityCapability(target, id);
        } catch (error) {
          controller.signal.throwIfAborted();
          if (error instanceof Error && /HTTP (401|402|403|429)/.test(error.message)) throw error;
          passed = null;
        }
        controller.signal.throwIfAborted();
        setChecks((previous) => [...previous, { label, passed }]);
      }
      if (version) {
        const verdict = await auditIdentity(
          target,
          version,
          (phase, done) => setStatus(`${phase} ${done}/${count}`),
          officialRequested ? { key: officialKey.trim(), model: officialVersion } : undefined,
        );
        controller.signal.throwIfAborted();
        setResult(verdict);
      }
      setStatus("");
    } catch (error) {
      const message =
        error instanceof Error ? /HTTP (400|401|402|403|404|422|429)/.exec(error.message) : null;
      setStatus(
        controller.signal.aborted
          ? "已停止。"
          : message
            ? `上游返回 ${message[0]}。`
            : "检测中断，请检查网络后重试。",
      );
    } finally {
      active.current = undefined;
      setBusy(false);
      onBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3">
      <label className="text-sm">
        声明模型
        <select
          className="k-input w-full"
          disabled={busy}
          value={selected || version || ""}
          onChange={(event) =>
            setSelected(event.target.value as IdentityVersion | "" | "capabilities")
          }
        >
          <option value="">自动匹配</option>
          <option value="capabilities">只查能力</option>
          {referenceGroups.map(([label, pattern]) => (
            <optgroup key={label} label={label}>
              {identityVersions
                .filter((id) => pattern.test(id))
                .map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted">加测选项</summary>
        <label className="my-2 flex items-center gap-2">
          <input
            type="checkbox"
            checked={context}
            disabled={busy}
            onChange={(event) => setContext(event.target.checked)}
          />
          长文取回（约 5 万字符）
        </label>
        {version?.startsWith("gpt-") && (
          <>
            <label className="block">
              OpenAI 官方 Key（可选）
              <input
                type="password"
                value={officialKey}
                disabled={busy}
                autoComplete="off"
                className="k-input w-full"
                onChange={(event) => setOfficialKey(event.target.value)}
              />
            </label>
            {officialRequested && (
              <label className="mt-2 block">
                官方模型 ID
                <input
                  value={officialModel}
                  disabled={busy}
                  placeholder={version}
                  className="k-input w-full"
                  onChange={(event) => setOfficialModel(event.target.value)}
                />
              </label>
            )}
          </>
        )}
      </details>
      <p className="k-note">
        {version && count === undefined
          ? "正在加载参考题库…"
          : `最多 ${requestCount} 次请求，可能消耗额度。${version ? "" : " 没有匹配的指纹基线。"}`}
      </p>
      {busy ? (
        <button type="button" className="k-btn" onClick={() => active.current?.abort()}>
          停止
        </button>
      ) : (
        <button
          type="button"
          className="k-btn k-btn--primary"
          disabled={!ready}
          onClick={() => void run()}
        >
          {version ? "开始验真" : "检查能力"}
        </button>
      )}
      {status && (
        <p role="status" className="k-note">
          {status}
        </p>
      )}
      {(checks.length > 0 || result) && (
        <section aria-label="验真结果" className="space-y-2 border-t border-line pt-3">
          <p className="k-note break-all">{runLabel}</p>
          {result && (
            <>
              <h3 className="text-sm font-semibold">{verdictText[result.verdict]}</h3>
              <p className="k-note">
                有效 {result.sample.valid}/{result.total} · 偏离 {result.sample.mismatches} 题
              </p>
              <p className="k-note">
                基线 {result.referenceLabel} · 偏离 {result.reference.mismatches}/
                {result.reference.valid}
              </p>
              {result.referenceProtocol !== "openai-chat" && (
                <p className="k-note">
                  参考协议{result.referenceProtocol ? `为 ${result.referenceProtocol}` : "未标注"}
                  ，当前通过 Chat Completions 测试。
                </p>
              )}
            </>
          )}
          <div className="grid grid-cols-2 gap-2 text-sm">
            {checks.map(({ label, passed }) => (
              <div key={label}>
                {label}{" "}
                <span className="text-muted">
                  {passed === null ? "未确认" : passed ? "通过" : "未通过"}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
