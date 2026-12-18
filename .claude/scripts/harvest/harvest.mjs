#!/usr/bin/env node
// harvest.mjs — the token pool's ledger: what every providers.json source has, used, and left.
//
//   node harvest.mjs            refresh ~/.claude/state/harvest.json, print a one-screen table
//   node harvest.mjs --json     refresh and print the JSON
//   node harvest.mjs --quiet    refresh only (the 30-min job)
//
// Read by: aware.mjs (Token pool section), health.sh (pool check), kun-free.sh (`pool_ready`
// decides whether `f` routes through the pool or straight to Nous), and Machine → Providers.
// Sources: providers.json (the catalog), OmniRoute's admin API (connections, availability,
// provider-stats, per-connection usage), the Keychain (has a key or not — never the value),
// and the direct lanes' own checks (Nous via Hermes, opencode keyless, agy). A provider that
// reports no quota gets `quota: null` — OmniRoute still skips it when it fails or 429s.
//
// Added to version 1 (additive; Machine reads leniently): per provider `models` [{id, d1, d7}]
// (requests, served, refused, ttft_ms for 24 h and 7 d, from OmniRoute's log — usage.mjs), `dead`
// [model ids that are gone], a `quota` filled from our own limits (limits.mjs), `cost_usd_today`,
// `backstop` (harvest switched Cloudflare off until `until` — backstop.mjs); totals.cost_usd is
// the Cloudflare bill estimate for the last 30 days, totals.cost_usd_today for today; top-level
// `candidates` (new free models for a person, daily.mjs), `limits` (what the gateway holds).
// pool_ready counts a source only with a live model and quota left; a source whose every role
// model is dead is status "error" with the names in `note`. Env KUN_POOL_STOP_NEURONS injects the
// backstop threshold (tests). Once a day the model list of each connected source is synced.
//
// Schema (version 1) — Machine depends on it:
// { version, updated, gateway: { status: ok|down|missing, url },
//   pool_ready: bool,                     // ≥1 connected, healthy, enabled free provider
//   providers: [ { id, name, tier, via, enabled,
//     status: connected|needs-key|needs-sign-in|exhausted|error|off|direct-ok|direct-down,
//     connection?: string, requests?, tokens_in?, tokens_out?, success_pct?, avg_ms?,
//     quota?: { used?, limit?, remaining?, unit?, resets_at? } | null, note? } ],
//   combos: { <name>: { members: ["provider/model", …], ready: bool } },
//   totals: { requests, tokens, cost_usd } }
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { api, catalog, connect, connections, keychain, unlock } from "./omni.mjs";
import { settledStatus } from "./gateway.mjs";
import { backstopStep } from "./backstop.mjs";
import { dueDaily, fetchCandidates } from "./daily.mjs";
import { applyLimits, limitsFor } from "./limits.mjs";
import { nextUtcMidnight, report, usedToday } from "./usage.mjs";

const STATE = process.env.KUN_HARVEST_LEDGER || join(homedir(), ".claude", "state", "harvest.json");
const args = new Set(process.argv.slice(2));
// The backstop's record is also kept beside the ledger, so a lost or rewritten harvest.json can never leave
// Cloudflare switched off for good: the sidecar alone is enough to switch it back on after 00:00 UTC.
const SIDECAR = STATE.replace(/\.json$/, "") + "-backstop.json";
const readSidecar = () => { try { return JSON.parse(readFileSync(SIDECAR, "utf8")); } catch { return {}; } };

