import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

const delay = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

async function load(file, mocks) {
  const prefix = "voiceCase" + Math.random().toString(36).slice(2);
  globalThis[prefix] = mocks;
  const src = readFileSync(new URL(`../src/lib/${file}.ts`, import.meta.url), "utf8");
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const data = code => "data:text/javascript;base64," + Buffer.from(code).toString("base64");
  return import(data(js.replace(/from "@\/lib\/([\w-]+)"/g, (_, name) => {
    const code = Object.keys(mocks[name]).map(key => `export const ${key} = globalThis[${JSON.stringify(prefix)}][${JSON.stringify(name)}][${JSON.stringify(key)}];`).join("\n");
    return `from "${data(code)}"`;
  })));
}

test("call hangup cancels even a microphone that finishes opening late", async () => {
  const ready = deferred();
  const done = deferred();
  let cancelled = 0;
  let transcribed = 0;
  const m = await load("voice", {
    asr: { startNativeListening: () => null },
    platform: { IS_APP: true },
    record: { startRecording: () => ready.promise, recordSupported: () => true },
    tts: { speakTextAsync: async () => ({ ok: true }) },
    "voice-service": { voiceConfigured: () => true, transcribe: async () => { ++transcribed; return { ok: true, text: "stray" }; } },
  });
  const listener = m.startListening({ onFinal: () => assert.fail("hung-up call sent text") });
  listener.cancel();
  ready.resolve({ done: done.promise, cancel: () => { cancelled++; }, stop: () => done.promise });
  done.resolve({ dataUrl: "data:audio/wav;base64,YQ==" });
  await delay();
  assert.equal(cancelled, 1);
  assert.equal(transcribed, 0);
});

test("hangup aborts already-started transcription and discards a late response", async () => {
  const reply = deferred();
  const seen = deferred();
  const m = await load("voice", {
    asr: { startNativeListening: () => null },
    platform: { IS_APP: true },
    record: { startRecording: async () => ({ done: Promise.resolve({ dataUrl: "data:audio/wav;base64,YQ==" }), cancel() {} }), recordSupported: () => true },
    tts: { speakTextAsync: async () => ({ ok: true }) },
    "voice-service": { voiceConfigured: () => true, transcribe: (_blob, _cfg, signal) => { seen.resolve(signal); return reply.promise; } },
  });
  let delivered = 0;
  const listener = m.startListening({ onFinal: () => { delivered++; } });
  const signal = await seen.promise;
  listener.cancel();
  assert.equal(signal.aborted, true);
  reply.resolve({ ok: true, text: "stray" });
  await delay();
  assert.equal(delivered, 0);
});

test("late synthesis never starts playback after hanging up", async () => {
  const pending = deferred();
  const m = await load("tts", {
    platform: { IS_APP: true }, store: { useApp: { getState: () => ({ settings: {} }) } },
    "voice-service": { voiceConfigured: () => true, synthesize: () => pending.promise },
    dashscope: { instructionOfEmotion: () => "" },
  });
  const playing = m.speakTextAsync("测试");
  m.stopSpeaking();
  pending.resolve({ ok: true, url: URL.createObjectURL(new Blob(["test"])) });
  assert.deepEqual(await playing, { ok: false, reason: "朗读已取消" });
});

test("call speech queue continues through all streamed sentences and surfaces playback rejection", async () => {
  const spoken = [];
  const m = await load("speech-queue", {
    tts: { stopSpeaking() {}, speakTextAsync: async (text) => {
      spoken.push(text);
      return text === "出错。" ? { ok: false, reason: "测试错误" } : { ok: true };
    } },
  });
  const stream = m.createSentenceStreamer();
  const fail = deferred();
  const queue = m.createSpeechQueue({ onError: fail.resolve });
  for (const part of ["好呀，", "我在听。今天想聊点什么？", "我随时都在。出错。"]) {
    for (const line of stream.push(part)) queue.push(line);
    await delay();
  }
  assert.equal(await fail.promise, "测试错误");
  assert.deepEqual(spoken, ["好呀，我在听。", "今天想聊点什么？", "我随时都在。", "出错。"]);
});

test("a streamed call never passes the quote or label to synthesis across frame boundaries", async () => {
  const { replySpeechText } = await import("../src/lib/reply-speech.ts");
  for (const frames of [
    ["> 引", "用：好吧！", "\n\n我知道。", "然后呢"],
    ["> 好", "吧！", "\n\n我知道。", "然后呢"],
    ["引", "用：好吧！", "\n\n我知道。", "然后呢"],
  ]) {
    const heard = [];
    const m = await load("speech-queue", { tts: { stopSpeaking() {}, speakTextAsync: async (text) => {
      heard.push(text);
      return { ok: true };
    } } });
    const stream = m.createSentenceStreamer();
    const queue = m.createSpeechQueue({ onError: assert.fail });
    let raw = "", offset = 0;
    for (const [i, fragment] of frames.entries()) {
      raw += fragment;
      const spoken = replySpeechText(raw, ["好吧！"], i !== frames.length - 1);
      for (const sentence of stream.push(spoken.slice(offset))) queue.push(sentence);
      offset = spoken.length;
      await delay();
      if (i < 2) assert.deepEqual(heard, [], "header must not reach synthesis before text arrives");
    }
    queue.push(stream.flush());
    await delay();
    assert.deepEqual(heard, ["我知道。", "然后呢"]);
  }
});
