import test from "node:test";
import assert from "node:assert/strict";
// @ts-ignore Node runs the TS sources directly.
import { voiceHoldCancels, voiceHoldSends } from "./voice-hold.ts";

test("voice gesture can slide to cancel and slide back before releasing", () => {
  assert.equal(voiceHoldCancels(500, 454), true);
  assert.equal(voiceHoldCancels(500, 476), false);
  assert.equal(voiceHoldCancels(500, 470, 472), true);
  assert.equal(voiceHoldCancels(500, 492, 495), false);
});
test("release before microphone setup or a quick tap never sends audio", () => {
  assert.equal(voiceHoldSends(1000, 1300, false, false), false);
  assert.equal(voiceHoldSends(1000, 1180, false, true), false);
  assert.equal(voiceHoldSends(1000, 1300, true, true), false);
  assert.equal(voiceHoldSends(1000, 1300, false, true), true);
});
