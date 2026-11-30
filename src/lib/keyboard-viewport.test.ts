import assert from "node:assert/strict";
import { test } from "node:test";
import { keyboardViewport } from "./keyboard-viewport.ts";

const base = {
  restingHeight: 844,
  layoutHeight: 844,
  visualHeight: 844,
  visualTop: 0,
  nativeInset: 300,
  nativeHeight: 544,
  typing: true,
};

test("native IME top and WebView resize resolve to one height", () => {
  assert.deepEqual(keyboardViewport(base), { top: 0, height: 544 });
  assert.deepEqual(keyboardViewport({ ...base, visualHeight: 544 }), { top: 0, height: 544 });
  assert.deepEqual(keyboardViewport({ ...base, visualHeight: 544, layoutHeight: 544 }), {
    top: 0,
    height: 544,
  });
});

test("a visual viewport pan does not move the shell bottom past the native keyboard", () => {
  assert.deepEqual(
    keyboardViewport({ ...base, visualHeight: 544, visualTop: 36 }),
    { top: 36, height: 508 },
  );
});

test("visible native IME keeps the layout anchored across accessory focus changes", () => {
  assert.deepEqual(keyboardViewport({ ...base, typing: false }), { top: 0, height: 544 });
  assert.equal(keyboardViewport({ ...base, typing: false, nativeInset: 0 }), null);
});

test("web focus pan does not add an extra keyboard gap", () => {
  assert.deepEqual(
    keyboardViewport({
      ...base,
      visualHeight: 544,
      visualTop: 110,
      nativeInset: 0,
      nativeHeight: undefined,
    }),
    { top: 110, height: 544 },
  );
});

test("older bridges and a browser without a native overlay use the available viewport", () => {
  assert.deepEqual(keyboardViewport({ ...base, nativeHeight: undefined }), { top: 0, height: 544 });
  assert.deepEqual(keyboardViewport({ ...base, nativeHeight: undefined, visualHeight: 544 }), {
    top: 0,
    height: 544,
  });
  assert.deepEqual(
    keyboardViewport({ ...base, nativeInset: 0, layoutHeight: 544, visualHeight: 544 }),
    { top: 0, height: 544 },
  );
});
