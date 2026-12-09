#!/usr/bin/env node
// limits.mjs — put each source's daily limit INSIDE the gateway, so it refuses locally at the cap.
//
//   node limits.mjs            apply (idempotent; only what changed is written)
//   node limits.mjs --dry-run  print the plans and pools it would hold
//
// Why: OpenRouter allows 50 free requests a day and answered 718 refusals the gateway kept
// sending; Cloudflare bills past 10,000 neurons a day. OmniRoute enforces a quota PLAN (the
// limit of a connection) through a hard quota POOL (which API keys may spend it): once the pool is
// used up the gateway answers 429 itself and the class moves to its next member.
//   • openrouter: requests/day = limits.req_day (req_day_after_topup once `funded`).
//   • cloudflare: tokens/day — OmniRoute has no neuron unit — capped at tokens_day.pool for the
//     kun-local key and tokens_day.support for a second key, kun-support (open.mjs), so a heavy
//     coding day cannot starve support; the pool's limit is their sum. harvest.mjs's neuron
//     backstop is the second wall (the gateway lets a request through when its quota check errors).
// A source with no daily limit (rpm only, per-model tokens, a note) gets no pool.
// What OmniRoute does with a pool (read from its source, 3.8.54): a key is only restricted on a
// connection that is in one of ITS pools, so kun-local still reaches every other connection; a
// key becomes "exclusive" (sees only quotaShared-* models) only when allowedQuotas is set, which
// only a pool saved with `exclusive: true` does — we never send it. A pool may mint hidden
// quotaShared-* combos; our classes are unaffected. Fail-open on the gateway's side: an error
// in its quota check allows the request.
// Keys: kun-support is minted once and its secret stored as OMNIROUTE_SUPPORT_KEY (never printed).
import { fileURLToPath } from "node:url";
import { api, catalog, connections, keychain, storeSecret } from "./omni.mjs";

export const LOCAL = "kun-local";
export const SUPPORT = "kun-support";

// ── pure: the limits of one catalog row → { dimensions, allocations } or null ────────────────
// keyIds: { local, support? } (OmniRoute key ids). allocations are all `hard`.
export function limitsFor(p, keyIds) {
  const l = p.limits || {};
  const alloc = (id, weight, cap, unit) => ({ apiKeyId: id, weight, capValue: cap, capUnit: unit, policy: "hard" });
  const t = l.tokens_day;
  if (t && typeof t === "object" && (t.pool > 0 || t.support > 0)) {
    const pool = t.pool || 0;
    const support = keyIds.support ? t.support || 0 : 0;
    const sum = pool + support;
    if (!(sum > 0)) return null;
    const allocations = [];
    if (pool > 0) allocations.push(alloc(keyIds.local, Math.round((100 * pool) / sum), pool, "tokens"));
    if (support > 0) allocations.push(alloc(keyIds.support, Math.round((100 * support) / sum), support, "tokens"));
    return { dimensions: [{ unit: "tokens", window: "daily", limit: sum }], allocations };
  }
  if (typeof t === "number" && t > 0) {
    return { dimensions: [{ unit: "tokens", window: "daily", limit: t }], allocations: [alloc(keyIds.local, 100, t, "tokens")] };
  }
  const req = p.funded && l.req_day_after_topup ? l.req_day_after_topup : l.req_day;
  if (req > 0) {
    // both keys count against the one daily allowance; the gateway blocks at the pool total
    const allocations = [alloc(keyIds.local, keyIds.support ? 80 : 100, req, "requests")];
    if (keyIds.support) allocations.push(alloc(keyIds.support, 20, req, "requests"));
    return { dimensions: [{ unit: "requests", window: "daily", limit: req }], allocations };
  }
  return null;
}

