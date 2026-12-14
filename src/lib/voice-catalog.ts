export type VoiceGroup = "我的音色" | "官方音色" | "社区与共享" | "其他音色";
export type VoiceOption = { id: string; name?: string; group: VoiceGroup };
export type ElevenLabsCatalog = {
  models: string[];
  asrModels: string[];
  voiceOptions: VoiceOption[];
  warnings: string[];
};

const providerError = (label: string, r: Response) => new Error(`ElevenLabs ${label}失败（HTTP ${r.status}）`);

export async function loadElevenLabsCatalog(base: string, key: string): Promise<ElevenLabsCatalog> {
  const root = base.replace(/\/+$/, "").replace(/\/v1$/, "");
  const headers = { "xi-api-key": key };
  const loadModels = async () => {
    const res = await fetch(`${root}/v1/models`, { headers });
    if (!res.ok) throw providerError("模型拉取", res);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error("ElevenLabs 模型回包格式不对");
    const models = new Set<string>();
    const asrModels = new Set<string>();
    for (const m of data) {
      if (typeof m?.model_id !== "string" || m.is_deprecated === true) continue;
      if (m.can_do_text_to_speech === true) models.add(m.model_id);
      // Scribe IDs returned by the provider; live/realtime endpoints aren't file transcription.
      if (/^scribe_(?:v\d+)(?:_medical)?$/i.test(m.model_id)) asrModels.add(m.model_id);
    }
    return { models: [...models], asrModels: [...asrModels] };
  };
  const loadVoices = async () => {
    const options = new Map<string, VoiceOption>();
    const pageTokens = new Set<string>();
    let token = "";
    while (true) {
      const u = new URL(`${root}/v2/voices`);
      u.searchParams.set("page_size", "100");
      if (token) u.searchParams.set("next_page_token", token);
      const res = await fetch(u.toString(), { headers });
      if (!res.ok) throw providerError("音色拉取", res);
      const data = await res.json();
      if (!Array.isArray(data?.voices)) throw new Error("ElevenLabs 音色回包格式不对");
      for (const v of data.voices) {
        if (typeof v?.voice_id !== "string" || !v.voice_id) continue;
        const group: VoiceGroup = v.category === "premade" ? "官方音色"
          : (v.sharing?.is_owner === false || (v.sharing?.original_voice_id && v.sharing.original_voice_id !== v.voice_id)) ? "社区与共享"
          : ["generated", "cloned", "professional"].includes(v.category) ? "我的音色"
          : v.category === "shared" ? "社区与共享" : "其他音色";
        options.set(v.voice_id, { id: v.voice_id, name: typeof v.name === "string" ? v.name : undefined, group });
      }
      if (!data.has_more) break;
      token = data.next_page_token;
      if (typeof token !== "string" || !token || pageTokens.has(token) || pageTokens.size >= 50) {
        throw new Error("ElevenLabs 音色分页异常，清单未拉全");
      }
      pageTokens.add(token);
    }
    return [...options.values()];
  };
  const [modelResult, voiceResult] = await Promise.allSettled([loadModels(), loadVoices()]);
  const warnings = [modelResult, voiceResult].flatMap(r => r.status === "rejected" ? [String(r.reason?.message ?? r.reason)] : []);
  if (modelResult.status === "rejected" && voiceResult.status === "rejected") throw new Error(warnings.join("；"));
  return {
    ...(modelResult.status === "fulfilled" ? modelResult.value : { models: [], asrModels: [] }),
    voiceOptions: voiceResult.status === "fulfilled" ? voiceResult.value : [],
    warnings,
  };
}

export function shouldUseLegacyVoiceAsr(provider: string) {
  // This legacy override was only exposed by Bailian. Don't leak its credentials to other profiles.
  return provider === "dashscope";
}
