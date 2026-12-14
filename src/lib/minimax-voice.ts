export const MINIMAX_VOICE_BASE = "https://api.minimax.cn/v1";
export const MINIMAX_ASR_MODEL = "asr-1.0";
export const MINIMAX_TTS_MODELS = ["speech-2.8-turbo", "speech-2.8-hd", "speech-2.6-turbo", "speech-2.6-hd"];
export const MINIMAX_DEFAULT_VOICE = "male-qn-qingse";

export function miniMaxModels(asr?: string, tts?: string, voice?: string) {
  const previousModel = tts?.trim() ?? "";
  const validTts = /^speech-[\w.-]+$/i.test(previousModel);
  return {
    asrModel: /^asr-[\w.-]+$/i.test(asr?.trim() ?? "") ? asr!.trim() : MINIMAX_ASR_MODEL,
    ttsModel: validTts ? previousModel : MINIMAX_TTS_MODELS[0]!,
    voice: ((validTts || !previousModel) ? voice?.trim() : "") || MINIMAX_DEFAULT_VOICE,
  };
}

export function miniMaxControls(rate = 1, pitchRatio = 1) {
  return {
    speed: Number.isFinite(rate) ? Math.max(0.5, Math.min(2, rate)) : 1,
    pitch: Number.isFinite(pitchRatio) && pitchRatio > 0
      ? Math.max(-12, Math.min(12, Math.round(12 * Math.log2(pitchRatio)))) : 0,
  };
}

type MiniMaxReply = {
  base_resp?: { status_code?: number; status_msg?: string };
  data?: { audio?: string };
  text?: string;
  file?: { file_id?: string };
  voice_id?: string;
  trial_audio?: string;
  demo_audio?: string;
  input_sensitive?: boolean;
  system_voice?: { voice_id?: string; voice_name?: string }[];
  voice_cloning?: { voice_id?: string; voice_name?: string }[];
  voice_generation?: { voice_id?: string; voice_name?: string }[];
};

export async function miniMaxRequest(base: string, path: string, key: string, body: FormData | object | string, signal?: AbortSignal) {
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  if (!(body instanceof FormData)) headers["Content-Type"] = "application/json";
  const url = base.trim().replace(/\/+$/, "").replace(/\/v1(?:\/(?:t2a_v2|speech_to_text|get_voice|voice_design|voice_clone|files\/upload))?$/, "");
  const res = await fetch(`${url}/v1/${path}`, {
    method: "POST",
    ...(signal ? { signal } : {}),
    headers,
    body: body instanceof FormData || typeof body === "string" ? body : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`MiniMax 请求失败（HTTP ${res.status}）`);
  const raw = await res.text();
  // The upload endpoint returns int64 IDs. Keep all digits before JSON.parse can round them.
  const json = JSON.parse(path === "files/upload"
    ? raw.replace(/("file_id"\s*:\s*)([0-9]+)(?=\s*[,}])/g, '$1"$2"')
    : raw) as MiniMaxReply;
  const status = json.base_resp;
  if (status?.status_code) throw new Error(`MiniMax 服务错误（${status.status_code}）：${status.status_msg ?? ""}`);
  return json;
}

export function miniMaxAudio(hex: string) {
  if (!/^(?:[a-f0-9]{2})+$/i.test(hex)) throw new Error("MiniMax 没有返回有效的音频");
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return new Blob([bytes], { type: "audio/mpeg" });
}

export function pcmWav(samples: Float32Array, sampleRate: number) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const tag = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  tag(0, "RIFF");
  view.setUint32(4, buffer.byteLength - 8, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const n = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, Math.round(n * (n < 0 ? 32768 : 32767)), true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export async function miniMaxRecording(audio: Blob) {
  if (/wav/i.test(audio.type)) return audio;
  // Android WebView normally records WebM, which the MiniMax ASR endpoint does not list.
  // Decode only for MiniMax, leaving other providers and the original recording untouched.
  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    const decoded = await ctx.decodeAudioData(await audio.arrayBuffer());
    const samples = new Float32Array(decoded.length);
    for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
      const channel = decoded.getChannelData(ch);
      for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! + channel[i]! / decoded.numberOfChannels;
    }
    return pcmWav(samples, decoded.sampleRate);
  } finally {
    await ctx.close().catch(() => {});
  }
}

export type MiniMaxVoiceDraft = { id: string; preview: string; label: string; text: string; temporary?: boolean };
type MiniMaxCredentials = { baseUrl: string; apiKey: string };

export async function designMiniMaxVoice(cfg: MiniMaxCredentials, prompt: string, text: string) {
  const r = await miniMaxRequest(cfg.baseUrl, "voice_design", cfg.apiKey, { prompt, preview_text: text });
  if (!r.voice_id) throw new Error("设计成功回包没有音色 ID");
  if (!r.trial_audio) throw new Error("设计成功回包没有试听音频");
  return { id: r.voice_id, preview: URL.createObjectURL(miniMaxAudio(r.trial_audio)) };
}

export async function uploadMiniMaxVoice(cfg: MiniMaxCredentials, file: File) {
  const form = new FormData();
  form.append("purpose", "voice_clone");
  form.append("file", file, file.name);
  const r = await miniMaxRequest(cfg.baseUrl, "files/upload", cfg.apiKey, form);
  if (!r.file?.file_id || !/^[1-9][0-9]*$/.test(r.file.file_id)) {
    throw new Error("上传回包缺少有效的 file_id");
  }
  return r.file.file_id;
}

export async function cloneMiniMaxVoice(
  cfg: MiniMaxCredentials, fileId: string, text: string, model: string, denoise: boolean, volume: boolean,
) {
  if (!/^[1-9][0-9]*$/.test(fileId)) throw new Error("缺少上传成功的 file_id");
  const id = "Yisle-" + crypto.randomUUID();
  // Encode the validated digits as an int64 JSON number, not a JS Number or a string.
  const params = JSON.stringify({
    voice_id: id, text, model, need_noise_reduction: denoise, need_volume_normalization: volume,
  });
  const r = await miniMaxRequest(cfg.baseUrl, "voice_clone", cfg.apiKey, `{"file_id":${fileId},${params.slice(1)}`);
  if (r.input_sensitive) throw new Error("复刻素材未通过平台审核");
  if (!r.demo_audio || new URL(r.demo_audio).protocol !== "https:") {
    throw new Error("复刻回包没有可播放的试听链接");
  }
  return { id, preview: r.demo_audio };
}

export async function activateMiniMaxVoice(cfg: MiniMaxCredentials, id: string, model: string) {
  const r = await miniMaxRequest(cfg.baseUrl, "t2a_v2", cfg.apiKey, {
    model, text: "你好。", stream: false, voice_setting: { voice_id: id }, audio_setting: { format: "mp3" },
  });
  miniMaxAudio(r.data?.audio ?? "");
}