// → [{ provider, connectionId, name, dimensions, allocations }] for each CONNECTED, limited source
export function buildLimits(cat, conns, keyIds) {
  const out = [];
  for (const p of cat.providers) {
    if (!p.enabled || p.via !== "omniroute") continue;
    const c = conns.find?.((x) => x.name === `kun-${p.id}` && (x.isActive ?? x.active ?? true));
    const lim = c && keyIds.local ? limitsFor(p, keyIds) : null;
    if (lim) out.push({ provider: p.id, connectionId: c.id, name: `kun-${p.id}`, ...lim });
  }
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const dimsKey = (d) => (d || []).map((x) => ({ unit: x.unit, window: x.window, limit: x.limit })).sort((a, b) => (a.unit + a.window).localeCompare(b.unit + b.window));
const allocKey = (a) =>
  (a || [])
    .map((x) => ({ k: x.apiKeyId, w: x.weight, v: x.capValue ?? null, u: x.capUnit ?? null, p: x.policy }))
    .sort((a, b) => a.k.localeCompare(b.k));

// ── keys ─────────────────────────────────────────────────────────────────────────────────────
export async function keyIds({ mint = true } = {}) {
  const list = (await api("GET", "/api/keys")).keys || [];
  const find = (n) => list.find((k) => k.name === n && !k.revokedAt);
  const ids = { local: find(LOCAL)?.id, support: find(SUPPORT)?.id, minted: false };
  if (!ids.support && mint) {
    if (keychain("OMNIROUTE_SUPPORT_KEY")) throw new Error("OMNIROUTE_SUPPORT_KEY is stored but the gateway has no kun-support key — revoke the item or restore the key");
    const r = await api("POST", "/api/keys", { name: SUPPORT });
    const secret = r?.key || r?.data?.key;
    const id = r?.id || r?.data?.id || r?.keyId;
    if (!secret) throw new Error("OmniRoute returned no key for kun-support");
    try {
      storeSecret("OMNIROUTE_SUPPORT_KEY", secret);
    } catch (e) {
      // an unstored key is unusable: remove it so the next run starts clean
      if (id) await api("DELETE", `/api/keys/${encodeURIComponent(id)}`).catch(() => {});
      throw new Error("could not store OMNIROUTE_SUPPORT_KEY: " + (e.message || e));
    }
    ids.support = id || (((await api("GET", "/api/keys")).keys || []).find((k) => k.name === SUPPORT)?.id);
    ids.minted = true;
  }
  return ids;
}

// ── apply ────────────────────────────────────────────────────────────────────────────────────
export async function applyLimits({ cat = catalog(), conns, dry = false } = {}) {
  conns = conns || (await connections()) || [];
  const ids = await keyIds({ mint: !dry });
  const wanted = buildLimits(cat, conns, ids);
  const have = (await api("GET", "/api/quota/pools").catch(() => ({ pools: [] }))).pools || [];
  const changed = [];
  for (const w of wanted) {
    if (dry) {
      changed.push({ provider: w.provider, dimensions: w.dimensions, allocations: w.allocations.map((a) => ({ ...a, apiKeyId: a.apiKeyId === ids.local ? LOCAL : SUPPORT })) });
      continue;
    }
    const plan = (await api("GET", `/api/quota/plans/${encodeURIComponent(w.connectionId)}`).catch(() => null))?.plan;
    if (!same(dimsKey(plan?.dimensions), dimsKey(w.dimensions))) {
      await api("PUT", `/api/quota/plans/${encodeURIComponent(w.connectionId)}`, { dimensions: w.dimensions });
      changed.push(`plan ${w.provider}`);
    }
    const pool = have.find((x) => x.name === w.name);
    if (!pool || !same(allocKey(pool.allocations), allocKey(w.allocations)) || !(pool.connectionIds || [pool.connectionId]).includes(w.connectionId)) {
      await api("POST", "/api/quota/pools?ensure=true", { connectionId: w.connectionId, name: w.name, allocations: w.allocations });
      changed.push(`pool ${w.provider}`);
    }
  }
  return { ok: true, pools: wanted.map((w) => w.provider), changed, key_minted: ids.minted };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  applyLimits({ dry: process.argv.includes("--dry-run") })
    .then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => {
      console.error(`limits: ${e.message || e}`);
      process.exit(1);
    });
}
