// lib.mjs — what fix.mjs and ship.mjs share: the state files the Kun app draws, the pause, one lock, gh and the report service.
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

const DEFAULTS = { fix_repos: [], fence_paths: [], max_files: 5, max_lines: 150, ship: { enabled: false, max_fixes: 3, min_free_gb: 20 } };
export const config = () => ({ ...DEFAULTS, ...JSON.parse(fs.readFileSync(path.join(KUN, ".claude/reports.json"), "utf8")) });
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
export function setWork(repo, n, patch) {
  const now = new Date().toISOString();
  const v = { repo, number: n, startedAt: now, ...readWork(repo, n), ...patch, updatedAt: now };
  write(workFile(repo, n), v);
  return v;
}
export function allWork() {
  const dir = path.join(STATE, "work");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => read(path.join(dir, f))).filter(Boolean);
}

export const paused = () => read(path.join(STATE, "paused.json"));
/** The loop's own brake. Only a person clears it, in the app. */
export const pause = (why) => write(path.join(STATE, "paused.json"), { by: "auto", why, at: new Date().toISOString() });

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

const judgeKey = () => tryRun("security", ["find-generic-password", "-s", "report-judge-key", "-w"]).stdout.trim();
export async function service(pathname, body) {
  const r = await fetch(SERVICE + pathname, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${judgeKey()}` },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`report service ${r.status} on ${pathname.split("?")[0]}`);
  return r;
}

/** The service's ref in an issue body, or null for a report filed before the service. */
export const refOf = (body) => body.match(/<!-- report-service ref:(rp[0-9a-z]{10}) -->/)?.[1] ?? null;