function sh(cmd, argv, timeout = 8000) {
  try {
    return execFileSync(cmd, argv, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function gatewayStatus() {
  const here = dirname(fileURLToPath(import.meta.url));
  const out = process.platform === "win32"
    ? sh("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(here, "omniroute.ps1"), "status"], 20000)
    : sh("bash", [join(here, "omniroute.sh"), "status"]);
  return out || "down";
}

function directStatus(p) {
  if (p.via === "direct" && p.id === "nous") {
    return sh(join(homedir(), ".claude", "bin", "kun-free.sh"), ["--key"]) ? "direct-ok" : "needs-sign-in";
  }
  if (p.via === "opencode") {
    const auth = join(homedir(), ".local", "share", "opencode", "auth.json");
    try {
      const a = JSON.parse(readFileSync(auth, "utf8"));
      if (a.opencode) return "error"; // a stored Zen key overrides keyless; expired keys block it
    } catch {}
    return sh("opencode", ["--version"]) ? "direct-ok" : "direct-down";
  }
  if (p.via === "agy") {
    const r = spawnSync("bash", ["-lc", "agy --dangerously-skip-permissions -p 'reply OK' </dev/null"], { encoding: "utf8", timeout: 60000 });
    const s = `${r.stdout || ""}${r.stderr || ""}`;
    if (r.error || !s.trim()) return "direct-down";
    return /not eligible|verify your account/i.test(s) ? "needs-sign-in" : "direct-ok";
  }
  if (p.via === "claude") return "direct-ok";
  return "direct-down";
}

function quotaFrom(u) {
  if (!u || typeof u !== "object") return null;
  const q = u.quota || u.usage || u.limits;
  if (!q || typeof q !== "object") return null;
  const pick = (k) => (typeof q[k] === "number" ? q[k] : undefined);
  const out = { used: pick("used"), limit: pick("limit"), remaining: pick("remaining"), unit: q.unit, resets_at: q.resetsAt || q.resets_at };
  return Object.values(out).some((v) => v !== undefined) ? out : null;
}

function readPrev() {
  try {
    return JSON.parse(readFileSync(STATE, "utf8"));
  } catch {
    return {};
  }
}

async function main() {
  const cat = catalog();
  const prev = readPrev();
  const now = Date.now();
  const gateway = await settledStatus(gatewayStatus);
  let conns = [];
  let stats = [];
  let avail = [];
  if (gateway === "ok") {
    conns = (await connections()) || [];
    stats = (await api("GET", "/api/provider-stats").catch(() => ({ providers: [] }))).providers || [];
    avail = (await api("GET", "/api/usage/availability").catch(() => ({ connections: [] }))).connections || [];
  }

  const rep = await report(cat, { now });
  let limits = { ok: false, error: "gateway down" };
  if (gateway === "ok") limits = await applyLimits({ cat, conns }).catch((e) => ({ ok: false, error: String(e.message || e).slice(0, 200) }));
  const daily = gateway === "ok" && dueDaily(prev.daily_at, now);
  let candidates = prev.candidates || [];
  if (daily) candidates = await fetchCandidates(cat);

  const providers = [];
  for (const p of cat.providers) {
    const row = { id: p.id, name: p.name, tier: p.tier, via: p.via, enabled: !!p.enabled };
    if (!p.enabled) {
      row.status = "off";
    } else if (p.via !== "omniroute") {
      row.status = directStatus(p);
    } else {
      if (p.key_from === "hermes") await connect(p.id).catch(() => {}); // the one-hour key, refreshed
      let c = conns.find?.((x) => x.name === `kun-${p.id}`);
      if (!c) {
        row.status = (p.keychain && keychain(p.keychain)) || p.key_from ? "error" : "needs-key";
        if (row.status === "error") row.note = "key in Keychain but not connected — run: node omni.mjs connect " + p.id;
      } else {
        row.connection = c.id;
        const a = avail.find((x) => x.id === c.id);
        const blocked = a?.account?.blockers?.length > 0 || a?.account?.usable === false;
        const s = stats.find((x) => x.provider === p.name || x.provider?.toLowerCase().includes(p.omniroute.split("-")[0]));
        if (s) {
          row.requests = s.totalRequests;
          row.tokens_in = s.totalTokensIn;
          row.tokens_out = s.totalTokensOut;
          row.success_pct = s.totalRequests ? Math.round((100 * s.successfulRequests) / s.totalRequests) : null;
          row.avg_ms = s.avgLatencyMs;
        }
        const u = await api("GET", `/api/usage/${encodeURIComponent(c.id)}`).catch(() => null);
        row.quota = row.quota || quotaFrom(u);
        if (u?.message) row.note = u.message;
        let active = c.isActive ?? c.active ?? true;
        const until = c.rateLimitedUntil && Date.parse(c.rateLimitedUntil) > Date.now() ? c.rateLimitedUntil : null;
        if (until && /^4(04|10)/.test(String(c.errorCode || ""))) {
          // a dead MODEL locked the whole account — unlock and say which model to drop from roles
          await unlock(c.id).catch(() => {});
          row.note = `unlocked after ${c.errorCode} (${c.lastError || "model gone"}) — drop that model from providers.json roles`;
        } else if (until) {
          row.quota = { ...(row.quota || {}), remaining: 0, resets_at: until };
        }
        // our own limit (limits.mjs) is the figure the gateway enforces: show it, not OmniRoute's guess
        const lim = limitsFor(p, { local: "k", support: "k" });
        if (lim && rep.ok) {
          const d = lim.dimensions[0];
          const used = usedToday(rep.usage, p.omniroute, d.unit, now);
          const held = row.quota?.remaining === 0 ? row.quota : null;
          row.quota = { used, limit: d.limit, remaining: Math.max(0, d.limit - used), unit: d.unit, resets_at: nextUtcMidnight(now), ...(held ? { remaining: 0, resets_at: held.resets_at } : {}) };
        }
        row.status = !active ? "error" : blocked ? "exhausted" : row.quota?.remaining === 0 ? "exhausted" : "connected";
        if (gateway === "ok" && daily) await api("POST", `/api/providers/${encodeURIComponent(c.id)}/sync-models`, {}).catch(() => {});

        // the neuron backstop: switch Cloudflare off near the free allowance, back on after 00:00 UTC
        const stop = Number(process.env.KUN_POOL_STOP_NEURONS) || p.limits?.stop_neurons;
        if (p.neurons_per_m && stop && rep.cloudflare?.provider === p.omniroute) {
          const step = backstopStep({ now, neurons: rep.cloudflare.neurons_today, stop, active, record: (prev.providers || []).find((r) => r.id === p.id)?.backstop || readSidecar()[p.id] || null });
          let failed = false;
          if (step.action) {
            await api("PUT", `/api/providers/${encodeURIComponent(c.id)}`, { isActive: step.action === "on" }).catch((e) => {
              failed = true;
              row.note = `backstop could not switch ${step.action}: ${String(e.message || e).slice(0, 120)}`;
            });
          }
          // a failed switch changes nothing: keep the old record (off failed → none, on failed → retry next run)
          const record = failed ? (step.action === "on" ? (prev.providers || []).find((r) => r.id === p.id)?.backstop : null) : step.record;
          if (step.action === "on" && !failed) {
            active = true;
            row.status = blocked ? "exhausted" : row.quota?.remaining === 0 ? "exhausted" : "connected";
          }
          if (step.action === "off" && !failed) active = false;
          if (record) row.backstop = record;
          { const side = readSidecar(); if (record) side[p.id] = record; else delete side[p.id]; try { writeFileSync(SIDECAR, JSON.stringify(side, null, 2) + "\n"); } catch {} }
          if (record && !record.overridden && !active && !failed) {
            row.status = "exhausted";
            row.note = `switched off by harvest at ${record.switched_off_at} (${record.neurons} neurons) until ${record.until}`;
          }
          row.neurons_today = rep.cloudflare.neurons_today;
          row.neurons_stop = stop;
        }
      }
      if (rep.ok) {
        // models with traffic in the last 7 days, plus the catalog's role models (zeros)
        const mine = [...rep.models.values()].filter((m) => m.provider === p.omniroute);
        const roles = new Set(Object.values(p.roles || {}).flat());
        const zero = { requests: 0, served: 0, refused: 0, ttft_ms: null };
        for (const id of roles) if (!mine.some((m) => m.model === id)) mine.push({ model: id, d1: zero, d7: zero });
        row.models = mine.sort((a, b) => b.d7.requests - a.d7.requests || a.model.localeCompare(b.model)).map((m) => ({ id: m.model, d1: m.d1, d7: m.d7 }));
        row.dead = rep.dead.filter((k) => k.startsWith(`${p.omniroute}/`)).map((k) => k.slice(p.omniroute.length + 1));
        const live = [...roles].filter((m) => !row.dead.includes(m));
        if (roles.size && !live.length && row.status !== "needs-key") {
          row.status = "error";
          row.note = `every role model is dead: ${[...roles].join(", ")}`;
        }
        row.live_models = live.length;
        if (p.neurons_per_m && rep.cloudflare) row.cost_usd_today = rep.cloudflare.usd_today;
        else row.cost_usd_today = 0;
      }
    }
    providers.push(row);
  }

  const free = (r) => r.enabled && ["keyless", "free", "free-capped"].includes(r.tier);
  const pool_ready = providers.some((r) => free(r) && r.via === "omniroute" && r.status === "connected" && r.live_models !== 0 && r.quota?.remaining !== 0);

  const combos = {};
  const have = await api("GET", "/api/combos").catch(() => null);
  const list = have?.combos || have?.data || (Array.isArray(have) ? have : []);
  for (const name of Object.keys(cat.combos || {}).filter((n) => !n.startsWith("$"))) {
    const c = list.find?.((x) => x.name === name);
    const members = (c?.models || []).map((m) => (typeof m === "string" ? m : m.model || m.id)).filter(Boolean);
    combos[name] = { members, ready: members.length > 0 };
  }

  const totals = {
    requests: providers.reduce((n, r) => n + (r.requests || 0), 0),
    tokens: providers.reduce((n, r) => n + (r.tokens_in || 0) + (r.tokens_out || 0), 0),
    cost_usd: rep.cloudflare?.usd_30d ?? null, // the Cloudflare estimate, last 30 days; null when the log is unreadable
    cost_usd_today: rep.cloudflare?.usd_today ?? null,
  };
  const state = {
    version: 1,
    updated: new Date(now).toISOString(),
    gateway: { status: gateway, url: cat.gateway.url },
    pool_ready,
    providers,
    combos,
    totals,
    candidates,
    daily_at: daily ? new Date(now).toISOString() : prev.daily_at || null,
    limits,
  };
  mkdirSync(join(homedir(), ".claude", "state"), { recursive: true });
  writeFileSync(STATE, JSON.stringify(state, null, 2) + "\n");

  if (args.has("--quiet")) return;
  if (args.has("--json")) return console.log(JSON.stringify(state, null, 2));
  console.log(`gateway ${gateway} · pool ${pool_ready ? "ready" : "NOT ready"} · ${totals.requests} requests · ${totals.tokens} tokens`);
  for (const r of providers) {
    const q = r.quota ? ` · ${r.quota.remaining ?? "?"}/${r.quota.limit ?? "?"} ${r.quota.unit || ""}` : "";
    const use = r.requests != null ? ` · ${r.requests} req ${r.success_pct ?? "-"}% ok` : "";
    console.log(`${r.status.padEnd(14)} ${r.id.padEnd(16)} ${r.tier.padEnd(12)}${use}${q}`);
  }
  for (const [n, c] of Object.entries(combos)) console.log(`combo ${n.padEnd(12)} ${c.ready ? c.members.join(" → ") : "(empty)"}`);
}

main().catch((e) => {
  console.error(`harvest: ${e.message || e}`);
  process.exit(1);
});
