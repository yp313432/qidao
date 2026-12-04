import assert from "node:assert/strict";
import { test } from "node:test";
import {
  measureRelaySample,
  probeRelayFingerprint,
  probeRelayTools,
  relayFingerprintText,
  relayTimingText,
} from "./upstream-probe.ts";

const target = {
  base: "https://example.com/compatible/openai",
  model: "test-model",
  key: "test-key",
  maxTokens: 4096,
};
const event = (choice: object) =>
  `data: ${JSON.stringify({ model: "returned-model", choices: [choice] })}\r\n\r\n`;

test("measure only visible text and keep the station model and chat token budget", async () => {
  const mock: typeof fetch = async (url, init) => {
    assert.equal(url, "https://example.com/compatible/openai/chat/completions");
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.stream, true);
    assert.equal(payload.max_tokens, 4096);
    assert.ok(payload.messages[0].content.endsWith(relayTimingText));
    const events = [
      event({ delta: { reasoning_content: "thinking" } }),
      event({ delta: { content: relayTimingText.slice(0, 14) } }),
      event({ delta: { content: relayTimingText.slice(14) }, finish_reason: "stop" }),
      "data: [DONE]",
    ];
    const encoder = new TextEncoder();
    const stream = new ReadableStream(
      {
        async pull(controller) {
          const next = events.shift();
          if (next) {
            await new Promise((resolve) => setTimeout(resolve, 5));
            controller.enqueue(encoder.encode(next));
          } else {
            controller.close();
          }
        },
      },
      { highWaterMark: 0 },
    );
    return new Response(stream, { headers: { "content-type": "text/event-stream" } });
  };
  const sample = await measureRelaySample(target, true, mock);
  assert.equal(sample.mode, "stream");
  assert.equal(sample.streamedText, true);
  assert.equal(sample.complete, true);
  assert.equal(sample.exact, true);
  assert.equal(sample.model, "returned-model");
  assert.ok(sample.firstTextMs !== undefined);
});

test("an empty length-limited reply has no first character or complete duration", async () => {
  const sample = await measureRelaySample(
    target,
    true,
    async () =>
      new Response(event({ delta: { reasoning_content: "thinking" }, finish_reason: "length" })),
  );
  assert.equal(sample.complete, false);
  assert.equal(sample.hasText, false);
  assert.equal(sample.firstTextMs, undefined);
  assert.equal(sample.detail, "达到生成上限，没有收到正文");
});

test("an entire response has no measurable first character, with either request mode", async () => {
  for (const stream of [true, false]) {
    const sample = await measureRelaySample(target, stream, async (_url, init) => {
      assert.equal(JSON.parse(String(init?.body)).stream, stream);
      return Response.json({
        choices: [{ message: { content: relayTimingText }, finish_reason: "stop" }],
      });
    });
    assert.equal(sample.mode, "whole");
    assert.equal(sample.streamedText, false);
    assert.equal(sample.complete, true);
    assert.equal(sample.firstTextMs, undefined);
  }
});

test("a whole-response request distinguishes an unexpected event stream", async () => {
  const sample = await measureRelaySample(
    target,
    false,
    async () =>
      new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } }),
  );
  assert.equal(sample.complete, false);
  assert.equal(sample.detail, "请求整段时站点仍返回流式数据");
});

test("Android can test whole replies after a network block without counting the fallback as streaming", async (t) => {
  let nativeRequests = 0;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Capacitor");
  Object.defineProperty(globalThis, "Capacitor", {
    configurable: true,
    value: {
      isNativePlatform: () => true,
      Plugins: {
        CapacitorHttp: {
          request: async ({ data }: { data: { stream: boolean } }) => {
            nativeRequests++;
            assert.equal(data.stream, false);
            return {
              status: 200,
              data: { choices: [{ message: { content: relayTimingText }, finish_reason: "stop" }] },
            };
          },
        },
      },
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "Capacitor", previous);
    else Reflect.deleteProperty(globalThis, "Capacitor");
  });
  const fetchMock: typeof fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  assert.equal((await measureRelaySample(target, true, fetchMock)).mode, "unknown");
  assert.equal(nativeRequests, 0);
  const whole = await measureRelaySample(target, false, fetchMock);
  assert.equal(whole.complete, true);
  assert.equal(whole.firstTextMs, undefined);
  assert.equal(nativeRequests, 1);
});

test("the fingerprint uses fixed text and reports only input tokens sent by the station", async () => {
  const mock: typeof fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.messages[0].content, relayFingerprintText);
    assert.equal(payload.stream, false);
    return Response.json({ usage: { prompt_tokens: 57, completion_tokens: 1 } });
  };
  assert.deepEqual(await probeRelayFingerprint(target, mock), { tokens: 57 });
  assert.deepEqual(await probeRelayFingerprint(target, async () => Response.json({})), {
    detail: "站点没有回报输入 Token 数",
  });
});

test("tool probe validates the argument and a different result on the second turn", async () => {
  let requests = 0;
  const mock: typeof fetch = async (_url, init) => {
    requests++;
    const payload = JSON.parse(String(init?.body));
    const name = payload.tools[0].function.name;
    if (requests === 1) {
      const marker = /marker 设为 (\w+)/.exec(payload.messages[0].content)?.[1];
      assert.ok(marker);
      return Response.json({
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              tool_calls: [
                {
                  id: "test-call",
                  type: "function",
                  function: { name, arguments: JSON.stringify({ marker }) },
                },
              ],
            },
          },
        ],
      });
    }
    assert.equal(payload.messages[2].tool_call_id, "test-call");
    assert.equal(payload.messages[2].role, "tool");
    const code = payload.messages[2].content;
    assert.match(code, /^yisle-/);
    assert.ok(!payload.messages[0].content.includes(code));
    return Response.json({
      choices: [{ message: { content: code }, finish_reason: "stop" }],
    });
  };
  assert.equal((await probeRelayTools(target, mock)).pass, true);
  assert.equal(requests, 2);
});

test("the stop action aborts stream reads and rejects the unfinished sample", async () => {
  const stopper = new AbortController();
  const pending = measureRelaySample(
    { ...target, signal: stopper.signal },
    true,
    async () => new Response(new ReadableStream({ start() {} })),
  );
  stopper.abort();
  await assert.rejects(pending, { name: "AbortError" });
});
