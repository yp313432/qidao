import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizeUpstreamAddress,
  readLocalUpstreamSites,
  upstreamDirectory,
  writeLocalUpstreamSite,
} from "./upstream-directory.ts";

test("directory addresses are distinct normalized HTTPS API bases", () => {
  const sites = [...upstreamDirectory.official, ...upstreamDirectory.relay];
  assert.equal(new Set(sites.map((site) => site.address)).size, sites.length);
  for (const site of sites) {
    assert.equal(normalizeUpstreamAddress(site.address), site.address);
    assert.match(site.address, /^https:\/\//);
  }
  assert.equal(
    normalizeUpstreamAddress(" HTTPS://Example.com/tenant/v1/ "),
    "https://example.com/tenant/v1",
  );
  assert.equal(normalizeUpstreamAddress("https://my-key@example.com/v1"), "");
  assert.equal(normalizeUpstreamAddress("https://example.com/v1?key=123"), "");
  assert.equal(normalizeUpstreamAddress("javascript:alert(1)"), "");
});

test("remembered credentials are scoped to complete API bases and can be cleared", () => {
  const rows = new Map<string, string>();
  const storage = {
    getItem: (name: string) => rows.get(name) ?? null,
    setItem: (name: string, value: string) => rows.set(name, value),
  };
  const first = { name: "First", address: "https://example.com/team-a/v1", key: "secret-a" };
  const second = { name: "Second", address: "https://example.com/team-b/v1", key: "secret-b" };
  writeLocalUpstreamSite(first, storage);
  writeLocalUpstreamSite(second, storage);
  assert.deepEqual(readLocalUpstreamSites(storage), [second, first]);
  writeLocalUpstreamSite({ ...first, key: undefined }, storage);
  const saved = readLocalUpstreamSites(storage);
  assert.equal(saved.length, 2);
  assert.equal(saved[0].key, undefined);
  assert.equal(saved[1].key, "secret-b");
});

test("OpenAI's official API uses its current token-limit field without changing gateways", async () => {
  const { completionTokenLimit } = await import("./upstream-compat.ts");
  assert.deepEqual(completionTokenLimit("https://api.openai.com/v1", 4096), {
    max_completion_tokens: 4096,
  });
  assert.deepEqual(completionTokenLimit("https://openrouter.ai/api/v1", 4096), {
    max_tokens: 4096,
  });
});
