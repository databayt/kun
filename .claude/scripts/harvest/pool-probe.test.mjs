// node --test .claude/scripts/harvest/pool-probe.test.mjs — runs on macOS, Linux and Windows.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { keys, ready } from "./pool-probe.mjs";

const probe = fileURLToPath(new URL("./pool-probe.mjs", import.meta.url));
const now = Date.parse("2026-11-30T12:00:00Z");
const ledger = (over = {}) => ({
  updated: "2026-11-30T11:30:00Z",
  pool_ready: true,
  combos: { code: { ready: true, members: ["a/x", "b/y"] } },
  providers: [
    { id: "nvidia", enabled: true, via: "omniroute", tier: "free", status: "connected" },
    { id: "groq", enabled: true, via: "omniroute", tier: "free-capped", status: "connected" },
    { id: "nous", enabled: true, via: "omniroute", tier: "keyless", status: "connected" },
    { id: "mistral", enabled: true, via: "omniroute", tier: "free", status: "needs-key" },
    { id: "paid", enabled: true, via: "omniroute", tier: "paid", status: "needs-key" },
    { id: "hermes", enabled: true, via: "direct", tier: "free", status: "direct-ok" },
  ],
  ...over,
});

test("ready: fresh ledger with a ready code combo passes", () => {
  const r = ready(ledger(), now);
  assert.equal(r.ok, true);
  assert.equal(r.msg, "pool ready · code 2 models");
});

test("ready: a stale ledger or an empty pool fails with the reason", () => {
  assert.match(ready(ledger({ updated: "2026-11-30T08:00:00Z" }), now).msg, /ledger is 4h old/);
  assert.equal(ready(ledger({ pool_ready: false }), now).ok, false);
  assert.equal(ready(ledger({ combos: {} }), now).ok, false);
});

test("keys: counts only enabled free omniroute providers; 3 connected passes", () => {
  const r = keys(ledger());
  assert.equal(r.ok, true);
  assert.equal(r.msg, "3 of 4 free providers connected — add keys: mistral");
  const few = ledger();
  few.providers[2].status = "needs-key";
  assert.equal(keys(few).ok, false);
});

test("the CLI: exit 0 pass, 1 fail, 2 for keys without a ledger", () => {
  const dir = mkdtempSync(join(tmpdir(), "pool-probe-"));
  try {
    const run = (mode, file) => spawnSync(process.execPath, [probe, mode], { encoding: "utf8", env: { ...process.env, KUN_HARVEST_LEDGER: file } });
    const missing = join(dir, "none.json");
    assert.equal(run("keys", missing).status, 2);
    assert.equal(run("ready", missing).status, 1);
    const f = join(dir, "harvest.json");
    writeFileSync(f, JSON.stringify(ledger({ updated: new Date().toISOString() })));
    assert.equal(run("ready", f).status, 0);
    assert.equal(run("keys", f).status, 0);
    writeFileSync(f, "{not json");
    assert.equal(run("ready", f).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
