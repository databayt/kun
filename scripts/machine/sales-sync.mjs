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
//    .data/sales-metrics.json, scripts/funnel/templates/variants.json, and the newest jobs/funding/waves/*.proposal.json as `funding` (a missing or broken file is sent as null).
//    Approvals run first, so the state pushed already shows them.
// Token: KUN_MACHINE_TOKEN, else the keychain (service org.databayt.kun.machine, account <login>/KUN_MACHINE_TOKEN). Needs engine rights.
// --dry-run reads, prints what it would send (sizes, waves) and writes nothing, anywhere.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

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
const validWave = (s) => typeof s === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(s) && !s.startsWith(".") && !s.includes("..");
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

/** The newest proposal: by createdAt, then file name (as sales/rust.rs does). */
function newestWave() {
  const dir = join(data, "waves");
  if (!existsSync(dir)) return null;
  const found = readdirSync(dir)
    .filter((f) => f.endsWith(".proposal.json"))
    .map((f) => ({ f, v: readObject(join(dir, f)) }))
    .filter((x) => x.v && validWave(x.v.wave))
    .sort((a, b) => `${a.v.createdAt ?? ""}${a.f}`.localeCompare(`${b.v.createdAt ?? ""}${b.f}`));
  return found.length ? found[found.length - 1].v : null;
}

/** The newest funding wave proposal (jobs/funding/waves/fN.proposal.json, local to the Mac), or null. */
function newestFundingWave() {
  const dir = join(process.env.FUNDING_WAVES_DIR || join(import.meta.dirname, "../../jobs/funding/waves"));
  if (!existsSync(dir)) return null;
  const found = readdirSync(dir)
    .filter((f) => f.endsWith(".proposal.json"))
    .map((f) => ({ f, v: readObject(join(dir, f)) }))
    .filter((x) => x.v && validWave(x.v.wave))
    .sort((a, b) => `${a.v.createdAt ?? ""}${a.f}`.localeCompare(`${b.v.createdAt ?? ""}${b.f}`));
  return found.length ? found[found.length - 1].v : null;
}

function readState() {
  return {
    today: readObject(join(home, ".claude/state/sales/today.json")),
    wave: newestWave(),
    metrics: readObject(join(data, "sales-metrics.json")),
    variants: readObject(join(hogwarts, "scripts/funnel/templates/variants.json")),
    funding: newestFundingWave(),
  };
}

const tok = token();
if (!tok) {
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
  const state = readState();
  const summary = `today ${state.today?.rows?.length ?? "-"} rows, wave ${state.wave?.wave ?? "-"}, metrics ${state.metrics ? "yes" : "no"}, variants ${state.variants ? "yes" : "no"}, funding wave ${state.funding?.wave ?? "-"}, ${JSON.stringify(state).length} bytes`;
  if (DRY) {
    console.log(`dry-run: would push ${summary} to ${api}`);
    return;
  }
  const r = await call("POST", "/api/machine/sales/state", state);
  console.log(`pushed ${summary} at ${r.pushedAt}; approvals applied ${applied}, failed ${failed}`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`sales-sync: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
