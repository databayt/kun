// lib.mjs — what fix.mjs and ship.mjs share. The loop runs on many machines, so its config, its pause, who holds a report and
// how far each fix is live in the report service; the files here are this machine's copy. One lock keeps two runs on this
// machine apart, a claim keeps two machines apart.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HOME = os.homedir();
export const KUN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const STATE = process.env.REPORTS_STATE || path.join(HOME, ".claude/state/reports");
export const CACHE = path.join(HOME, ".cache/reports");
export const MARKER = "<!-- kun:judge -->";
const SERVICE = process.env.REPORT_SERVICE_URL || "https://report.databayt.org";

const DEFAULTS = { enabled: false, fix_repos: [], fence_paths: [], max_files: 5, max_lines: 150, ship: { enabled: false, max_fixes: 3, min_free_gb: 20 } };
export const fileConfig = () => JSON.parse(fs.readFileSync(path.join(KUN, ".claude/reports.json"), "utf8"));

let shared = null; // GET /v1/loop, read once at the start and again before each report
/** Reads what the machines share. It throws when the service cannot be read: then nothing is fixed and nothing ships. */
export async function refresh() {
  shared = await (await service("/v1/loop")).json();
  return shared;
}
/** The published config. A dry run with no service falls back to the file. */
export const config = () => ({ ...DEFAULTS, ...(shared?.config ?? fileConfig()) });
/** Who this machine is, in claims and on the board. */
let login = process.env.KUN_MACHINE_LOGIN;
export const me = () => (login ||= sh("gh", ["api", "user", "-q", ".login"]));

/** An issue older than the cutoff is out. No cutoff means nothing is in. */
export const inScope = (createdAt, since) => Date.parse(createdAt) >= Date.parse(since ?? "");

export const repoDir = (repo) => path.join(HOME, repo);

// ---- the state files ---------------------------------------------------------------------------------------

const read = (f) => {
  try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; }
};
function write(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1));
  fs.renameSync(tmp, f); // the app reads these while we write
}

const workFile = (repo, n) => path.join(STATE, "work", `${repo}-${n}.json`);
export const readWork = (repo, n) => read(workFile(repo, n));
const SHARED = ["ref", "stage", "why", "title", "summary", "tries", "nights", "files", "test", "commit", "startedAt"];
const cut = (v, n) => (typeof v === "string" ? v.slice(0, n) : v);
/** Saved here, and sent to the board every machine draws. A board that missed an update is not a reason to stop. */
export async function setWork(repo, n, patch) {
  const now = new Date().toISOString();
  const v = { repo, number: n, startedAt: now, ...readWork(repo, n), ...patch, updatedAt: now };
  write(workFile(repo, n), v);
  const body = { repo, number: n, by: me() };
  for (const k of SHARED) if (k in v) body[k] = v[k];
  Object.assign(body, { why: cut(body.why, 500), title: cut(body.title, 300) });
  if (patch.diff) { try { body.diffText = fs.readFileSync(patch.diff, "utf8").slice(0, 60_000); } catch { /* shown without it */ } }
  for (let i = 0; ; i++) {
    try { await service("/v1/loop/work", body); return v; } catch (e) {
      // the shipper on another machine finds a fix only here, so that one word must arrive
      if (i >= (v.stage === "tonight" ? 5 : 1)) { if (v.stage === "tonight") throw e; console.error(`the board missed an update: ${e.message}`); return v; }
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
}
/** A fix's state: the newest of what the service and this machine say. */
export function stateOf(repo, n) {
  const here = readWork(repo, n), there = (shared?.work ?? []).find((w) => w.repo === repo && w.number === n) ?? null;
  return !here || (there && there.updatedAt >= here.updatedAt) ? there : here;
}
export const allWork = () => shared?.work ?? [];

export const paused = () => shared?.paused ?? null;
/** The loop's own brake, on every machine. Only a person releases it, in the app. Kept here too, for the day the service is down. */
export async function pause(why) {
  write(path.join(STATE, "paused.json"), { by: "auto", why, at: new Date().toISOString() });
  for (let i = 0; i < 5; i++) {
    try { await service("/v1/loop/pause", { on: true, by: "auto", why: why.slice(0, 300) }); fs.rmSync(path.join(STATE, "paused.json"), { force: true }); return; } catch { await new Promise((r) => setTimeout(r, 3000)); }
  }
  notify("Kun: the loop could not be paused everywhere", why.slice(0, 150));
}
/** A pause that never reached the service is sent again; until it has, this machine stays paused. */
export async function unsentPause() {
  const p = read(path.join(STATE, "paused.json"));
  if (p?.by === "auto") await pause(p.why);
  return read(path.join(STATE, "paused.json"));
}

/** Asks for a report (or the release). false = another machine has it. */
export async function claim(key, ttl = 3600) {
  const r = await fetch(`${BASE()}${API()}claims`, { method: "POST", headers: headers(), body: JSON.stringify({ key, by: me(), ttl }), signal: AbortSignal.timeout(20_000) });
  if (r.status === 409) return false;
  if (!r.ok) throw new Error(`report service ${r.status} on claims`);
  return true;
}
export const release = (key) => service("/v1/claims/release", { key, by: me() }).catch(() => null);

/** One holder per name. A lock whose process is gone is taken over. */
export function lock(name) {
  const f = path.join(STATE, `${name}.lock`);
  fs.mkdirSync(STATE, { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(f, String(process.pid), { flag: "wx" });
      process.on("exit", () => fs.rmSync(f, { force: true }));
      return true;
    } catch {
      try {
        process.kill(Number(fs.readFileSync(f, "utf8").trim()), 0);
        return false;
      } catch { fs.rmSync(f, { force: true }); }
    }
  }
  return false;
}

// ---- other programs ----------------------------------------------------------------------------------------

export const sh = (cmd, args, opt = {}) => execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, ...opt }).trim();
export function tryRun(cmd, args, opt = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, ...opt });
  return { ok: r.status === 0, code: r.status, stdout: r.stdout ?? "", out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}
