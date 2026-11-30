import assert from "node:assert/strict";
import { test } from "node:test";
import {
  auditIdentity,
  binomialTail,
  compareFingerprint,
  identityBudget,
  identityVersions,
  parseFingerprintAnswer,
} from "./model-identity.ts";

test("fingerprint requires coverage and accounts for the reference's own errors", () => {
  assert.ok(Math.abs(binomialTail(2, 3, 0.5) - 0.5) < 1e-12);
  const reference = { valid: 194, mismatches: 26 };
  assert.equal(
    compareFingerprint(reference, { valid: 23, mismatches: 23 }, 194).verdict,
    "insufficient",
  );
  assert.equal(
    compareFingerprint(reference, { valid: 194, mismatches: 27 }, 194).verdict,
    "compatible",
  );
  assert.equal(
    compareFingerprint(reference, { valid: 194, mismatches: 100 }, 194).verdict,
    "different",
  );
});

test("numbered answers retain their original position and invalid entries are omitted", () => {
  assert.deepEqual(
    parseFingerprintAnswer("(3) −1.0e1\n(1) 12\n(2) unknown\n(4) 1000\n(1) 9", 4, [-10, 100]),
    [9, undefined, -10, undefined],
  );
});

test("bundled fingerprint uses only the relay API without leaking the reference answers", async (t) => {
  const { default: profiles } = await import("./model-fingerprints/kbf.json", {
    with: { type: "json" },
  });
  const expected = profiles["gpt-4.1-mini"].groups.flatMap((group) =>
    Array.from({ length: Math.ceil(group.items.length / 10) }, (_, index) =>
      group.items.slice(index * 10, index * 10 + 10),
    ),
  );
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://relay.example/v1/chat/completions");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer relay-fixture");
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, "station-alias");
    assert.equal(body.stream, false);
    const batch = expected[requests++];
    assert.ok(batch);
    const content = batch.map(([, value], index) => `(${index + 1}) ${value}`).join("\n");
    assert.ok(!body.messages[1].content.includes(content));
    return Response.json({ choices: [{ message: { content }, finish_reason: "stop" }] });
  });
  const result = await auditIdentity(
    {
      base: "https://relay.example/v1",
      key: "relay-fixture",
      model: "station-alias",
    },
    "gpt-4.1-mini",
    () => {},
  );
  assert.equal(requests, await identityBudget("gpt-4.1-mini"));
  assert.equal(result.sample.valid, result.total);
  assert.equal(result.sample.mismatches, 0);
  assert.equal(result.verdict, "compatible");
});

test("each listed baseline has provenance and enough valid reference samples", async () => {
  const { default: profiles } = await import("./model-fingerprints/kbf.json", {
    with: { type: "json" },
  });
  assert.deepEqual([...identityVersions].sort(), Object.keys(profiles).sort());
  for (const id of identityVersions) {
    const profile = profiles[id];
    const total = profile.groups.reduce((sum, group) => sum + group.items.length, 0);
    assert.ok(profile.provider && profile.model.endsWith("/" + id) && profile.date);
    assert.ok(profile.valid >= Math.ceil(total * 0.5) && profile.valid <= total);
    assert.ok((await identityBudget(id)) > 0);
  }
});
