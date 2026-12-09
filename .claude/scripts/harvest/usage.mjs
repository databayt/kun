// usage.mjs — what the pool really did: OmniRoute's own request log, read once, read-only.
//
//   node usage.mjs        print the report (json) from ~/.omniroute/storage.sqlite
//
// Why: the gateway's per-provider counters hide which MODEL served, which was refused for quota,
// and what Cloudflare cost (it bills past 10,000 neurons a day, and the ledger said $0). The
// numbers come from two tables of the gateway's SQLite file: usage_history (one row per upstream
// call: tokens, success, ttft) and call_logs (the error text, which says why a model is gone).
// Read with node:sqlite (Node 24 — no sqlite3 CLI, so it runs on Windows too). The gateway is
// writing the same file, so the handle is read-only with a busy timeout; a missing or locked
// file gives null and never stops harvest.mjs. `connection-test` pings are left out.
// The pure functions (summarize, neuronsFor, cloudflareDays, deadModels) take plain rows so the
// tests need no database. An unpriced Cloudflare model is priced at the highest known rate,
// never at zero: a guess that is too high keeps us under the allowance, one too low bills us.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DAY = 86400e3;
export const dbPath = () => process.env.OMNIROUTE_DB || join(homedir(), ".omniroute", "storage.sqlite");

// A 404/410 only proves a model is gone when its text says so ("upstream error" does not).
// The provider's "use this slug instead" is never followed: it points at the paid version.
export const GONE = /free period (?:has )?ended|no longer (?:free|available|served|supported|offered)|unavailable for free|no provider serves|\b(?:deprecated|retired|decommissioned|discontinued)\b|model[^.]{0,80}(?:not found|does not exist)/i;

// ── the one DB read ──────────────────────────────────────────────────────────────────────────
// → { usage: [...], logs: [...] } or null (no file, locked, no node:sqlite).
export async function readRows({ path = dbPath(), now = Date.now(), days = 30 } = {}) {
  try {
    if (!existsSync(path)) return null;
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      const since = new Date(now - days * DAY).toISOString();
      // connection_id IS NOT NULL leaves out the class-level rows (provider "code" etc.)
      const usage = db
        .prepare(
          `SELECT provider, model, success, status, tokens_input, tokens_output, ttft_ms, timestamp
             FROM usage_history WHERE timestamp >= ? AND model <> 'connection-test' AND connection_id IS NOT NULL`,
        )
        .all(since)
        .map((r) => ({ ...r }));
      const logs = db
        .prepare(
          `SELECT provider, model, status, error_summary, timestamp FROM call_logs
            WHERE timestamp >= ? AND status IN (404, 410) AND model <> 'connection-test'`,
        )
        .all(since)
        .map((r) => ({ ...r }));
      return { usage, logs };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

// ── per provider/model, 24 h and 7 d ─────────────────────────────────────────────────────────
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.floor(s.length / 2)]);
};

function window(rows) {
  const ttft = rows.filter((r) => Number(r.success) === 1 && r.ttft_ms > 0).map((r) => r.ttft_ms);
  return {
    requests: rows.length,
    served: rows.filter((r) => Number(r.success) === 1).length,
    refused: rows.filter((r) => Number(r.status) === 429).length,
    ttft_ms: median(ttft),
  };
}

// → Map "provider/model" → { provider, model, d1, d7 }. d1 ⊂ d7 by timestamp.
export function summarize(rows, now = Date.now()) {
  const by = new Map();
  for (const r of rows) {
    const t = Date.parse(r.timestamp);
    if (!(t >= now - 7 * DAY)) continue;
    const k = `${r.provider}/${r.model}`;
    if (!by.has(k)) by.set(k, { provider: r.provider, model: r.model, rows: [] });
    by.get(k).rows.push({ ...r, t });
  }
  const out = new Map();
  for (const [k, g] of by) {
    out.set(k, { provider: g.provider, model: g.model, d1: window(g.rows.filter((r) => r.t >= now - DAY)), d7: window(g.rows) });
  }
  return out;
}

// ── Cloudflare neurons and dollars ───────────────────────────────────────────────────────────
// table: { "<model>": [neurons per million input tokens, per million output tokens] }
export function worstRate(table) {
  const v = Object.values(table || {}).filter((x) => Array.isArray(x));
  if (!v.length) return null;
  return [Math.max(...v.map((x) => x[0])), Math.max(...v.map((x) => x[1]))];
}

