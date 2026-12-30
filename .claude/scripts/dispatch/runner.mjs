#!/usr/bin/env node
// One pass of the dispatch runner: claim and run open tasks addressed to this machine.
import { dataOpen } from "../lib/data-policy.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  REPO, busRepos, STATE_DIR, WEB_AGENTS, realGh, hostId, login, parseBrief, matchIssue, installedAgents, busyAgents, takeLock,
  claim, billingGuard, buildCommand, execAgent, formatComment, lastLedgerRun, loadEngine, repoCwd, publicOutput, authorMayRun, vetAuthor, loadProfile, briefFor, proofGuard, parseTests, patchFile, ensureLabels,
} from "./lib.mjs";
import { pick } from "./pool.mjs";
import { mine } from "./mine.mjs";
import { startQueue } from "./issue-worker.mjs";
import { isMain, widenPath } from "./windows.mjs";

const labelNames = (i) => (i.labels || []).map((l) => l.name || l);

export async function runTask(gh, issue, agent, { host, engine, exec = execAgent, now = Date.now, stateDir = STATE_DIR } = {}) {
  const n = issue.number;
  const { brief, cfg } = parseBrief(issue.body || "");
  const lane = (issue.labels || []).map((l) => l.name || l).find((x) => x.startsWith("lane:"))?.slice(5);
  const repo = issue.repo || REPO;
  const comment = (b) => gh(["issue", "comment", String(n), "--repo", repo, "--body-file", "-"], { input: b });
  const proved = !!(cfg.scope && cfg.check);
  const finish = (ok) => {
    // a proved patch is not landed work: it waits for a person's review, open
    if (ok && proved) ensureLabels(gh, [], repo); // a repo without status:review would strand the task as claimed
    if (ok && proved) return void gh(["issue", "edit", String(n), "--repo", repo, "--add-label", "status:review"]);
    gh(["issue", "edit", String(n), "--repo", repo, "--add-label", ok ? "done" : "failed"]);
    if (ok) gh(["issue", "close", String(n), "--repo", repo, "--reason", "completed"]);
  };
  const labels = labelNames(issue);
  // What may be written back: nothing from a private run outside the private repo; the full output stays in a local log.
  const say = (f) => {
    const pub = publicOutput({ repo, labels, output: f.output, engine });
    if (pub.withheld) { try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(path.join(stateDir, `task-${n}.log`), String(f.output || "")); } catch {} }
    comment(formatComment({ ...f, host, agent, output: pub.output, withheld: pub.withheld, ...(pub.withheld?.private ? { runId: undefined } : {}) }));
  };
  const bad = billingGuard({ model: cfg.model, lane }) || (labels.includes("data:private") && agent !== "claude" && !dataOpen() ? `refused: data:private work runs only on claude, not \`${agent}\`` : null) || proofGuard({ agent, ...cfg });
  const cwd = repoCwd(cfg.repo || cfg.cwd);
  const refuse = bad || (!cwd || !fs.existsSync(cwd) ? `repo/cwd not found on ${host}: ${cfg.repo || cfg.cwd}` : null);
  if (refuse) {
    comment(formatComment({ agent, host, ok: false, code: 78, output: refuse, seconds: 0 })); // the reason is ours, not agent output
    finish(false);
    return { ok: false, refused: true };
  }
  // the failing test the task carries: the worker gets it committed in its copy, and it comes back in the patch
  const tests = proved ? parseTests(issue.body) : [];
  const seed = tests.length ? fs.mkdtempSync(path.join(os.tmpdir(), "kun-seed-")) : undefined;
  for (const t of tests) {
    const to = path.resolve(seed, t.file);
    if (!to.startsWith(fs.realpathSync(seed) + path.sep) && !to.startsWith(seed + path.sep)) throw new Error(`test path leaves the copy: ${t.file}`);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, t.text);
  }
  const spec = buildCommand(agent, { brief: briefFor(agent, brief, { repo, labels, engine }), cwd, model: cfg.model, lane, engine, scope: cfg.scope, check: cfg.check, seed, patch: proved ? patchFile(repo, n) : undefined });
  const started = now();
  const res = await exec(spec, (cfg.timeout_min || 30) * 60_000);
  if (seed) fs.rmSync(seed, { recursive: true, force: true });
  const ok = res.code === 0 && !res.timedOut;
  const runId = agent === "claude" ? lastLedgerRun(`dispatch:claude`, started) : null;
  const note = !ok && res.code === 75 && WEB_AGENTS.includes(agent) ? "No web seat could answer: capped today, signed out, limited or a CAPTCHA. Sign in once with `bash ~/.claude/bin/chrome-debug.sh 9222 <site url>`, or send the task to another agent." : undefined;
  say({ ok, code: res.code, timedOut: res.timedOut, output: res.output, seconds: Math.round((now() - started) / 1000), runId, note });
  finish(ok);
  return { ok, ...res };
}

