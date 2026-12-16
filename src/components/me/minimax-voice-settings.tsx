import { KButton } from "@/components/ui-kit";
import { loadMiniMaxDrafts, saveMiniMaxDrafts } from "@/lib/minimax-drafts";
import { useEffect, useRef, useState } from "react";
import {
  activateMiniMaxVoice, cloneMiniMaxVoice, designMiniMaxVoice, uploadMiniMaxVoice,
  type MiniMaxVoiceDraft,
} from "@/lib/minimax-voice";

type Config = { baseUrl: string; apiKey: string; ttsModel: string };
const SAMPLE = "你好呀。今天过得怎么样？如果你不急，我们就慢慢聊。";
const errorText = (err: unknown) => err instanceof Error ? err.message : "请求未完成";

export function MiniMaxVoiceSettings({ config, activeVoice, onUse }: {
  config: Config | null; activeVoice: string; onUse: (id: string) => void;
}) {
  const [mode, setMode] = useState<"design" | "clone" | null>(null);
  const [prompt, setPrompt] = useState("");
  const [name, setName] = useState("");
  const [sample, setSample] = useState(SAMPLE);
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [denoise, setDenoise] = useState(false);
  const [volume, setVolume] = useState(false);
  const [drafts, setDrafts] = useState<MiniMaxVoiceDraft[]>([]);
  const [pending, setPending] = useState<MiniMaxVoiceDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingDrafts, setLoadingDrafts] = useState(false);
  const [status, setStatus] = useState("");
  const [uploaded, setUploaded] = useState(false);
  const [alreadyUsed, setAlreadyUsed] = useState<string[]>([]);
  const upload = useRef<{ file: File; id: string } | null>(null);
  const urls = useRef<string[]>([]);
  const generation = useRef(0);
  const lock = useRef(false);
  const audioRefs = useRef(new Map<string, HTMLAudioElement>());

  useEffect(() => {
    generation.current++;
    lock.current = false;
    upload.current = null;
    setDrafts([]);
    setPending(null);
    setStatus("");
    setBusy(false);
    setUploaded(false);
    setAlreadyUsed([]);
    const token = generation.current;
    setLoadingDrafts(Boolean(config));
    if (config) void loadMiniMaxDrafts(config.baseUrl, config.apiKey).then((history) => {
      if (token !== generation.current) return;
      setAlreadyUsed(history.used);
      setDrafts(history.drafts.map((draft) => {
        if (typeof draft.preview === "string") return { ...draft, preview: draft.preview };
        const preview = URL.createObjectURL(draft.preview);
        urls.current.push(preview);
        return { ...draft, preview };
      }));
    }).catch(() => {
      if (token === generation.current) setStatus("本机草稿没能读出来，仍可以试听。");
    }).finally(() => {
      if (token === generation.current) setLoadingDrafts(false);
    });
    return () => {
      generation.current++;
      for (const url of urls.current) URL.revokeObjectURL(url);
      urls.current = [];
    };
  }, [config?.apiKey, config?.baseUrl]);

  async function generate() {
    if (!config || lock.current || !mode || !sample.trim()) return;
    if (mode === "design" && !prompt.trim()) return setStatus("先写一句你想要的声音。");
    if (mode === "clone" && (!file || !consent)) return setStatus("先选音频并确认使用权。");
    if (mode === "clone" && file && (!/\.(mp3|m4a|wav)$/i.test(file.name) || file.size > 20_000_000)) {
      return setStatus("请选择不超过 20 MB 的 MP3、M4A 或 WAV。");
    }
    const token = generation.current;
    let step = mode === "design" ? "设计音色" : "上传复刻音频";
    lock.current = true;
    setBusy(true);
    setStatus(step + "中…");
    const text = sample.trim();
    try {
      let result: { id: string; preview: string };
      if (mode === "clone" && file) {
        let id = upload.current?.file === file ? upload.current.id : "";
        if (!id) {
          id = await uploadMiniMaxVoice(config, file);
          if (token !== generation.current) return;
          upload.current = { file, id };
          setUploaded(true);
        }
        step = "克隆与生成试听";
        setStatus(step + "中…");
        result = await cloneMiniMaxVoice(config, id, text, config.ttsModel, denoise, volume);
      } else {
        result = await designMiniMaxVoice(config, prompt.trim(), text);
      }
      if (token !== generation.current) {
        if (result.preview.startsWith("blob:")) URL.revokeObjectURL(result.preview);
        return;
      }
      if (result.preview.startsWith("blob:")) urls.current.push(result.preview);
      const next = [...drafts, {
        ...result, label: name.trim() || (mode === "design" ? "设计音色" : "克隆音色"),
        text, temporary: mode === "clone",
      }].slice(-4);
      setDrafts(next);
      try {
        await saveMiniMaxDrafts(config.baseUrl, config.apiKey, next, alreadyUsed, result.id);
        if (token === generation.current) setStatus("试听已存为本机草稿，当前音色没有更换。");
      } catch {
        if (token === generation.current) setStatus("可以试听，但本机没能保存这条草稿。");
      }
    } catch (err) {
      if (token === generation.current) {
        setStatus(step + "失败：" + errorText(err));
        // Invalid upstream upload references must not be retried forever.
        if (step.startsWith("克隆") && /file.?id|file not found|文件.*不存在/i.test(errorText(err))) {
          upload.current = null;
          setUploaded(false);
        }
      }
    } finally {
      if (token === generation.current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }

  async function activate(draft: MiniMaxVoiceDraft) {
    if (!config || lock.current) return;
    const token = generation.current;
    lock.current = true;
    setBusy(true);
    setStatus("正在正式启用…");
    try {
      await activateMiniMaxVoice(config, draft.id, config.ttsModel);
      if (token !== generation.current) return;
      const used = [...alreadyUsed, draft.id];
      setAlreadyUsed(used);
      void saveMiniMaxDrafts(config.baseUrl, config.apiKey, drafts, used).catch(() => {});
      onUse(draft.id);
      setPending(null);
      setStatus("已设为当前音色。");
    } catch (err) {
      if (token === generation.current) setStatus("启用未确认，未换音色：" + errorText(err));
    } finally {
      if (token === generation.current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }

  return <section className="mt-3 space-y-2" aria-label="MiniMax 音色">
    <p className="text-[11px] text-muted">MiniMax 音色 · 先试听，不自动替换</p>
    <div className="k-tabs">
      <button type="button" className="k-tab k-tab--raised" data-active={mode === "design" || undefined}
        onClick={() => { setMode("design"); setStatus(""); }} disabled={busy}>捏一个</button>
      <button type="button" className="k-tab k-tab--raised" data-active={mode === "clone" || undefined}
        onClick={() => { setMode("clone"); setStatus(""); }} disabled={busy}>克隆一个</button>
    </div>
    {mode && <>
      <input className="k-input w-full" aria-label="音色昵称" placeholder="音色昵称（可不填）"
        maxLength={30} value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
      {mode === "design" ? <textarea className="k-input w-full" aria-label="声音描述"
        placeholder="比如：清朗温润的青年音，少一点气声" rows={2} maxLength={500}
        value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={busy} /> : <>
        <input className="k-input w-full" type="file" aria-label="复刻音频"
          accept="audio/mpeg,audio/mp4,audio/wav,.mp3,.m4a,.wav" disabled={busy}
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            upload.current = null;
            setUploaded(false);
            setConsent(false);
          }} />
        <p className="text-[11px] text-muted">MP3 / M4A / WAV，10 秒至 5 分钟，最多 20 MB。{uploaded ? "这段已上传，重试不用再上传。" : ""}</p>
        <label className="block text-[12px]"><input type="checkbox" checked={consent} disabled={busy}
          onChange={(e) => setConsent(e.target.checked)} /> 我有权使用这段声音，并同意上传给 MiniMax</label>
        <details className="text-[12px]">
          <summary>高级设置</summary>
          <label className="block"><input type="checkbox" checked={denoise} disabled={busy}
            onChange={(e) => setDenoise(e.target.checked)} /> 降噪</label>
          <label className="block"><input type="checkbox" checked={volume} disabled={busy}
            onChange={(e) => setVolume(e.target.checked)} /> 音量均衡</label>
        </details>
      </>}
      <textarea className="k-input w-full" aria-label="试听台词" rows={2}
        value={sample} onChange={(e) => setSample(e.target.value)} maxLength={200} disabled={busy} />
      <p className="text-[11px] text-muted">{mode === "design" ? "按字数扣试听费，约 ¥2 / 万计费字符。" : "试听按所选合成模型的字符费计费。"} 第一次正式合成另收 ¥9.90 / 音色。</p>
      <KButton variant="primary" className="w-full" type="button" onClick={() => void generate()}
        disabled={busy || loadingDrafts || !config || !sample.trim() || (mode === "design" ? !prompt.trim() : !file || !consent)}>
        {busy ? "处理中…" : config ? "生成试听（按字计费）" : "先填写 MiniMax 密钥"}
      </KButton>
    </>}
    {drafts.length > 0 && <div className="space-y-2">
      <p className="text-[11px] text-muted">本机最近 {drafts.length} 条试听 · 重播不重新生成</p>
      {drafts.map((draft, index) => <div key={draft.id} className="space-y-1">
        <p className="text-[12px]">{String.fromCharCode(65 + index)} · {draft.label}{activeVoice === draft.id ? "（使用中）" : ""}</p>
        <audio controls preload="none" className="w-full" src={draft.preview}
          ref={(el) => { if (el) audioRefs.current.set(draft.id, el); else audioRefs.current.delete(draft.id); }}
          onPlay={() => { for (const [id, el] of audioRefs.current) if (id !== draft.id) el.pause(); }} />
        <p className="text-[11px] text-muted">{draft.text}{draft.temporary && !alreadyUsed.includes(draft.id) ? " · 未正式使用的复刻音色 7 天后可能失效" : ""}</p>
        {activeVoice !== draft.id && <KButton variant="primary" className="w-full" type="button" disabled={busy}
          onClick={() => {
            if (alreadyUsed.includes(draft.id)) { onUse(draft.id); setStatus("已设为当前音色。"); }
            else { setStatus(""); setPending(draft); }
          }}>{alreadyUsed.includes(draft.id) ? "设为当前音色" : "正式启用 · ¥9.90 加字数费"}</KButton>}
      </div>)}
    </div>}
    {pending && <div className="space-y-2" role="group" aria-label="确认启用音色">
      <p className="text-[12px]">启用「{pending.label}」会合成一句短语，MiniMax 按首次使用 ¥9.90 + 字数费计费。</p>
      <div className="k-tabs">
        <KButton type="button" onClick={() => setPending(null)} disabled={busy}>先不启用</KButton>
        <KButton variant="primary" type="button" onClick={() => void activate(pending)} disabled={busy}>确认启用</KButton>
      </div>
    </div>}
    {status && <p role="status" className="break-all text-[11px] text-muted">{status}</p>}
  </section>;
}
