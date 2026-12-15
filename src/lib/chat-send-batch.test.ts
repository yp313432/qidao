import { test } from "node:test";
import assert from "node:assert/strict";
import { continuesSendBatch } from "./manual-send-drafts.ts";

test("only adjacent user messages with the same explicit send batch share a header", () => {
  const one = { role: "user", sendBatchId: "batch-one" };
  const two = { role: "user", sendBatchId: "batch-two" };
  assert.equal(continuesSendBatch(one, { ...one }), true);
  assert.equal(continuesSendBatch(two, one), false);
  assert.equal(continuesSendBatch(one, undefined), false);
  assert.equal(continuesSendBatch(one, { ...one, role: "assistant" }), false);
  assert.equal(continuesSendBatch({ role: "user" }, { role: "user" }), false);
});
