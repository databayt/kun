// node --test .claude/scripts/harvest/rank.test.mjs — class ordering, dead drops, bench file, limits and candidates.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { candidatesFrom, dueDaily, knownModels } from "./daily.mjs";
import { buildLimits, limitsFor } from "./limits.mjs";
import { deadSet, plan } from "./combos.mjs";
import { orderMembers, readBench, recordBench } from "./rank.mjs";

const now = Date.parse("2026-12-09T12:00:00Z");
const fresh = (ok, seconds) => ({ ok, seconds, at: new Date(now - 3600e3).toISOString() });
const P = (id, tier, models, extra = {}) => ({ id, omniroute: id, tier, via: "omniroute", enabled: true, roles: { coding: models }, ...extra });
const cat = {
  providers: [
    P("cf", "free-capped", ["m"], { last: true }),
    P("or", "free-capped", ["a", "b", "c"]),
    P("nous", "free", ["n1", "n2"]),
    P("pay", "paid", ["p"]),
  ],
  combos: { code: { role: "coding", paid: false }, thrifty: { role: "coding", paid: true } },
};

test("tiers: free, free-capped, `last` rows, paid (paid only in a paid class)", () => {
  const p = plan(cat, () => true, { now });
  assert.deepEqual(p.code, ["nous/n1", "nous/n2", "or/a", "or/b", "or/c", "cf/m"]);
  assert.deepEqual(p.thrifty, ["nous/n1", "nous/n2", "or/a", "or/b", "or/c", "cf/m", "pay/p"]);
});

test("inside a tier: bench passed fastest first, then unbenched in catalog order, failed at the end; stale bench ignored", () => {
  const bench = { "or/c": fresh(true, 9), "or/b": fresh(true, 3), "or/a": fresh(false, 1), "nous/n2": { ok: true, seconds: 1, at: new Date(now - 30 * 86400e3).toISOString() } };
  const p = plan(cat, () => true, { bench, now });
  assert.deepEqual(p.code, ["nous/n1", "nous/n2", "or/b", "or/c", "or/a", "cf/m"]);
});

test("success rate plays no part: only bench, tier and catalog order", () => {
  assert.deepEqual(orderMembers(cat.providers.slice(1, 2), cat.combos.code, { now }), ["or/a", "or/b", "or/c"]);
});

test("dead models drop out, but a class is never emptied by it", () => {
  const dead = new Set(["or/a", "nous/n1"]);
  assert.deepEqual(plan(cat, () => true, { dead, now }).code, ["nous/n2", "or/b", "or/c", "cf/m"]);
  const all = new Set(["or/a", "or/b", "or/c"]);
  assert.deepEqual(orderMembers([cat.providers[1]], cat.combos.code, { dead: all, now }), ["or/a", "or/b", "or/c"]);
});

test("the ledger's dead list is read as <omniroute provider>/<model>", () => {
  const s = deadSet({ providers: [{ id: "nous", omniroute: "nous-research" }] }, { providers: [{ id: "nous", dead: ["tencent/hy4-flash:free"] }] });
  assert.ok(s.has("nous-research/tencent/hy4-flash:free"));
});

test("bench file: record and read back", () => {
  const dir = mkdtempSync(join(tmpdir(), "bench-"));
  try {
    const path = join(dir, "pool-bench.json");
    recordBench("or/a", true, 12.5, { path, now });
    recordBench("or/b", false, 300, { path, now });
    assert.deepEqual(readBench(path)["or/a"], { ok: true, seconds: 12.5, at: new Date(now).toISOString() });
    assert.equal(JSON.parse(readFileSync(path, "utf8"))["or/b"].ok, false);
    assert.deepEqual(readBench(join(dir, "none.json")), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("limits: openrouter requests/day (1,000 once funded), cloudflare tokens split, others none", () => {
  const ids = { local: "L", support: "S" };
  const or = { id: "openrouter", limits: { req_day: 50, req_day_after_topup: 1000, rpm: 20 } };
  assert.equal(limitsFor(or, ids).dimensions[0].limit, 50);
  assert.equal(limitsFor({ ...or, funded: true }, ids).dimensions[0].limit, 1000);
  const cf = limitsFor({ id: "cloudflare", limits: { tokens_day: { pool: 1000000, support: 50000 } } }, ids);
  assert.deepEqual(cf.dimensions, [{ unit: "tokens", window: "daily", limit: 1050000 }]);
  assert.deepEqual(cf.allocations.map((a) => [a.apiKeyId, a.capValue, a.policy]), [["L", 1000000, "hard"], ["S", 50000, "hard"]]);
  assert.equal(limitsFor({ id: "cloudflare", limits: { tokens_day: { pool: 100, support: 50 } } }, { local: "L" }).dimensions[0].limit, 100, "no support key yet: the pool alone");
  assert.equal(limitsFor({ id: "groq", limits: { tokens_day_per_model: 200000 } }, ids), null);
  assert.equal(limitsFor({ id: "nvidia", limits: { rpm: 40 } }, ids), null);
  assert.equal(limitsFor({ id: "nous", limits: { note: "x" } }, ids), null);
});

test("limit building: only connected, enabled sources get a pool", () => {
  const c = { providers: [{ id: "openrouter", enabled: true, via: "omniroute", limits: { req_day: 50 } }, { id: "cloudflare", enabled: true, via: "omniroute", limits: { tokens_day: { pool: 5, support: 1 } } }] };
  const conns = [{ id: "c1", name: "kun-openrouter", isActive: true }, { id: "c2", name: "kun-cloudflare", isActive: false }];
  assert.deepEqual(buildLimits(c, conns, { local: "L" }).map((x) => x.provider), ["openrouter"]);
});

test("candidates: new :free text models with tools, never ones the catalog has; due once a day", () => {
  const list = { data: [
    { id: "a/new:free", context_length: 1000, architecture: { input_modalities: ["text"], output_modalities: ["text"] }, supported_parameters: ["tools", "max_tokens"] },
    { id: "a/known:free", architecture: { input_modalities: ["text"], output_modalities: ["text"] }, supported_parameters: ["tools"] },
    { id: "a/notools:free", architecture: { input_modalities: ["text"], output_modalities: ["text"] }, supported_parameters: ["max_tokens"] },
    { id: "a/image:free", architecture: { input_modalities: ["text"], output_modalities: ["image"] }, supported_parameters: ["tools"] },
    { id: "a/paid", architecture: { input_modalities: ["text"], output_modalities: ["text"] }, supported_parameters: ["tools"] },
  ] };
  const known = knownModels({ providers: [{ id: "openrouter", roles: { coding: ["a/known:free"] }, context: {} }] }, "openrouter");
  assert.deepEqual(candidatesFrom(list, known, "openrouter"), [{ provider: "openrouter", id: "a/new:free", context: 1000 }]);
  assert.equal(dueDaily(null, now), true);
  assert.equal(dueDaily(new Date(now - 3600e3).toISOString(), now), false);
  assert.equal(dueDaily(new Date(now - 21 * 3600e3).toISOString(), now), true);
});