export const gh = (...args) => sh("gh", args);
const at = (repo) => ["--repo", `databayt/${repo}`];
export const comment = (repo, n, body) => gh("issue", "comment", String(n), ...at(repo), "--body", `${MARKER}\n${body}`);
export function labels(repo, n, add = [], remove = []) {
  for (const l of remove) tryRun("gh", ["issue", "edit", String(n), ...at(repo), "--remove-label", l]);
  for (const l of add) tryRun("gh", ["label", "create", l, ...at(repo)]); // it exists already: fine
  if (add.length) gh("issue", "edit", String(n), ...at(repo), "--add-label", add.join(","));
}
export const notify = (title, body) =>
  tryRun("osascript", ["-e", `display notification ${JSON.stringify(body)} with title ${JSON.stringify(title)}`]);

// ---- the report service ------------------------------------------------------------------------------------

// This machine has the judge's key and asks the service, or it has only its own sign-in and asks through kun (the app hands both over
// in the environment).
let own = null;
/** A computer without the judge key that reads its own machine token. Kept in this process: never in the environment a model's run gets. */
export const signIn = (base, token) => { own = { base, token }; };
const PROXY = () => own?.base || process.env.KUN_REPORTS_BASE;
const BASE = () => PROXY() || SERVICE;
const API = () => (PROXY() ? "/" : "/v1/");
const judgeKey = () => own?.token || process.env.KUN_REPORTS_TOKEN || tryRun("security", ["find-generic-password", "-s", "report-judge-key", "-w"]).stdout.trim();
const headers = () => ({ authorization: `Bearer ${judgeKey()}`, "content-type": "application/json" });
export async function service(pathname, body, ms = 20_000) {
  const r = await fetch(BASE() + pathname.replace(/^\/v1\//, API()), {
    method: body ? "POST" : "GET", headers: headers(), body: body && JSON.stringify(body), signal: AbortSignal.timeout(ms),
  });
  if (!r.ok) throw new Error(`report service ${r.status} on ${pathname.split("?")[0]}`);
  return r;
}

/** The service's ref in an issue body, or null for a report filed before the service. */
export const refOf = (body) => body.match(/<!-- report-service ref:(rp[0-9a-z]{10}) -->/)?.[1] ?? null;
