// lane credit prints numbers a person can read at a glance.
import assert from "node:assert/strict";
import { test } from "node:test";
import { format } from "./credit.mjs";

const w = (tokens) => ({ runs: 1, ok: 1, proven: 1, tokens, cost_usd: 0 });

test("thousands are grouped, in the totals and in what is left", () => {
  const out = format({
    open: true,
    sources: [{ id: "cloudflare", usable: true, left: { remaining: 1050000, limit: 1100000, unit: "tokens" } }],
    day: w(4093660),
    week: w(950),
  });
  assert.match(out, /1,050,000 of 1,100,000 tokens left/);
  assert.match(out, /4,093,660 tokens/);
  assert.match(out, / 950 tokens/);
});