// A `long` issue is never run by runTask: the long loop owns it. Start `long.mjs run <n>` detached when it is ours
// (unclaimed, or claimed by this host and not paused) and no long loop runs here.
export function longHandoff(issue, { me, host, installed, busy, stateDir, spawnLong, vet }) {
  const names = labelNames(issue);
  if (names.includes("done") || names.includes("failed") || names.includes("paused")) return null;
  const mine = names.includes(`claimed:${host}`);
  const labels = names.filter((x) => !x.startsWith("claimed:") && !(x === "to:any")).map((name) => ({ name }));
  if (!labels.some((l) => l.name.startsWith("to:"))) labels.push({ name: "to:fcc" });
  const probe = { labels: [...labels, ...(mine ? [] : [])] };
  if (!matchIssue(probe, { login: me, installed, busy })) return null;
  if (names.some((x) => x.startsWith("claimed:")) && !mine) return null;
  if (longRunning(stateDir)) return null;
  if (vet && !vet(issue)) return null;
  spawnLong(issue);
  return true;
}

export function longRunning(stateDir = STATE_DIR) {
  try { process.kill(Number(fs.readFileSync(path.join(stateDir, "long.lock"), "utf8")), 0); return true; } catch { return false; }
}

function defaultSpawnLong(issue, stateDir) {
  fs.mkdirSync(stateDir, { recursive: true });
  const fd = fs.openSync(path.join(stateDir, `long-${issue.number}.log`), "a");
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "long.mjs");
  spawn(process.execPath, [script, "run", String(issue.number), "--in", issue.repo || REPO], { detached: true, windowsHide: true, stdio: ["ignore", fd, fd], env: process.env }).unref();
}

export async function pass({ gh = realGh, exec = execAgent, installed, stateDir = STATE_DIR, log = console.log, spawnLong, repos, profile, mayRun = authorMayRun, picker = pick, own = mine, queue = startQueue } = {}) {
  const host = hostId();
  const me = login(gh);
  installed ||= installedAgents();
  const engine = loadEngine();
  try { picker?.({ gh, me, stateDir, log }); } catch (e) { log(`pool: ${e.message.split("\n")[0]}`); }
  // The opened-issue queue is no clock's work: this pass only makes sure its worker is there.
  try { queue?.({ me, engine, stateDir, log }); } catch (e) { log(`issue queue: ${e.message.split("\n")[0]}`); }
  const issues = [];
  for (const repo of repos || busRepos(engine, profile ?? loadProfile({ login: me }))) {
    try {
      for (const i of JSON.parse(gh(["issue", "list", "--repo", repo, "--label", "dispatch", "--state", "open", "--limit", "50", "--json", "number,title,body,labels,author"]) || "[]")) issues.push({ ...i, repo });
    } catch (e) { log(`${repo}: ${e.message.split("\n")[0]}`); }
  }
  const busy = busyAgents(stateDir);
  const results = [];
  const claimedThisPass = new Set();
  let longSpawned = false;
  for (const issue of issues.sort((a, b) => a.number - b.number)) {
    if (labelNames(issue).includes("long")) {
      if (!longSpawned && longHandoff(issue, { me, host, installed, busy, stateDir, vet: (i) => vetAuthor(gh, i, mayRun), spawnLong: (i) => (spawnLong || ((x) => defaultSpawnLong(x, stateDir)))(i) })) {
        longSpawned = true;
        log(`#${issue.number}: long loop started`);
        results.push({ n: issue.number, long: true });
      }
      continue;
    }
    const m = matchIssue(issue, { login: me, installed, busy: new Set([...busy, ...claimedThisPass]) });
    if (!m) continue;
    if (!vetAuthor(gh, issue, mayRun)) { log(`#${issue.number}: author has no write access; skipped`); results.push({ n: issue.number, skipped: true }); continue; }
    const release = takeLock(m.agent, stateDir);
    if (!release) continue;
    try {
      if (!claim(gh, issue.number, host, me, issue.repo)) { log(`#${issue.number}: lost the claim`); results.push({ n: issue.number, lost: true }); continue; }
      log(`#${issue.number}: running on ${m.agent}`);
      const r = await runTask(gh, issue, m.agent, { host, engine, exec, stateDir });
      results.push({ n: issue.number, agent: m.agent, ok: r.ok });
    } catch (e) { log(`#${issue.number}: ${e.message.split("\n")[0]}`); results.push({ n: issue.number, error: true });
    } finally { release(); claimedThisPass.add(m.agent); }
  }
  // Then the person's own automatic issues (auto-issues.json), at most one a pass.
  try {
    const r = await own?.({ gh, me, host, exec, engine, installed, stateDir, mayRun, log });
    if (r) results.push(r);
  } catch (e) { log(`own issues: ${e.message.split("\n")[0]}`); }
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(path.join(stateDir, "last-pass.json"), JSON.stringify({ at: new Date().toISOString(), host, login: me, installed, seen: issues.length, results }));
  return results;
}

if (isMain(import.meta.url)) {
  widenPath();
  pass().then((r) => { if (!r.length) console.log("dispatch: nothing for this machine"); }).catch((e) => { console.error("dispatch runner:", e.message); process.exit(1); });
}
