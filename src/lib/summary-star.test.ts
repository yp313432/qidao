import test from "node:test";
import assert from "node:assert/strict";
import { matchSummaryStar } from "./summary-star.ts";

const star = {
  id: "a",
  title: "旅行",
  content: "约好明年去京都看红叶",
  createdAt: "2026-01-01",
  tags: ["京都", "红叶"],
};
test("summary links only on specific text or corroborating tags", () => {
  assert.equal(matchSummaryStar({ text: "今天我们约好明年去京都看红叶。" }, [star]), star);
  assert.equal(
    matchSummaryStar({ text: "", blocks: [{ text: "旅行", tags: ["京都", "红叶"] }] }, [star]),
    star,
  );
  assert.equal(
    matchSummaryStar({ text: "", blocks: [{ text: "旅行", tags: ["京都"] }] }, [star]),
    undefined,
  );
});
test("missing and ambiguous memories open the overview", () => {
  assert.equal(matchSummaryStar({ text: "雨天" }, [star]), undefined);
  assert.equal(matchSummaryStar({ text: star.content }, []), undefined);
  assert.equal(matchSummaryStar({ text: star.content }, [star, { ...star, id: "b" }]), undefined);
});
