import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bounded,
  cosine,
  defaults,
  embed,
  rank,
  resolveProfile,
  saveRemote,
  loadRemote,
} from "./recall-provider.ts";
import { dailySearch, probeModels, remoteSearch } from "./remote-recall.ts";

test("off by default, reject unconfigured endpoints and keep origins separate", async () => {
  const s = defaults();
  assert.equal(s.enabled, false);
  await assert.rejects(remoteSearch(s, [], "问题"), /请先开启语义检索/);
  s.provider = "custom";
  const p = s.profiles.custom;
  Object.assign(p, {
    embedUrl: "https://a.invalid/v1/embeddings",
    rankUrl: "https://b.invalid/rerank",
    embed: "a",
    rank: "b",
    apiKey: "test",
  });
  assert.throws(() => resolveProfile(s), /跨站/);
  p.rankKey = "separate";
  assert.equal(resolveProfile(s).rankKey, "separate");
  p.embedUrl = "http://a.invalid";
  assert.throws(() => resolveProfile(s), /HTTPS/);
  s.provider = "local";
  assert.equal(resolveProfile(s).apiKey, "");
});
test("model probes use only fixed examples and provider-specific paths and keys", async (t) => {
  const s = defaults();
  const seen: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, opt: RequestInit) => {
    const data = JSON.parse(String(opt.body));
    const key = (opt.headers as Record<string, string>).Authorization;
    seen.push(url);
    assert.equal(key, "Bearer " + (url.includes("silicon") ? "sf" : "ali"));
    assert.equal(opt.redirect, "error");
    assert.deepEqual(data.input ?? data.documents, ["昨天在书店看书", "花园里的花开了"]);
    return Response.json(
      data.input
        ? {
            data: [
              { index: 1, embedding: [1, 0] },
              { index: 0, embedding: [0, 1] },
            ],
          }
        : { results: [{ index: 0, relevance_score: 0.8 }] },
    );
  });
  s.provider = "custom";
  Object.assign(s.profiles.custom, {
    apiKey: "sf",
    embedUrl: "https://api.siliconflow.cn/v1/embeddings",
    rankUrl: "https://api.siliconflow.cn/v1/rerank",
    embed: "BAAI/bge-m3",
    rank: "BAAI/bge-reranker-v2-m3",
  });
  await probeModels(s);
  Object.assign(s.profiles.custom, {
    apiKey: "ali",
    embedUrl: "https://ws-demo.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/embeddings",
    rankUrl: "https://ws-demo.cn-beijing.maas.aliyuncs.com/compatible-api/v1/reranks",
    embed: "text-embedding-v4",
    rank: "qwen3-rerank",
  });
  await probeModels(s);
  assert.deepEqual(seen, [
    "https://api.siliconflow.cn/v1/embeddings",
    "https://api.siliconflow.cn/v1/rerank",
    "https://ws-demo.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/embeddings",
    "https://ws-demo.cn-beijing.maas.aliyuncs.com/compatible-api/v1/reranks",
  ]);
});
test("reject broken vectors and fake document positions, reorder batched embeddings", async (t) => {
  const s = defaults();
  s.provider = "custom";
  Object.assign(s.profiles.custom, {
    apiKey: "example",
    embed: "e",
    embedUrl: "https://a.invalid/embeddings",
    rank: "r",
    rankUrl: "https://a.invalid/rerank",
  });
  const p = resolveProfile(s),
    sig = new AbortController().signal;
  const returns = [
    { data: [{ embedding: [0, 0] }] },
    {
      data: [
        { index: 1, embedding: [0, 1] },
        { index: 0, embedding: [1, 0] },
      ],
    },
    { results: [{ index: 4, relevance_score: 0.9 }] },
    { results: [] },
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json(returns.shift()));
  await assert.rejects(embed(p, ["a"], sig), /无效向量/);
  assert.deepEqual(await embed(p, ["a", "b"], sig), [
    [1, 0],
    [0, 1],
  ]);
  await assert.rejects(rank(p, "q", ["a"], sig), /无效/);
  assert.deepEqual(await rank(p, "q", ["a"], sig), []);
  assert.throws(() => cosine([1], [1, 0]));
  assert.equal(cosine([1, 0], [0, 1]), 0);
});
test("failures fall back locally, cancellation stops work", async () => {
  const sig = new AbortController();
  const s = defaults();
  s.enabled = true;
  let data = "";
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { setItem: (_: string, v: string) => (data = v), getItem: () => data },
  });
  try {
    saveRemote(s);
    assert.equal(loadRemote().enabled, true);
    assert.equal(
      (await dailySearch("奶茶", [{ id: "1", content: "不喝奶茶" }], sig.signal)).items.length,
      1,
    );
    await assert.rejects(
      bounded(() => new Promise(() => {}), 5),
      /超时/,
    );
    sig.abort();
    await assert.rejects(bounded(async () => true, 100, sig.signal));
  } finally {
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("local mode is isolated from custom keys and doesn't invoke fetch", async (t) => {
  const s = defaults();
  s.profiles.custom.apiKey = "private";
  const guard = t.mock.method(globalThis, "fetch", async () => {
    throw Error("unexpected network");
  });
  assert.equal(resolveProfile(s).apiKey, "");
  await assert.rejects(probeModels(s), /安卓/);
  assert.equal(guard.mock.callCount(), 0);
});
test("hybrid ranking rescues literal names and rejects weak neighbours", async () => {
  const { hybridResults } = await import("./remote-recall.ts");
  const list = ["小岛", "下雨", "电影"].map((content, i) => ({ id: String(i), content }));
  const hits = hybridResults(
    list,
    [
      [0, 1],
      [1, 0],
      [0.46, 0.89],
    ],
    [1, 0],
    [{ memory: list[0], why: "专名" }],
    0.4,
    3,
  );
  assert.deepEqual(
    hits.map((h) => h.memory.id),
    ["1", "0"],
  );
  assert.equal(hybridResults(list, [[0, 1]], [1, 0], [], 0.4, 3).length, 0);
});
test("embedding-only compatible endpoint needs no rerank service", async (t) => {
  const s = defaults();
  s.provider = "custom";
  Object.assign(s.profiles.custom, {
    apiKey: "fake",
    embedUrl: "https://example.invalid/embeddings",
    embed: "model",
  });
  const req = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: [{ embedding: [1, 2] }, { embedding: [2, 1] }] }),
  );
  assert.match(await probeModels(s), /向量接口已连接/);
  assert.equal(req.mock.callCount(), 1);
});
