import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizeUpstreamAddress,
  readLocalUpstreamSites,
  readUpstreamDirectory,
  removeLocalUpstreamSite,
  upstreamAddressId,
  upstreamKeyLabel,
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

function directoryStorage() {
  const rows = new Map<string, string>();
  return {
    getItem: (name: string) => rows.get(name) ?? null,
    setItem: (name: string, value: string) => rows.set(name, value),
  };
}

test("multiple credentials are deduplicated and scoped to an entire API base", () => {
  const storage = directoryStorage();
  const target = { name: "First", address: "https://example.com/team-a/v1" };
  const other = { name: "Second", address: "https://example.com/team-b/v1" };
  writeLocalUpstreamSite(target, { value: "secret-1111", remember: true }, storage);
  writeLocalUpstreamSite(target, { value: "secret-2222", remember: true }, storage);
  writeLocalUpstreamSite(other, { value: "secret-3333", remember: true }, storage);
  writeLocalUpstreamSite(target, { value: " secret-1111 ", remember: true }, storage);
  let saved = readLocalUpstreamSites(storage);
  assert.deepEqual(saved[0].keys, [
    { id: 1, value: "secret-1111" },
    { id: 2, value: "secret-2222" },
  ]);
  assert.equal(upstreamKeyLabel("secret-1111", saved[0].keys), "密钥 1 · 尾号 1111");
  assert.equal(upstreamKeyLabel("short", []), "未记住的密钥");
  assert.deepEqual(saved[1].keys, [{ id: 1, value: "secret-3333" }]);
  writeLocalUpstreamSite(target, { value: "secret-1111", remember: false }, storage);
  saved = readLocalUpstreamSites(storage);
  assert.deepEqual(saved[0].keys, [{ id: 2, value: "secret-2222" }]);
  assert.deepEqual(saved[1].keys, [{ id: 1, value: "secret-3333" }]);
});

test("the previous single-key format migrates and root and /v1 records merge", () => {
  const storage = directoryStorage();
  storage.setItem(
    "qidao.upstream-directory.v1",
    JSON.stringify([
      {
        name: "Custom",
        address: "https://relay.test/",
        custom: true,
        key: "old-key",
        model: "model-name",
      },
      { name: "Legacy", address: "https://relay.test/v1", custom: true, key: "backup-key" },
    ]),
  );
  assert.equal(upstreamAddressId("https://relay.test/"), "https://relay.test/v1");
  assert.equal(upstreamAddressId("https://relay.test/team-a"), "https://relay.test/team-a");
  const [site, duplicate] = readLocalUpstreamSites(storage);
  assert.equal(duplicate, undefined);
  assert.equal(site.model, "model-name");
  assert.deepEqual(
    site.keys?.map((key) => key.value),
    ["old-key", "backup-key"],
  );
  writeLocalUpstreamSite(site, { value: "tester-key", remember: true, prefer: false }, storage);
  assert.deepEqual(
    readLocalUpstreamSites(storage)[0].keys?.map((key) => key.value),
    ["old-key", "backup-key", "tester-key"],
  );
});

test("deletion removes site credentials, remembers the removal and protects official sites", () => {
  const storage = directoryStorage();
  const custom = { address: "https://relay.test/v1", name: "Test Relay", custom: true };
  const official = upstreamDirectory.official[0];
  const relay = upstreamDirectory.relay[0];
  writeLocalUpstreamSite(custom, { value: "archived-secret", remember: true }, storage);
  writeLocalUpstreamSite(official, { value: "official-key", remember: true }, storage);
  assert.equal(removeLocalUpstreamSite(official.address, storage), false);
  assert.equal(removeLocalUpstreamSite("https://relay.test", storage), true);
  assert.equal(removeLocalUpstreamSite(relay.address, storage), true);
  const directory = readUpstreamDirectory(storage);
  assert.deepEqual(directory.removed, [custom.address, relay.address]);
  assert.deepEqual(
    directory.sites.map((site) => site.address),
    [official.address],
  );
  assert.ok(!storage.getItem("qidao.upstream-directory.v1")?.includes("archived-secret"));
  writeLocalUpstreamSite(custom, undefined, storage);
  assert.deepEqual(readUpstreamDirectory(storage).removed, [relay.address]);
  assert.deepEqual(readLocalUpstreamSites(storage)[0].keys, []);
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