export function neuronsFor(model, tokensIn, tokensOut, table) {
  const rate = table?.[model] || worstRate(table);
  if (!rate) return null;
  return ((tokensIn || 0) * rate[0] + (tokensOut || 0) * rate[1]) / 1e6;
}

export const utcDay = (t) => new Date(t).toISOString().slice(0, 10);
export const nextUtcMidnight = (now = Date.now()) => new Date(Date.parse(utcDay(now)) + DAY).toISOString();

// → { "YYYY-MM-DD": neurons } over the rows of this provider (provider id as OmniRoute names it)
export function cloudflareDays(rows, table, provider = "cloudflare-ai") {
  const days = {};
  for (const r of rows) {
    if (r.provider !== provider) continue;
    const n = neuronsFor(r.model, r.tokens_input, r.tokens_output, table);
    if (n == null) return null;
    const d = String(r.timestamp).slice(0, 10);
    days[d] = (days[d] || 0) + n;
  }
  return days;
}

export const billedUsd = (neurons, usdPer1k, allowance = 10000) => (Math.max(0, neurons - allowance) / 1000) * usdPer1k;

// → { neurons_today, usd_today, usd_30d, days }. The allowance is per UTC day.
export function cloudflareCost(rows, cf, now = Date.now(), provider = "cloudflare-ai") {
  const days = cloudflareDays(rows, cf?.neurons_per_m, provider);
  if (!days || !cf) return { neurons_today: null, usd_today: null, usd_30d: null, days: {} };
  const rate = cf.usd_per_1k_neurons ?? 0.011;
  const allow = cf.limits?.neurons_day ?? 10000;
  const today = utcDay(now);
  let usd30 = 0;
  for (const [d, n] of Object.entries(days)) if (Date.parse(d) >= now - 30 * DAY) usd30 += billedUsd(n, rate, allow);
  const n = days[today] || 0;
  return { neurons_today: Math.round(n), usd_today: +billedUsd(n, rate, allow).toFixed(4), usd_30d: +usd30.toFixed(2), days };
}

// What a provider spent in the current UTC day, in the unit of its limit ("requests" counts served
// calls, "tokens" input + output) — the figure the gateway's daily pool is measured against.
export function usedToday(rows, provider, unit, now = Date.now()) {
  const day = utcDay(now);
  let n = 0;
  for (const r of rows) {
    if (r.provider !== provider || String(r.timestamp).slice(0, 10) !== day) continue;
    n += unit === "tokens" ? (r.tokens_input || 0) + (r.tokens_output || 0) : Number(r.success) === 1 ? 1 : 0;
  }
  return n;
}

// ── dead models ──────────────────────────────────────────────────────────────────────────────
// Dead = the latest gone-text 404/410 for the model is newer than its last success. Evidence
// older than `lookbackMs` is ignored, so a model we dropped gets one new try after two weeks.
export function deadModels(logs, usage, now = Date.now(), lookbackMs = 14 * DAY) {
  const gone = new Map();
  for (const l of logs) {
    if (![404, 410].includes(Number(l.status)) || !GONE.test(String(l.error_summary || ""))) continue;
    const t = Date.parse(l.timestamp);
    if (!(t >= now - lookbackMs)) continue;
    const k = `${l.provider}/${l.model}`;
    if (!(gone.get(k) >= t)) gone.set(k, t);
  }
  const ok = new Map();
  for (const r of usage) {
    if (Number(r.success) !== 1) continue;
    const t = Date.parse(r.timestamp);
    const k = `${r.provider}/${r.model}`;
    if (!(ok.get(k) >= t)) ok.set(k, t);
  }
  return [...gone].filter(([k, t]) => !(ok.get(k) >= t)).map(([k]) => k).sort();
}

// ── everything harvest needs, nulls when the log is unreadable ───────────────────────────────
export async function report(cat, { now = Date.now(), path } = {}) {
  const data = await readRows({ path, now });
  if (!data) return { ok: false, models: new Map(), dead: [], cloudflare: null, usage: [] };
  const cf = cat?.providers?.find((p) => p.neurons_per_m);
  return {
    ok: true,
    models: summarize(data.usage, now),
    dead: deadModels(data.logs, data.usage, now),
    cloudflare: cf ? { provider: cf.omniroute, ...cloudflareCost(data.usage, cf, now, cf.omniroute) } : null,
    usage: data.usage,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { catalog } = await import("./omni.mjs");
  const r = await report(catalog());
  console.log(JSON.stringify({ ok: r.ok, dead: r.dead, cloudflare: r.cloudflare && { ...r.cloudflare, days: undefined }, models: Object.fromEntries(r.models) }, null, 2));
}
