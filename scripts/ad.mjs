#!/usr/bin/env node
// ad — the CLI of kun's paid-post (boost) door. A thin client of /api/machine/social/ads, so an ad made here
// shows in the Kun app's Ads tab and as the AD marker in the queue.
//
//   node scripts/ad.mjs list [--brand balqalam]          every ad: state, spent/budget, days, reach, plays, end
//   node scripts/ad.mjs numbers [--brand balqalam]       the same, numbers only
//   node scripts/ad.mjs posts [--brand balqalam]         queue posts that can be boosted, with variant id + existing ad
//   node scripts/ad.mjs add <variantId> --usd 6 --days 3 boost a post (creates the ad, planned)
//   node scripts/ad.mjs on <id> | off <id>               enable / pause an ad
//   node scripts/ad.mjs budget <id> --usd N --days N     change budget and length
//   node scripts/ad.mjs remove <id> [--yes]              delete an ad (asks y/N unless --yes)
//
// Every command takes --json. Bounds are checked here first (whole dollars, 1..30 days, dollars >= days, <= 50) and
// kun's own refusal sentence is printed as it comes. Base URL: KUN_API (default https://kun.databayt.org).
// Token: KUN_MACHINE_TOKEN, else the keychain (service org.databayt.kun.machine, account <login>/KUN_MACHINE_TOKEN).
// Exit codes: 0 ok · 1 refused by kun or a network failure · 2 bad usage / bounds · 3 no token · 4 route not found.
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const LIMITS = { minDailyDollars: 1, maxTotalDollars: 50, maxDays: 30 };
const BOOL = new Set(["json", "yes", "help"]);

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.code = 2;
  }
}

/** argv -> { cmd, args, opts }. `--k v`, `--k=v`; booleans listed in BOOL take no value. */
export function parseArgs(argv) {
  const args = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") opts.help = true;
    else if (a.startsWith("--")) {
      const [k, inline] = a.slice(2).split(/=(.*)/s);
      if (BOOL.has(k)) opts[k] = inline === undefined ? true : inline !== "false";
      else if (inline !== undefined) opts[k] = inline;
      else {
        const v = argv[i + 1];
        if (v === undefined || v.startsWith("--")) throw new UsageError(`--${k} needs a value`);
        opts[k] = v;
        i++;
      }
    } else args.push(a);
  }
  return { cmd: args[0], args: args.slice(1), opts };
}

/** Whole number inside [min, max], or a UsageError naming the field. */
function whole(raw, name, min, max) {
  if (raw === undefined || raw === "") throw new UsageError(`--${name} is required`);
  if (!/^\d+$/.test(String(raw))) throw new UsageError(`--${name} must be a whole number (got "${raw}")`);
  const n = Number(raw);
  if (n < min || n > max) throw new UsageError(`--${name} must be between ${min} and ${max} (got ${n})`);
  return n;
}

/** The budget rules kun enforces: integer dollars, days 1..maxDays, dollars >= days, dollars <= max total. */
export function validateBudget(usd, days, limits = LIMITS) {
  const d = whole(days, "days", 1, limits.maxDays);
  const u = whole(usd, "usd", limits.minDailyDollars, limits.maxTotalDollars);
  if (u < d * limits.minDailyDollars) throw new UsageError(`--usd ${u} is below ${limits.minDailyDollars} dollar a day for ${d} days (need at least ${d * limits.minDailyDollars})`);
  return { dollars: u, days: d };
}

