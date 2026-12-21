#!/usr/bin/env node
// Mac side of the Sales screen for teammates: pushes the local sales state to kun and applies the approvals teammates recorded there.
//
//   node scripts/machine/sales-sync.mjs [--dry-run] [--login <login>] [--api <url>]
//
// 1. GET  /api/machine/sales/approve  → pending {wave, by, at}; each runs
//    `pnpm --dir <hogwarts> exec tsx scripts/funnel/next-wave.ts --approve <wave> --by <by>` (no shell, pnpm 10 first on PATH),
//    then DELETE /api/machine/sales/approve {wave}. A failed approval stays pending (printed, retried next run); one the
//    proposal file already shows as approved is cleared.
// 2. POST /api/machine/sales/state    → ~/.claude/state/sales/today.json, the newest <hogwarts>/scripts/crm/.data/waves/*.proposal.json,
//    .data/sales-metrics.json, scripts/funnel/templates/variants.json, and the jobs/funding/waves/*.proposal.json that waits for a yes (else the newest) as `funding` (a missing or broken file is sent as null).
//    `out` (what goes out today: the output of `tsx scripts/funnel/out-today.ts --json` in hogwarts, ids and counts only) rides in the same
//    push; it runs with a 60 s timeout, and a failure, a timeout or output that is not one JSON object sends `out: null` and never fails the push.
//    Approvals run first, so the state pushed already shows them.
// 3. Team jobs (kun#299), after the approvals: GET /api/machine/sales/jobs?pending=1 → requests {id, key, verb, by, at}. Each is
//    re-checked here (key in any department's settings.json `jobs`, verb run|pause|resume, younger than 1 hour; the rest are dropped),
//    DELETEd FIRST (a crash must never run one twice), then `node .claude/scripts/jobs.mjs <verb> <key> --json` runs with no shell.
//    sales-sync never runs itself from a request: that one is only cleared. Then PUT /api/machine/sales/jobs the states of the listed
//    jobs (key, state, paused, last_ok, next, actions, and `log` {path, at, lines}: the last 40 lines of `jobs.mjs log <key> --json`, masked by mask-log.mjs, for jobs whose actions include log) from `jobs.mjs list --json`. A jobs route that is not deployed yet is one clear
//    line, never a stop: the state push below still happens.
// Token: KUN_MACHINE_TOKEN, else the keychain (service org.databayt.kun.machine, account <login>/KUN_MACHINE_TOKEN). Needs engine rights.
// --dry-run reads, prints what it would send (sizes, waves) and writes nothing, anywhere.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { buildLog } from "./mask-log.mjs";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const DRY = flag("dry-run");
const login = opt("login") || process.env.KUN_LOGIN || "abdout";
const api = (opt("api") || process.env.KUN_API || "https://kun.databayt.org").replace(/\/+$/, "");
const home = homedir();
const hogwarts = (process.env.HOGWARTS_DIR || "").trim() || join(home, "hogwarts");
const data = join(hogwarts, "scripts/crm/.data");
const MAX_FILE = 8 * 1024 * 1024;
const OUT_TIMEOUT_MS = 60_000;
const validWave = (s) => typeof s === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(s) && !s.startsWith(".") && !s.includes("..");
const kunDir = join(import.meta.dirname, "../..");
const jobsMjs = join(kunDir, ".claude/scripts/jobs.mjs");
const VERBS = ["run", "pause", "resume"];
const REQUEST_TTL_MS = 60 * 60 * 1000;
/** The job keys teammates may request: the union of every department's settings.json `jobs`; one broken file allows nothing of its own and costs the others nothing. */
function allowedJobs() {
  const keys = new Set();
  let dirs = [];
  try {
    dirs = readdirSync(join(kunDir, "departments"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return keys;
  }
  for (const d of dirs) {
    try {
      const list = JSON.parse(readFileSync(join(kunDir, "departments", d, "settings.json"), "utf8")).jobs;
      for (const j of Array.isArray(list) ? list : []) if (typeof j?.key === "string" && j.key) keys.add(j.key);
    } catch {
      /* no settings.json, or a broken one */
    }
  }
  return keys;
}
const validLogin = (s) => typeof s === "string" && /^[a-z0-9][a-z0-9_-]{0,39}$/.test(s);

function token() {
  const env = (process.env.KUN_MACHINE_TOKEN || "").trim();
  if (env) return env;
  try {
    return execFileSync("/usr/bin/security", ["find-generic-password", "-s", "org.databayt.kun.machine", "-a", `${login}/KUN_MACHINE_TOKEN`, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/** A JSON object from a file, or null when it is absent, too big, or not an object. */
function readObject(path) {
  try {
    if (!statSync(path).isFile() || statSync(path).size > MAX_FILE) return null;
    const v = JSON.parse(readFileSync(path, "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** The schools of a wave ledger whose first message went out (as sales/rust.rs `sent_ids`; a queued card is not a message). */
function sentIds(wave) {
  const rows = readObject(join(data, "waves", `${wave}.json`))?.rows;
  return new Set(
    (Array.isArray(rows) ? rows : [])
      .filter((r) => r?.status === "sent" || (Array.isArray(r?.events) && r.events.some((e) => e?.kind === "sent" || e?.kind === "touch")))
      .map((r) => r.companyId),
  );
}

/** Every proposal, oldest first (by createdAt, then file name, as sales/rust.rs does), each row marked sent or not. */
function allWaves() {
  const dir = join(data, "waves");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".proposal.json"))
    .map((f) => ({ f, v: readObject(join(dir, f)) }))
    .filter((x) => x.v && validWave(x.v.wave))
    .sort((a, b) => `${a.v.createdAt ?? ""}${a.f}`.localeCompare(`${b.v.createdAt ?? ""}${b.f}`))
    .map(({ v }) => {
      const sent = sentIds(v.wave);
      return { ...v, rows: (Array.isArray(v.rows) ? v.rows : []).map((r) => ({ ...r, sent: sent.has(r?.companyId) })) };
    });
}

/** The funding batch to show (jobs/funding/waves/fN.proposal.json, local to the Mac): the oldest one still waiting for a yes, else the newest. Null when none. */
export function fundingWaveToShow(dir = process.env.FUNDING_WAVES_DIR || join(import.meta.dirname, "../../jobs/funding/waves")) {
  if (!existsSync(dir)) return null;
  const num = (f) => Number(f.slice(1).split(".")[0]);
  const all = readdirSync(dir)
    .filter((f) => /^f\d+\.proposal\.json$/.test(f))
    .sort((a, b) => num(a) - num(b))
    .map((f) => readObject(join(dir, f)))
    .filter(Boolean);
  return all.find((p) => !p.approved) ?? all.at(-1) ?? null;
}

/** `out` from the text of out-today.ts --json: one JSON object, else null (a log line before it, an array, an error: all null). */
export function parseOut(stdout) {
  try {
    const v = JSON.parse(String(stdout ?? "").trim());
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** What goes out today, from hogwarts (reads only; sends and writes nothing). `run` is injectable for a test. Null on any failure. */
export function readOut(run = spawnSync, dir = hogwarts) {
  try {
    const path = [join(home, ".cache/cf-build/pnpm10"), ...(process.env.PATH || "").split(":"), "/opt/homebrew/bin", "/usr/local/bin"].join(":");
    const r = run("pnpm", ["--dir", dir, "exec", "tsx", "scripts/funnel/out-today.ts", "--json"], {
      env: { ...process.env, PATH: path },
      encoding: "utf8",
      timeout: OUT_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (r.error || r.status !== 0) return null;
    return parseOut(r.stdout);
  } catch {
    return null;
  }
}

function readState() {
  const waves = allWaves();
  return {
    today: readObject(join(home, ".claude/state/sales/today.json")),
    // `wave` (the newest) stays for an app older than `waves`.
    wave: waves.at(-1) ?? null,
    waves: { list: waves },
    metrics: readObject(join(data, "sales-metrics.json")),
    variants: readObject(join(hogwarts, "scripts/funnel/templates/variants.json")),
    funding: fundingWaveToShow(),
    out: readOut(),
  };
}

// Imported by a test, this file must do nothing: no token lookup, no exit.
const isMain = !!process.argv[1] && import.meta.filename === realpathSync(process.argv[1]);
const tok = isMain ? token() : "";
if (isMain && !tok) {
  console.error(`sales-sync: no machine token (set KUN_MACHINE_TOKEN or store it in the keychain: org.databayt.kun.machine / ${login}/KUN_MACHINE_TOKEN)`);
  process.exit(2);
}

async function call(method, path, body) {
  const res = await fetch(`${api}${path}`, {
    method,
    headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}

function approveLocally(wave, by) {
  const path = [join(home, ".cache/cf-build/pnpm10"), ...(process.env.PATH || "").split(":"), "/opt/homebrew/bin", "/usr/local/bin"].join(":");
  const r = spawnSync("pnpm", ["--dir", hogwarts, "exec", "tsx", "scripts/funnel/next-wave.ts", "--approve", wave, "--by", by], {
    env: { ...process.env, PATH: path },
    encoding: "utf8",
    timeout: 120_000,
  });
  const line = (r.stderr || r.stdout || r.error?.message || "no output").trim().split("\n").filter(Boolean).pop() || "no output";
  return { ok: r.status === 0, line: line.slice(0, 300) };
}

/** jobs.mjs with no shell; the key is one argv entry, so it cannot become a command. */
function jobsCli(args, timeout = 120_000) {
  const r = spawnSync(process.execPath, [jobsMjs, ...args], { cwd: kunDir, encoding: "utf8", timeout, maxBuffer: 16 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout || "", line: (r.stderr || r.stdout || r.error?.message || "no output").trim().split("\n").filter(Boolean).pop()?.slice(0, 300) || "no output" };
}

/** The masked tail of one job's log (machine#138), or null when jobs.mjs has none; masking happens here, before anything leaves the Mac. */
function jobLog(key) {
  const r = jobsCli(["log", key, "--json"], 30_000);
  try {
    const j = JSON.parse(r.out);
    if (!j?.ok || !Array.isArray(j.lines)) return null;
    let at = "";
    try {
      at = statSync(j.path).mtime.toISOString();
    } catch {
      at = new Date().toISOString();
    }
    return buildLog({ path: j.path, lines: j.lines, at }, home);
  } catch {
    return null;
  }
}

async function teamJobs() {
  const allowed = allowedJobs();
  if (!allowed.size) {
    console.log("jobs: no department settings.json has a jobs list, nothing to do");
    return;
  }
  let requests = [];
  try {
    requests = (await call("GET", "/api/machine/sales/jobs?pending=1")).requests ?? [];
  } catch (e) {
    console.error(`jobs: could not read requests (is the jobs route deployed?): ${e instanceof Error ? e.message.replace(/ -> (\d+) [\s\S]*/, " -> $1").slice(0, 120) : e}`);
    process.exitCode = 1; // the state push still runs, but the run ledger must not read this as healthy
    return;
  }
  const seen = new Set();
  for (const r of [...requests].sort((a, b) => String(a.at).localeCompare(String(b.at)))) {
    const age = Date.now() - Date.parse(r.at);
    const ok = allowed.has(r.key) && VERBS.includes(r.verb) && typeof r.id === "string" && Number.isFinite(age) && age > -60_000 && age < REQUEST_TTL_MS;
    const dup = seen.has(`${r.key}\u0000${r.verb}`);
    seen.add(`${r.key}\u0000${r.verb}`);
    const self = r.key === "sales-sync";
    if (DRY) {
      console.log(`dry-run: would ${!ok || dup || self ? "clear" : r.verb} ${String(r.key).slice(0, 60)} (${ok ? "ok" : "dropped"}${dup ? ", duplicate" : ""})`);
      continue;
    }
    if (typeof r.id !== "string") continue;
    // First the DELETE: when it fails the request stays and nothing runs, so no crash can run it twice.
    try {
      await call("DELETE", "/api/machine/sales/jobs", { id: r.id });
    } catch (e) {
      console.error(`jobs: could not clear ${r.id}, skipped: ${e instanceof Error ? e.message.replace(/ -> (\d+) [\s\S]*/, " -> $1").slice(0, 120) : e}`);
      continue;
    }
    if (!ok || dup || self) {
      console.log(`jobs: cleared ${String(r.key).slice(0, 60)} ${r.verb} (${self ? "never runs itself" : dup ? "duplicate" : "not allowed or expired"})`);
      continue;
    }
    const res = jobsCli([r.verb, r.key, "--json"]);
    console.log(`jobs: ${r.verb} ${r.key} by ${r.by} -> ${res.ok ? "ok" : `failed: ${res.line}`}`);
  }
  const list = jobsCli(["list", "--json"]);
  let rows = [];
  try {
    rows = JSON.parse(list.out);
  } catch {
    console.error(`jobs: could not read the job list: ${list.line}`);
    process.exitCode = 1;
    return;
  }
  const states = (Array.isArray(rows) ? rows : [])
    .filter((j) => allowed.has(j.key))
    .map((j) => {
      const actions = Array.isArray(j.actions) ? j.actions : [];
      const state = { key: j.key, state: j.state ?? "unknown", paused: !!j.paused, last_ok: j.last_ok ?? null, next: j.next ?? null, actions };
      const log = actions.includes("log") ? jobLog(j.key) : null;
      return log ? { ...state, log } : state;
    });
  if (DRY) {
    console.log(`dry-run: would put ${states.length} job states (${states.filter((s) => s.log).length} with a masked log tail)`);
    return;
  }
  try {
    await call("PUT", "/api/machine/sales/jobs", { jobs: states });
    console.log(`jobs: pushed ${states.length} states`);
  } catch (e) {
    process.exitCode = 1;
    console.error(`jobs: could not push the states: ${e instanceof Error ? e.message.replace(/ -> (\d+) [\s\S]*/, " -> $1").slice(0, 120) : e}`);
  }
}

async function main() {
  let applied = 0;
  let failed = 0;
  const { approvals = [] } = await call("GET", "/api/machine/sales/approve");
  for (const a of approvals) {
    if (!validWave(a.wave) || !validLogin(a.by)) {
      console.error(`skip: malformed approval ${JSON.stringify(a).slice(0, 80)}`);
      continue;
    }
    const already = readObject(join(data, "waves", `${a.wave}.proposal.json`))?.approved?.by;
    if (DRY) {
      console.log(`dry-run: would ${already ? "clear (already approved)" : "approve"} ${a.wave} as ${a.by}`);
      continue;
    }
    if (!already) {
      const r = approveLocally(a.wave, a.by);
      if (!r.ok) {
        failed++;
        console.error(`approve ${a.wave} as ${a.by} failed, left pending: ${r.line}`);
        continue;
      }
      applied++;
      console.log(`approved ${a.wave} as ${a.by}`);
    }
    await call("DELETE", "/api/machine/sales/approve", { wave: a.wave });
  }
  await teamJobs();
  const state = readState();
  const summary = `today ${state.today?.rows?.length ?? "-"} rows, wave ${state.wave?.wave ?? "-"}, metrics ${state.metrics ? "yes" : "no"}, variants ${state.variants ? "yes" : "no"}, funding wave ${state.funding?.wave ?? "-"}, out ${state.out ? `${state.out.lanes?.length ?? 0} lanes` : "no"}, ${JSON.stringify(state).length} bytes`;
  if (DRY) {
    console.log(`dry-run: would push ${summary} to ${api}`);
    return;
  }
  const r = await call("POST", "/api/machine/sales/state", state);
  console.log(`pushed ${summary} at ${r.pushedAt}; approvals applied ${applied}, failed ${failed}`);
  if (failed) process.exitCode = 1;
}

if (isMain)
  main().catch((e) => {
    console.error(`sales-sync: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
