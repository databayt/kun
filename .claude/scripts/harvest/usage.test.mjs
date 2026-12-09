// node --test .claude/scripts/harvest/usage.test.mjs — pricing, dead models, windows, and the degraded read.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { billedUsd, cloudflareCost, deadModels, GONE, neuronsFor, readRows, report, summarize, usedToday, worstRate } from "./usage.mjs";

const now = Date.parse("2026-12-09T12:00:00Z");
const ago = (h) => new Date(now - h * 3600e3).toISOString();
const TABLE = { "@cf/a": [5500, 36400], "@cf/b": [31818, 68182] };
const cf = { neurons_per_m: TABLE, usd_per_1k_neurons: 0.011, limits: { neurons_day: 10000 } };

test("neurons: priced model, and an unpriced one at the highest known rate (never zero)", () => {
  assert.equal(neuronsFor("@cf/a", 1e6, 0, TABLE), 5500);
  assert.equal(neuronsFor("@cf/a", 0, 1e6, TABLE), 36400);
  assert.deepEqual(worstRate(TABLE), [31818, 68182]);
  assert.equal(neuronsFor("@cf/unknown", 1e6, 1e6, TABLE), 31818 + 68182);
  assert.equal(neuronsFor("@cf/x", 10, 10, {}), null, "no table at all: unknown, not zero");
});

test("billed dollars: only the part over the 10,000 allowance, per UTC day", () => {
  assert.equal(billedUsd(9000, 0.011), 0);
  assert.ok(Math.abs(billedUsd(20000, 0.011) - 0.11) < 1e-9);
  const rows = [
    { provider: "cloudflare-ai", model: "@cf/b", tokens_input: 1e6, tokens_output: 0, timestamp: ago(1) }, // today 31,818
    { provider: "cloudflare-ai", model: "@cf/a", tokens_input: 4e6, tokens_output: 0, timestamp: ago(30) }, // yesterday 22,000
    { provider: "cloudflare-ai", model: "@cf/a", tokens_input: 1e6, tokens_output: 0, timestamp: ago(60) }, // 5,500 under allowance
    { provider: "openrouter", model: "x", tokens_input: 9e9, tokens_output: 0, timestamp: ago(1) }, // not Cloudflare
  ];
  const c = cloudflareCost(rows, cf, now);
  assert.equal(c.neurons_today, 31818);
  assert.equal(c.usd_today, +(((31818 - 10000) / 1000) * 0.011).toFixed(4));
  assert.equal(c.usd_30d, +((((31818 - 10000) + (22000 - 10000)) / 1000) * 0.011).toFixed(2));
});

test("dead models: gone-text 404/410 with no later success; 'upstream error' is not proof", () => {
  for (const t of ["This model's free period has ended.", "x is no longer available on OpenRouter: no provider serves this model anymore", "This model is unavailable for free. The paid version is available now - use this slug instead: y", "model models/g is no longer available to new users"]) assert.match(t, GONE, t);
  for (const t of ["[404]: upstream error", "No endpoints found that can handle the requested parameters"]) assert.doesNotMatch(t, GONE, t);
  const logs = [
    { provider: "n", model: "hy4:free", status: 404, error_summary: "free period has ended", timestamp: ago(5) },
    { provider: "n", model: "solar:free", status: 404, error_summary: "upstream error", timestamp: ago(5) },
    { provider: "o", model: "back:free", status: 404, error_summary: "no longer free", timestamp: ago(10) },
    { provider: "o", model: "old:free", status: 410, error_summary: "no longer free", timestamp: ago(24 * 20) }, // stale evidence
  ];
  const usage = [{ provider: "o", model: "back:free", success: 1, timestamp: ago(2) }];
  assert.deepEqual(deadModels(logs, usage, now), ["n/hy4:free"]);
});

test("windows: 24 h inside 7 d, refusals are 429s, ttft is the median of served calls", () => {
  const rows = [
    { provider: "p", model: "m", success: 1, status: "200", ttft_ms: 100, timestamp: ago(1) },
    { provider: "p", model: "m", success: 1, status: "200", ttft_ms: 300, timestamp: ago(2) },
    { provider: "p", model: "m", success: 1, status: "200", ttft_ms: 200, timestamp: ago(3) },
    { provider: "p", model: "m", success: 0, status: "429", ttft_ms: 9999, timestamp: ago(4) },
    { provider: "p", model: "m", success: 0, status: "429", ttft_ms: null, timestamp: ago(60) },
    { provider: "p", model: "m", success: 1, status: "200", ttft_ms: 50, timestamp: ago(24 * 9) }, // outside 7 d
  ];
  const m = summarize(rows, now).get("p/m");
  assert.deepEqual(m.d1, { requests: 4, served: 3, refused: 1, ttft_ms: 200 });
  assert.deepEqual(m.d7, { requests: 5, served: 3, refused: 2, ttft_ms: 200 });
  assert.equal(usedToday(rows, "p", "requests", now), 3);
});

test("a real sqlite file: connection-test and class-level rows are left out; a missing or broken file degrades to null", async () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-"));
  const path = join(dir, "s.sqlite");
  try {
    const db = new DatabaseSync(path);
    db.exec(`CREATE TABLE usage_history (provider TEXT, model TEXT, connection_id TEXT, success INTEGER, status TEXT, tokens_input INT, tokens_output INT, ttft_ms INT, timestamp TEXT);
             CREATE TABLE call_logs (provider TEXT, model TEXT, status INT, error_summary TEXT, timestamp TEXT);`);
    const put = db.prepare("INSERT INTO usage_history VALUES (?,?,?,?,?,?,?,?,?)");
    put.run("cloudflare-ai", "@cf/a", "c1", 1, "200", 1000000, 0, 100, ago(1));
    put.run("cloudflare-ai", "connection-test", "c1", 1, "200", 5, 5, 1, ago(1));
    put.run("code", "code", null, 0, "499", 0, 0, 5, ago(1));
    db.prepare("INSERT INTO call_logs VALUES (?,?,?,?,?)").run("n", "hy4:free", 404, "free period has ended", ago(1));
    db.close();
    const r = await readRows({ path, now });
    assert.equal(r.usage.length, 1);
    assert.equal(r.logs.length, 1);
    const rep = await report({ providers: [{ omniroute: "cloudflare-ai", ...cf }] }, { path, now });
    assert.equal(rep.ok, true);
    assert.equal(rep.cloudflare.neurons_today, 5500);
    assert.deepEqual(rep.dead, ["n/hy4:free"]);
    assert.equal(await readRows({ path: join(dir, "nope.sqlite"), now }), null);
    writeFileSync(join(dir, "bad.sqlite"), "not a database");
    assert.equal(await readRows({ path: join(dir, "bad.sqlite"), now }), null);
    assert.equal((await report({ providers: [] }, { path: join(dir, "nope.sqlite") })).ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
