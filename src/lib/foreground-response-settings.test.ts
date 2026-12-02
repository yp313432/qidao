import assert from "node:assert/strict";
import { test } from "node:test";
import { foregroundResponseOn } from "./foreground-response-settings.ts";

test("the merged switch respects an explicit setting and the saved legacy choices", () => {
  assert.equal(foregroundResponseOn({ wakeEnabled: false, echoEnabled: false }), false);
  assert.equal(foregroundResponseOn({ wakeEnabled: false, echoEnabled: true }), true);
  assert.equal(foregroundResponseOn({ wakeEnabled: true, echoEnabled: false }), true);
  assert.equal(foregroundResponseOn({ foregroundResponseEnabled: false, wakeEnabled: true, echoEnabled: true }), false);
  assert.equal(foregroundResponseOn({ foregroundResponseEnabled: true, wakeEnabled: false, echoEnabled: false }), true);
});
