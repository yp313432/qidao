import assert from "node:assert/strict";
import { test } from "node:test";
import { measureRelaySample } from "./upstream-probe.ts";

const target = {
  base: "https://example.com/compatible/openai",
  model: "test-model",
  key: "test-key",
};
const answer = JSON.stringify(Array.from({ length: 48 }, (_, index) => index + 1));
const event = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\r\n\r\n`;

test("relay probe preserves API paths and measures visible text separately from reasoning", async () => {
  const mock: typeof fetch = async (url, init) => {
    assert.equal(url, "https://example.com/compatible/openai/chat/completions");
    assert.equal(JSON.parse(String(init?.body)).stream, true);
    let first = true;
    const body = new ReadableStream(
      {
        async pull(controller) {
          const data = new TextEncoder();
          if (first) {
            first = false;
            controller.enqueue(
              data.encode(event({ delta: { reasoning_content: "thinking" } }) + "data: "),
            );
            controller.enqueue(
              data.encode(event({ delta: { content: answer.slice(0, 40) } }).slice(6)),
            );
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 35));
          controller.enqueue(
            data.encode(event({ delta: { content: answer.slice(40) }, finish_reason: "stop" })),
          );
          controller.enqueue(data.encode("data: [DONE]"));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  };
  const sample = await measureRelaySample(target, mock);
  assert.equal(sample.mode, "stream");
  assert.equal(sample.chunks, 2);
  assert.equal(sample.complete, true);
  assert.equal(sample.correct, true);
  assert.ok(sample.firstTextMs !== undefined);
  assert.ok(sample.charsPerSecond && sample.charsPerSecond > 0);
});

test("truncated streams and buffered responses cannot supply streaming speed", async () => {
  const truncated = await measureRelaySample(
    target,
    async () => new Response(event({ delta: { content: answer }, finish_reason: "length" })),
  );
  assert.equal(truncated.complete, false);
  assert.equal(truncated.charsPerSecond, undefined);

  const buffered = await measureRelaySample(target, async () =>
    Response.json({
      choices: [{ message: { content: "[]" }, finish_reason: "stop" }],
    }),
  );
  assert.equal(buffered.complete, true);
  assert.equal(buffered.correct, false);
  assert.equal(buffered.mode, "buffered");
  assert.equal(buffered.firstTextMs, undefined);
  assert.equal(buffered.charsPerSecond, undefined);
});

test("the stop action aborts stream reads and rejects the unfinished sample", async () => {
  const stopper = new AbortController();
  const pending = measureRelaySample(
    { ...target, signal: stopper.signal },
    async () => new Response(new ReadableStream({ start() {} })),
  );
  setTimeout(() => stopper.abort(), 10);
  await assert.rejects(pending, { name: "AbortError" });
});
