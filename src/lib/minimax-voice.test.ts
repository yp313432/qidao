import test from "node:test";
import assert from "node:assert/strict";
// @ts-ignore Node runs the TypeScript source directly for the test suite.
import { miniMaxRequest, miniMaxAudio, pcmWav, miniMaxRecording, miniMaxModels, miniMaxControls, designMiniMaxVoice, uploadMiniMaxVoice, cloneMiniMaxVoice, activateMiniMaxVoice } from "./minimax-voice.ts";

test("MiniMax uses its native routes without repeating /v1", async (t) => {
  const seen: [string, RequestInit][] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    seen.push([url, options]);
    return Response.json({ base_resp: { status_code: 0 }, text: "测试", data: { audio: "fffb00" } });
  });
  const base = "https://api.minimax.cn/v1/";
  const tts = await miniMaxRequest(base, "t2a_v2", "dummy", { text: "测试" });
  assert.equal(seen[0]![0], "https://api.minimax.cn/v1/t2a_v2");
  assert.deepEqual(seen[0]![1].headers, { Authorization: "Bearer dummy", "Content-Type": "application/json" });
  assert.deepEqual(new Uint8Array(await miniMaxAudio(tts.data!.audio!).arrayBuffer()), Uint8Array.of(255, 251, 0));
  const form = new FormData();
  form.append("file", pcmWav(new Float32Array([0]), 16000), "speech.wav");
  form.append("model", "asr-1.0");
  assert.equal((await miniMaxRequest(base, "speech_to_text", "dummy", form)).text, "测试");
  assert.equal(seen[1]![0], "https://api.minimax.cn/v1/speech_to_text");
  assert.deepEqual(seen[1]![1].headers, { Authorization: "Bearer dummy" });
  await miniMaxRequest(base, "get_voice", "dummy", { voice_type: "all" });
  assert.equal(seen[2]![0], "https://api.minimax.cn/v1/get_voice");
});

test("MiniMax rejects provider errors even if HTTP succeeds", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ base_resp: { status_code: 1008, status_msg: "Rejected" } }),
  );
  await assert.rejects(miniMaxRequest("https://api.minimax.cn", "t2a_v2", "dummy", {}), /1008/);
  assert.throws(() => miniMaxAudio("abc"), /音频/);
});

test("MiniMax WAV has a mono PCM header, sample rate and correctly clipped samples", async () => {
  const wav = pcmWav(new Float32Array([-2, 0, 2]), 16000);
  const buf = await wav.arrayBuffer();
  const v = new DataView(buf);
  assert.equal(wav.type, "audio/wav");
  assert.equal(await miniMaxRecording(wav), wav);
  assert.equal(new TextDecoder().decode(buf.slice(0, 4)), "RIFF");
  assert.equal(v.getUint16(22, true), 1);
  assert.equal(v.getUint32(24, true), 16000);
  assert.equal(v.getInt16(44, true), -32768);
  assert.equal(v.getInt16(48, true), 32767);
});

test("a pasted MiniMax URL cannot carry over the obsolete Bailian models", () => {
  assert.deepEqual(miniMaxModels("", "qwen-audio-3.1-tts-flash", "longanhuan_v3.1"), {
    asrModel: "asr-1.0", ttsModel: "speech-2.8-turbo", voice: "male-qn-qingse",
  });
  assert.equal(miniMaxModels("asr-1.0", "speech-2.8-hd", "MyVoice").voice, "MyVoice");
  assert.deepEqual(miniMaxControls(1.25, 0.5), { speed: 1.25, pitch: -12 });
});

test("clone uses the upload's exact int64 ID and previews without a paid activation call", async (t) => {
  const cfg = { baseUrl: "https://api.minimax.cn/v1", apiKey: "mock-key" };
  const calls: string[] = [];
  const exactId = "9007199254740993123";
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path.endsWith("files/upload")) {
      assert.equal((options.body as FormData).get("purpose"), "voice_clone");
      return new Response(`{"file":{"file_id":${exactId}}}`);
    }
    if (path.endsWith("voice_clone")) {
      assert.match(options.body as string, new RegExp('"file_id":' + exactId + ','));
      return Response.json({ demo_audio: "https://example.com/mock-preview.mp3" });
    }
    if (path.endsWith("voice_design")) {
      assert.equal(JSON.parse(options.body as string).preview_text, "测试");
      return Response.json({ voice_id: "Designed", trial_audio: "fffb00" });
    }
    assert.equal(JSON.parse(options.body as string).voice_setting.voice_id, "Designed");
    return Response.json({ data: { audio: "fffb00" } });
  });
  const fileId = await uploadMiniMaxVoice(cfg, new File(["mock"], "mock.wav", { type: "audio/wav" }));
  assert.equal(fileId, exactId);
  assert.ok((await cloneMiniMaxVoice(cfg, fileId, "测试", "speech-2.8-turbo", true, false)).id.startsWith("Yisle-"));
  const design = await designMiniMaxVoice(cfg, "温润的青年音", "测试");
  URL.revokeObjectURL(design.preview);
  assert.deepEqual(calls, ["/v1/files/upload", "/v1/voice_clone", "/v1/voice_design"]);
  await activateMiniMaxVoice(cfg, design.id, "speech-2.8-turbo");
  assert.equal(calls.at(-1), "/v1/t2a_v2");
});

test("pasting the official MiniMax synthesis endpoint does not break listing or upload", async (t) => {
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    paths.push(new URL(url).pathname);
    return Response.json({ file: { file_id: "123" } });
  });
  const baseUrl = "https://api.minimax.cn/v1/t2a_v2";
  await miniMaxRequest(baseUrl, "get_voice", "demo", {});
  await uploadMiniMaxVoice({ baseUrl, apiKey: "demo" }, new File(["test"], "test.wav"));
  assert.deepEqual(paths, ["/v1/get_voice", "/v1/files/upload"]);
});
