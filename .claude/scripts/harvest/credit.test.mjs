// The pool as credit: what is left today, and what it bought (databayt/kun#427).
import assert from "node:assert/strict";
import { test } from "node:test";
import { credit, format } from "./credit.mjs";

const NOW = Date.parse("2026-12-18T15:00:00Z");
const harvest = {
  gateway: { status: "ok" },
  providers: [
    { id: "nvidia", tier: "free", status: "connected", quota: null },
    { id: "openrouter", tier: "free-capped", status: "connected", quota: { used: 10, limit: 50, remaining: 40, unit: "requests", resets_at: "2026-12-19T00:00:00.000Z" } },
    { id: "gemini", tier: "free", status: "exhausted", quota: null },
    { id: "groq", tier: "free", status: "needs-key", quota: null },
    { id: "deepseek", tier: "paid", status: "off" },
    { id: "claude-max", tier: "plan", status: "direct-ok" },
  ],
};
const run = (ts, over = {}) => ({ ts, lane: "free", job: "free-work:kun", status: "ok", tokens: 1000, cost_usd: 0, duration_s: 60, ...over });
const runs = [
  run("2026-12-18T10:00:00Z", { check: "pass" }),
  run("2026-12-18T11:00:00Z", { check: "fail", status: "fail" }),
  run("2026-12-18T12:00:00Z", { job: "seek:wave" }),
  run("2026-12-14T12:00:00Z", { check: "pass" }),
  run("2026-12-01T12:00:00Z", { check: "pass" }),
  run("2026-12-18T12:30:00Z", { lane: "build" }),
];

test("sources: only free ones, each with what is left; no meter reads null, never a made-up number", () => {
  assert.deepEqual(credit({ harvest, runs, now: NOW }).sources, [
    { id: "nvidia", usable: true, left: null },
    { id: "openrouter", usable: true, left: { remaining: 40, limit: 50, unit: "requests" } },
    { id: "gemini", usable: false, left: null, why: "exhausted" },
    { id: "groq", usable: false, left: null, why: "needs-key" },
  ]);
});

test("bought: free runs only, last 24 hours and last 7 days; proven means its check passed", () => {
  const c = credit({ harvest, runs, now: NOW });
  assert.deepEqual(c.day, { runs: 3, ok: 2, proven: 1, tokens: 3000, cost_usd: 0 });
  assert.deepEqual(c.week, { runs: 4, ok: 3, proven: 2, tokens: 4000, cost_usd: 0 });
});

test("open: the gateway answers and a source is usable; a missing ledger is closed, not a crash", () => {
  assert.equal(credit({ harvest, runs, now: NOW }).open, true);
  assert.equal(credit({ harvest: { ...harvest, gateway: { status: "down" } }, runs, now: NOW }).open, false);
  assert.deepEqual(credit({ harvest: null, runs: [], now: NOW }), { open: false, sources: [], day: { runs: 0, ok: 0, proven: 0, tokens: 0, cost_usd: 0 }, week: { runs: 0, ok: 0, proven: 0, tokens: 0, cost_usd: 0 } });
});

test("format: plain lines a person can read", () => {
  const out = format(credit({ harvest, runs, now: NOW }));
  assert.match(out, /^credit: open/m);
  assert.match(out, /openrouter\s+40 of 50 requests left/);
  assert.match(out, /nvidia\s+no daily meter/);
  assert.match(out, /gemini\s+exhausted/);
  assert.match(out, /24 h: 3 runs, 2 ok, 1 proven, 3,000 tokens, \$0/);
  assert.match(out, /7 days: 4 runs, 3 ok, 2 proven, 4,000 tokens, \$0/);
});

test("a connected source with nothing left is spent, not usable", () => {
  const h = { gateway: { status: "ok" }, providers: [{ id: "openrouter", tier: "free-capped", status: "connected", quota: { remaining: 0, limit: 50, unit: "requests" } }] };
  const c = credit({ harvest: h, runs: [], now: NOW });
  assert.equal(c.open, false);
  assert.match(format(c), /openrouter\s+spent for today/);
});
