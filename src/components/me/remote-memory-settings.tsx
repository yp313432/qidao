import { KOpt, RangeLockGroup } from "@/components/ui-kit";
import { install, installed } from "@/lib/local-bge";
import { useEffect, useRef, useState } from "react";
import { Row, SliderRow } from "./me-widgets";
import { useApp } from "@/lib/store";
import { modeOf } from "@/lib/awareness";
import { checkOrigin } from "@/lib/memory-turn";
import { isLive } from "@/lib/memory";
import { dailyCandidates } from "@/lib/experience";
import { blockToRecallable } from "@/lib/summary-blocks";
import {
  bounded,
  defaults,
  loadRemote,
  providers,
  resolveProfile,
  saveRemote,
  type Profile,
  type Provider,
  type RemoteSettings,
} from "@/lib/recall-provider";
import { probeModels, remoteSearch, vectorIndex, clearVectors } from "@/lib/remote-recall";

export function RemoteMemorySettings() {
  const [ready, setReady] = useState<boolean | null>(null);
  const [s, set] = useState(defaults);
  const [msg, tell] = useState("");
  const [query, ask] = useState("");
  const [busy, working] = useState(false);
  const job = useRef<AbortController | null>(null);
  const allowed =
    useApp((st) => st.settings.recallEnabled !== false) && modeOf("memory") !== "deny";
  useEffect(() => {
    set(loadRemote());
    void installed()
      .then(setReady)
      .catch(() => setReady(null));
    return () => job.current?.abort();
  }, []);
  const id = s.provider,
    p = s.profiles[id];
  function apply(next: RemoteSettings) {
    try {
      if (next.enabled) resolveProfile(next);
      saveRemote(next);
      set(next);
      tell("");
    } catch (e) {
      tell(e instanceof Error ? e.message : "配置保存失败");
    }
  }
  function edit(change: Partial<Profile>) {
    const updated = { ...p, ...change };
    if (change.embedUrl !== undefined) updated.apiKey = "";
    if (change.rankUrl !== undefined) {
      updated.rankKey = "";
      updated.apiKey = "";
    }

    apply({ ...s, enabled: false, profiles: { ...s.profiles, [id]: updated } });
  }
  const field = (key: keyof Profile, label: string, hint = "", secret = false) => (
    <label className="block space-y-1">
      <span className="k-row__meta">{label}</span>
      <input
        className="k-input w-full"
        type={secret ? "password" : "text"}
        autoCapitalize="off"
        spellCheck={false}
        autoComplete="off"
        placeholder={hint}
        value={p[key]}
        onChange={(e) => edit({ [key]: e.target.value })}
      />
    </label>
  );
  async function run(action: "install" | "probe" | "build" | "search" | "clear") {
    const controller = new AbortController();
    job.current = controller;
    working(true);
    tell("处理中…");
    try {
      if (action === "install") {
        tell("正在下载并校验中文模型…");
        const ok = await install(controller.signal);
        setReady(ok);
        tell(ok ? "模型已就绪。开启后可点「建立 / 补齐索引」。" : "下载未完成");
        return;
      }
      if (action === "clear") {
        await clearVectors();
        tell("本机向量索引已清空，原记忆保留。");
        return;
      }
      if (action === "probe") {
        tell(await probeModels(s, controller.signal));
        return;
      }
      if (!allowed || !s.enabled) throw Error("请检查记忆权限与检索开关");
      const st = useApp.getState();
      const records = st.memories.filter(
        (m) => isLive(m) && checkOrigin(st.conversations, m.origin),
      );
      const blocks =
        id === "local" || s.summaries
          ? dailyCandidates(st.conversations, "", action === "build" ? "以前" : query).map(
              blockToRecallable,
            )
          : [];
      const list = [...records, ...blocks];
      if (action === "build") {
        await bounded(
          (sig) => vectorIndex(s, list, sig, (n, total) => tell("建立索引 · " + n + " / " + total)),
          600000,
          controller.signal,
        );
        tell("索引已补齐 · " + list.length + " 条");
        return;
      }
      const start = performance.now();
      const r = await remoteSearch(s, list, query, controller.signal, 20000);
      tell(
        Math.round(performance.now() - start) +
          " ms · " +
          (r.items
            .map(
              (t) =>
                t.why +
                " " +
                (t.score ? t.score.toFixed(3) : "") +
                " · " +
                t.memory.content.slice(0, 90),
            )
            .join("\n") || "没有通过门槛的记录"),
      );
    } catch (e) {
      tell(controller.signal.aborted ? "已停止" : e instanceof Error ? e.message : "请求失败");
    } finally {
      working(false);
      job.current = null;
    }
  }
  return (
    <details className="k-card mt-3">
      <summary className="k-row__title cursor-pointer">
        语义检索 · {s.enabled && allowed ? providers[id] : "基础匹配"}
      </summary>
      <fieldset className="mt-3 min-w-0 space-y-3" disabled={busy}>
        <div className="grid grid-cols-2 gap-1">
          {(Object.keys(providers) as Provider[]).map((k) => (
            <KOpt active={id === k}
              key={k}
              type="button"
              aria-pressed={id === k}
              onClick={() => {
                if (k !== id) apply({ ...s, provider: k, enabled: false, summaries: false });
              }}
            >
              {id === k ? "✓ " : ""}
              {providers[k]}
            </KOpt>
          ))}
        </div>
        {id === "local" ? (
          <>
            <p className="k-row__title">BGE-small-zh v1.5 · 中文</p>
            <p className="k-hint">
              首次从 Hugging Face 下载约 24
              MB，之后在手机上检索日常记忆和摘要。选中的片段会随对话发给聊天模型。
            </p>
            {ready === null ? (
              <p className="k-hint">本地模型需要安卓客户端，当前可使用基础匹配。</p>
            ) : (
              <>
                <button type="button" className="k-btn" onClick={() => run("install")}>
                  {ready ? "重新下载模型" : "下载中文模型"}
                </button>
                {ready && (
                  <button type="button" className="k-btn" onClick={() => run("probe")}>
                    测试本地模型
                  </button>
                )}
              </>
            )}
            <Row
              label="本地语义检索"
              hint="未开启或模型不可用时使用基础匹配，不会切到第三方接口。"
              checked={s.enabled}
              disabled={(!ready || !allowed) && !s.enabled}
              onChange={(enabled) => apply({ ...s, enabled })}
            />
          </>
        ) : (
          <>
            <p className="k-hint">
              填完整 HTTPS 地址，支持 OpenAI
              格式向量接口。重排可选，留空时在本机按相似度排序。更换地址会清空相关密钥。
            </p>
            {field("embedUrl", "向量接口", "https://…/v1/embeddings")}
            {field("embed", "向量模型")}
            {field("rankUrl", "重排接口（可选）", "https://…/v1/rerank")}
            {field("rank", "重排模型（可选）")}
            {field("apiKey", "向量 API 密钥", "只保存在本机", true)}
            {field("rankKey", "重排 API 密钥", "同一服务可留空复用", true)}
            <button type="button" className="k-btn" onClick={() => run("probe")}>
              测试接口
            </button>
            <Row
              label="远程语义检索"
              hint="查询文字和记忆片段会发送至所填接口，可能产生费用。测试只发示例句。"
              checked={s.enabled}
              disabled={!allowed && !s.enabled}
              onChange={(enabled) => apply({ ...s, enabled })}
            />
            <Row
              label="同时发送日常摘要要点"
              hint="关闭时，摘要只在本地检索。剧本和隐身对话不参与。"
              checked={s.summaries}
              onChange={(summaries) => apply({ ...s, summaries })}
            />
          </>
        )}
        <RangeLockGroup label="语义检索调整" key={id}>
          <SliderRow
            label={p.rankUrl ? "重排门槛" : "向量相似度门槛"}
            value={p.threshold}
            min={0}
            max={100}
            step={5}
            unit="%"
            onChange={(threshold) =>
              apply({ ...s, profiles: { ...s.profiles, [id]: { ...p, threshold } } })
            }
          />
          <SliderRow
            label="最多选取"
            value={p.limit}
            min={1}
            max={6}
            step={1}
            unit=" 条"
            onChange={(limit) => apply({ ...s, profiles: { ...s.profiles, [id]: { ...p, limit } } })}
          />
        </RangeLockGroup>
        <p className="k-hint">
          分数只用于筛选，关键词仍可独立命中。切换模式后需重新开启。
          {id === "custom"
            ? "补齐会发送缺少向量的已选记录，每条最多 600 字。"
            : "补齐旧记忆时手机运算量较大，可随时停止。"}
        </p>
        <div className="flex flex-wrap gap-2">
          <button className="k-btn" disabled={!allowed || !s.enabled} onClick={() => run("build")}>
            建立 / 补齐索引
          </button>
          <button className="k-btn" onClick={() => run("clear")}>
            清空全部向量缓存
          </button>
        </div>
        <input
          className="k-input w-full"
          aria-label="模拟检索问题"
          placeholder="输入一句话，看看能想起什么"
          value={query}
          onChange={(e) => ask(e.target.value)}
        />
        <button
          className="k-btn"
          disabled={!query.trim() || !allowed || !s.enabled}
          onClick={() => run("search")}
        >
          模拟检索
        </button>
      </fieldset>
      {busy && (
        <button className="k-btn" onClick={() => job.current?.abort()}>
          停止
        </button>
      )}
      {msg && (
        <p role="status" className="k-hint mt-2 whitespace-pre-wrap break-words">
          {msg}
        </p>
      )}
    </details>
  );
}
