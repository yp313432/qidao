import test from "node:test";
import assert from "node:assert/strict";
// @ts-ignore Node runs the TS sources directly.
import { loadElevenLabsCatalog, shouldUseLegacyVoiceAsr } from "./voice-catalog.ts";

test("ElevenLabs discovers actual synthesis models and paginates named personal and official voices", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    assert.deepEqual(init.headers, { "xi-api-key": "demo" });
    if (url.pathname === "/v1/models") return Response.json([
      { model_id: "eleven_v4_future", can_do_text_to_speech: true },
      { model_id: "scribe_v3" }, { model_id: "scribe_v2_realtime" },
      { model_id: "music", can_do_text_to_speech: false },
    ]);
    assert.equal(url.pathname, "/v2/voices");
    return Response.json(url.searchParams.has("next_page_token")
      ? { voices: [
          { voice_id: "mine", name: "沈砚", category: "generated" },
          { voice_id: "shared", category: "professional", sharing: { is_owner: false } },
        ], has_more: false }
      : { voices: [{ voice_id: "official", name: "Default", category: "premade" }], has_more: true, next_page_token: "two" });
  });
  const result = await loadElevenLabsCatalog("https://api.elevenlabs.io/v1", "demo");
  assert.deepEqual(result.models, ["eleven_v4_future"]);
  assert.deepEqual(result.asrModels, ["scribe_v3"]);
  assert.deepEqual(result.voiceOptions.map(v => [v.id, v.group]), [
    ["official", "官方音色"], ["mine", "我的音色"], ["shared", "社区与共享"],
  ]);
  assert.equal(result.voiceOptions[1]?.name, "沈砚");
});

test("ElevenLabs catalog reports missing model access without inventing old model options", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) => url.endsWith("/models")
    ? new Response("", { status: 403 })
    : Response.json({ voices: [{ voice_id: "mine", name: "沈砚", category: "generated" }] }));
  const result = await loadElevenLabsCatalog("https://api.elevenlabs.io/v1", "demo");
  assert.deepEqual(result.models, []);
  assert.equal(result.voiceOptions.length, 1);
  assert.match(result.warnings[0]!, /403/);
});

test("old independent ASR preference never takes over the selected ElevenLabs, MiniMax or OpenAI provider", () => {
  assert.equal(shouldUseLegacyVoiceAsr("dashscope"), true);
  for (const active of ["elevenlabs", "minimax", "openai"]) assert.equal(shouldUseLegacyVoiceAsr(active), false);
});
