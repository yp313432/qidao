import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.QIDAO_TEST_BASE || "http://127.0.0.1:8080";
const browser = await chromium.launch(process.env.QIDAO_CHROME ? { executablePath: process.env.QIDAO_CHROME } : {});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  let requests = 0;
  await page.route("http://127.0.0.1:4650/**", async (route) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    requests++;
    const head = process.env.QIDAO_TAGGED_QUOTE ? "> 引用：这段要保留引用" : "> 这段要保留引用";
    const delta = { reasoning_content: "需要回应她刚才说的话。", content: head + "\n\n先回答一句。再跟一句。" };
    return route.fulfill({ headers: { ...cors, "content-type": "text/event-stream" },
      body: `data: ${JSON.stringify({ choices: [{ delta, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n` });
  });
  await page.goto(`${base}/scripts/chat-page-fixture.html`);
  const input = page.getByRole("textbox", { name: "消息输入框", exact: true });
  async function stage(text) {
    await input.fill(text);
    await page.getByRole("button", { name: "攒这一句", exact: true }).tap();
  }
  for (const text of ["这段要保留引用", "第二个气泡", "第三个气泡"]) await stage(text);
  assert.equal(requests, 0);
  await page.getByRole("button", { name: "一起发送 3 条", exact: true }).tap();
  await page.getByRole("button", { name: /想了.*点开看/ }).waitFor();
  await page.locator('[data-role="ai"]').filter({ hasText: "先回答一句" }).first().waitFor();
  await page.locator('[data-role="ai"]').filter({ hasText: "再跟一句" }).first().waitFor();
  assert.equal(requests, 1);
  async function inspect() {
    return page.evaluate(() => {
      const messages = window.qidaoFixture.read().messages;
      const users = messages.filter((m) => m.role === "user");
      const byId = (m) => document.getElementById(`msg-${m.id}`);
      const nodes = users.map(byId);
      const ai = byId(messages.find((m) => m.role === "assistant"));
      const order = [...ai.querySelectorAll('button.chat-meta, [aria-label="引用：这段要保留引用"], [data-role="ai"]')]
        .map((node) => node.classList.contains("chat-meta") ? "thinking" : node.matches("p[aria-label]") ? "quote" : "bubble");
      return {
        ids: users.map((m) => m.sendBatchId),
        headers: nodes.map((node) => node.querySelectorAll('[data-testid="chat-message-header"]').length),
        gaps: nodes.slice(1).map((node, i) => node.getBoundingClientRect().top - nodes[i].getBoundingClientRect().bottom),
        bodies: nodes.map((node) => node.querySelector('[data-role="me"]').textContent),
        order,
        aiBodies: [...ai.querySelectorAll('[data-role="ai"]')].map((node) => node.textContent.trim()),
      };
    });
  }
  function verify(view) {
    assert.ok(view.ids[0] && new Set(view.ids).size === 1);
    assert.deepEqual(view.headers, [1, 0, 0]);
    assert.deepEqual(view.bodies, ["这段要保留引用", "第二个气泡", "第三个气泡"]);
    assert.ok(view.gaps.every((gap) => gap >= 0 && gap < 12), `batch bubbles should sit close together: ${view.gaps}`);
    assert.deepEqual(view.order, ["thinking", "quote", "bubble", "bubble"]);
    assert.deepEqual(view.aiBodies, ["先回答一句。", "再跟一句。"]);
    assert.equal(view.order.filter((x) => x === "quote").length, 1);
  }
  verify(await inspect());
  await page.waitForTimeout(1350);
  await page.reload();
  await page.locator('[data-role="me"]').filter({ hasText: "第三个气泡" }).waitFor();
  await page.locator('[data-role="ai"]').filter({ hasText: "再跟一句" }).first().waitFor();
  verify(await inspect());
  await stage("下一批第一条"); await stage("下一批第二条");
  await page.getByRole("button", { name: "一起发送 2 条", exact: true }).tap();
  await page.locator('[data-role="me"]').filter({ hasText: "下一批第二条" }).waitFor();
  const next = await page.evaluate(() => window.qidaoFixture.read().messages.filter((m) => m.role === "user").map((m) => ({
    id: m.sendBatchId, header: Boolean(document.getElementById(`msg-${m.id}`)?.querySelector('[data-testid="chat-message-header"]')),
  })));
  assert.notEqual(next[2].id, next[3].id);
  assert.deepEqual(next.map((m) => m.header), [true, false, false, true, false]);
  console.log("PASS: quote order; one batch header; separate bubbles; reload; independent next batch.");
} finally {
  await browser.close();
}