/** argv -> { method, path, body } for a write, or a read marker. Pure, so tests need no network. */
export function plan({ cmd, args, opts }) {
  const id = (what) => {
    if (!args[0]) throw new UsageError(`${cmd} needs ${what}`);
    return args[0];
  };
  const brand = opts.brand ? `?brand=${encodeURIComponent(opts.brand)}` : "";
  switch (cmd) {
    case "list":
    case "numbers":
      return { kind: "list", path: `/api/machine/social/ads${brand}` };
    case "posts":
      return { kind: "posts", path: "/api/machine/social/queue?all=1", brand: opts.brand };
    case "add": {
      const variantId = id("a variant id (see `ad posts`)");
      return { kind: "write", method: "POST", path: "/api/machine/social/ads", body: { op: "add", variantId, ...validateBudget(opts.usd, opts.days) } };
    }
    case "on":
      return { kind: "write", method: "POST", path: "/api/machine/social/ads", body: { op: "enable", id: id("an ad id") } };
    case "off":
      return { kind: "write", method: "POST", path: "/api/machine/social/ads", body: { op: "disable", id: id("an ad id") } };
    case "budget":
      return { kind: "write", method: "POST", path: "/api/machine/social/ads", body: { op: "budget", id: id("an ad id"), ...validateBudget(opts.usd, opts.days) } };
    case "remove":
      return { kind: "write", method: "POST", path: "/api/machine/social/ads", body: { op: "remove", id: id("an ad id") }, confirm: true };
    default:
      throw new UsageError(cmd ? `unknown command "${cmd}"` : "no command given");
  }
}

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** One call to kun. Throws ApiError carrying kun's own `error` sentence when it has one. */
export async function call({ api, token, method = "GET", path, body, fetchImpl = fetch }) {
  let res;
  try {
    res = await fetchImpl(`${api}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    throw new ApiError(`cannot reach ${api}: ${e.message}`, 0, 1);
  }
  let data = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (res.status === 404 && !data?.error) throw new ApiError(`${path.split("?")[0]} not found on ${api} (not deployed yet?)`, 404, 4);
  if (!res.ok || data?.ok === false) {
    throw new ApiError(data?.error || data?.message || `HTTP ${res.status}`, res.status, res.status === 401 || res.status === 403 ? 3 : 1);
  }
  return data ?? {};
}

export function token(env = process.env, login = env.KUN_LOGIN || "abdout") {
  const e = (env.KUN_MACHINE_TOKEN || "").trim();
  if (e) return e;
  try {
    return execFileSync("/usr/bin/security", ["find-generic-password", "-s", "org.databayt.kun.machine", "-a", `${login}/KUN_MACHINE_TOKEN`, "-w"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

const cut = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const day = (iso) => (iso ? String(iso).slice(0, 10) : "-");
const money = (n) => (n == null ? "-" : `$${Number(n) % 1 ? Number(n).toFixed(2) : Number(n)}`);
const table = (head, rows) => {
  const all = [head, ...rows];
  const w = head.map((_, i) => Math.max(...all.map((r) => [...String(r[i])].length)));
  return all.map((r) => r.map((c, i) => String(c) + " ".repeat(w[i] - [...String(c)].length)).join("  ").trimEnd()).join("\n");
};

export function renderAds(data, { numbers = false } = {}) {
  const ads = data.ads ?? [];
  if (!ads.length) return "no ads";
  const head = ["id", "state", "spent/budget", "days", "reach", "plays", "ends", ...(numbers ? [] : ["text"])];
  const rows = ads.map((a) => [a.id, a.state, `${money(a.spent ?? 0)}/${money(a.dollars)}`, a.days, a.reach ?? "-", a.plays ?? "-", day(a.endAt), ...(numbers ? [] : [cut(a.text, 40)])]);
  const tot = ads.reduce((s, a) => s + Number(a.spent ?? 0), 0);
  return `${table(head, rows)}\n${ads.length} ad(s), ${money(tot)} spent`;
}

export function renderPosts(rows, ads, brand) {
  const byVariant = new Map((ads ?? []).map((a) => [a.variantId, a]));
  const eligible = (rows ?? []).filter((r) => r.adEligible && (!brand || r.brand === brand));
  if (!eligible.length) return "no posts can be boosted";
  return table(
    ["variant", "brand", "channel", "when", "ad", "text"],
    eligible.map((r) => {
      const ad = byVariant.get(r.id) ?? (r.ad ? { id: r.ad.id ?? r.ad, state: r.ad.state } : null);
      return [r.id, r.brand, r.channel, day(r.when), ad ? `${ad.id} (${ad.state ?? "?"})` : "none", cut(r.text, 40)];
    }),
  );
}

async function confirm(q) {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const a = await new Promise((r) => rl.question(`${q} [y/N] `, r));
  rl.close();
  return /^y(es)?$/i.test(a.trim());
}

const HELP = `ad — boost a post, switch it on and off, read the numbers (kun#422)

  ad list [--brand b]            ad numbers [--brand b]       ad posts [--brand b]
  ad add <variantId> --usd N --days N      ad budget <id> --usd N --days N
  ad on <id>   ad off <id>   ad remove <id> [--yes]
  --json on any command. Whole dollars, 1-30 days, at least $1 a day, at most $${LIMITS.maxTotalDollars} an ad.
  KUN_API overrides https://kun.databayt.org; token: KUN_MACHINE_TOKEN or the keychain.`;

export async function run(argv, { env = process.env, fetchImpl = fetch, out = (s) => console.log(s), err = (s) => console.error(s), ask = confirm } = {}) {
  let parsed;
  try {
    parsed = parseArgs(argv);
    if (parsed.opts.help || !parsed.cmd || parsed.cmd === "help") {
      out(HELP);
      return parsed.cmd || parsed.opts.help ? 0 : 2;
    }
    const p = plan(parsed);
    const { opts } = parsed;
    const api = (env.KUN_API || "https://kun.databayt.org").replace(/\/+$/, "");
    const tok = token(env);
    if (!tok) {
      err("ad: no machine token (set KUN_MACHINE_TOKEN or store it in the keychain: org.databayt.kun.machine / <login>/KUN_MACHINE_TOKEN)");
      return 3;
    }
    const send = (path, method, body) => call({ api, token: tok, method, path, body, fetchImpl });
    const emit = (data, text) => out(opts.json ? JSON.stringify(data, null, 2) : text);

    if (p.kind === "list") {
      const data = await send(p.path);
      emit(data, renderAds(data, { numbers: parsed.cmd === "numbers" }));
    } else if (p.kind === "posts") {
      const [q, a] = await Promise.all([send(p.path), send(`/api/machine/social/ads${p.brand ? `?brand=${encodeURIComponent(p.brand)}` : ""}`).catch(() => ({ ads: [] }))]);
      const rows = q.variants ?? q.posts ?? q.rows ?? [];
      emit({ ok: true, posts: rows.filter((r) => r.adEligible), ads: a.ads ?? [] }, renderPosts(rows, a.ads, p.brand));
    } else {
      if (p.confirm && !opts.yes && !opts.json && !(await ask(`remove ad ${p.body.id}?`))) {
        err("ad: not removed");
        return 1;
      }
      if (p.confirm && !opts.yes && opts.json) throw new UsageError("remove with --json needs --yes");
      const data = await send(p.path, p.method, p.body);
      const ad = data.ad;
      emit(data, ad ? renderAds({ ads: [ad] }) : `ok: ${p.body.op}`);
    }
    return 0;
  } catch (e) {
    const json = parsed?.opts?.json;
    if (json) err(JSON.stringify({ ok: false, error: e.message }));
    else err(`ad: ${e.message}`);
    return e.code === 1 || e.code === 3 || e.code === 4 || e.code === 2 ? e.code : 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  run(process.argv.slice(2)).then((c) => process.exit(c));
}
