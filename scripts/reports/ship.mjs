#!/usr/bin/env node
// ship.mjs — the nightly release of proved fixes (databayt/kun#373).
//
//   node scripts/reports/ship.mjs run            tonight's release, if everything below holds
//   node scripts/reports/ship.mjs run --dry      say what it would do; build nothing, change nothing
//   node scripts/reports/ship.mjs drill          ship an empty commit on top of the live one, then roll it back: the proof that
//                                                must pass before reports.json ship.enabled is set
//
// What goes live is the LIVE commit plus at most three fixes, never `main`: other sessions leave unfinished work there. So the
// live site must say which commit it runs (/api/health "commit"); a build that was "-dirty" cannot be added to.
// After the deploy the site is checked; anything wrong puts the old image back, reopens the issues and pauses the loop.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { copyOf, vitest } from "./fix.mjs";
import { isGreen } from "./gate.mjs";
import * as lib from "./lib.mjs";

const INBOX = "https://balqalam.com/api/support/inbox";
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const log = (s) => console.log(`${new Date().toISOString().slice(11, 19)} ${s}`);

// ---- decisions, pure ---------------------------------------------------------------------------------------

/** The first reason not to ship tonight, or null. */
export function blocked({ paused, enabled, drill, fixes, mains, freeGb, minFreeGb, live, known }) {
  if (paused) return `the loop is paused: ${paused.why}`;
  if (!enabled && !drill) return "the nightly release is off (reports.json ship.enabled): the rollback drill has not passed yet";
  if (!drill && fixes === 0) return "no fix is waiting";
  if (!mains) return "the Mac is on battery";
  if (freeGb < minFreeGb) return `${Math.floor(freeGb)} GB free, ${minFreeGb} needed`;
  if (!live) return "the live site does not say which commit it runs: one normal full deploy is needed first";
  if (/dirty/.test(live)) return `the live build ${live} is not one commit: one normal full deploy is needed first`;
  if (!known) return `the live commit ${live} is not in this clone`;
  return null;
}

/** Oldest proved fix first, up to the limit. */
export const pick = (work, repo, max) =>
  work.filter((w) => w.repo === repo && w.stage === "tonight" && /^[0-9a-f]{40}$/.test(w.commit ?? "")).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).slice(0, max);

/** What is wrong with the live site, or null. `health` is the parsed /api/health, `pages` is [{path, status}]. */
export function unhealthy(health, commit, pages) {
  if (!health || health.status !== "healthy") return `health is ${health?.status ?? "silent"}`;
  if (health.commit !== commit) return `the site still runs ${health.commit ?? "an unnamed build"}, not ${commit}`;
  const bad = Object.entries(health.checks ?? {}).find(([, c]) => c?.status === "fail");
  if (bad) return `the ${bad[0]} check fails`;
  const broken = pages.find((p) => !(p.status >= 200 && p.status < 400));
  return broken ? `${broken.path} answers ${broken.status || "nothing"}` : null;
}

// ---- the Mac and the site ----------------------------------------------------------------------------------

const onMains = () => /AC Power/.test(lib.tryRun("pmset", ["-g", "batt"]).stdout);
const freeGb = () => { const s = fs.statfsSync(os.homedir()); return (s.bavail * s.bsize) / 1e9; };
async function getJson(url, init) {
  try { const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }); return r.ok ? await r.json() : null; } catch { return null; }
}
async function statusOf(url) {
  try { return (await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(25_000) })).status; } catch { return 0; }
}
const PAGES = ["https://balqalam.com/ar", "https://balqalam.com/en/login", "https://demo.balqalam.com/ar/login", "https://demo.balqalam.com/ar/dashboard"];

async function watch(healthUrl, commit, minutes) {
  let why = "no answer yet";
  let good = 0;
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; ) {
    const pages = [];
    for (const p of PAGES) pages.push({ path: new URL(p).pathname, status: await statusOf(p) });
    why = unhealthy(await getJson(healthUrl), commit, pages);
    good = why ? 0 : good + 1;
    if (good === 3) return null; // three clean looks in a row, 30 s apart
    await sleep(why ? 15 : 30);
  }
  return why ?? "it never stayed healthy";
}

// ---- the release commit ------------------------------------------------------------------------------------

/** The live commit plus each fix that applies to it. Built in a throwaway index: no branch, no checkout, nobody's files. */
export function releaseCommit(dir, base, fixes) {
  const index = path.join(os.tmpdir(), `kun-ship-${process.pid}.index`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  const git = (args, opt = {}) => lib.sh("git", ["-C", dir, ...args], { env, ...opt });
  try {
    git(["read-tree", base]);
    const took = [], left = [];
    for (const f of fixes) {
      const patch = `${lib.tryRun("git", ["-C", dir, "diff-tree", "-p", "--binary", `${f.commit}^`, f.commit]).stdout}`;
      const r = lib.tryRun("git", ["-C", dir, "apply", "--cached", "--whitespace=nowarn", "-"], { env, input: patch });
      (r.ok ? took : left).push(f);
    }
    const names = took.map((f) => `${f.repo}#${f.number}`).join(", ") || "a drill, no change";
    const commit = git(["commit-tree", git(["write-tree"]), "-p", base, "-m", `release: ${names}`]);
    return { commit, took, left };
  } finally {
    fs.rmSync(index, { force: true });
  }
}

// ---- tell people -------------------------------------------------------------------------------------------

async function tellReporter(n) {
  const token = lib.tryRun("security", ["find-generic-password", "-s", "support-inbox-token", "-w"]).stdout.trim();
  if (!token) return false;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const page = await getJson(`${INBOX}?${new URLSearchParams({ since, limit: "200", scrubbed: "1" })}`, { headers });
  const item = page?.items?.find((i) => i.issueNumber === n && !i.reply);
  if (!item) return false;
  const reply = item.lang === "en" ? "The problem you reported is fixed and live now. Thank you for telling us." : "تم إصلاح المشكلة التي أبلغت عنها، والإصلاح متاح الآن. شكرًا لإبلاغنا.";
  return (await getJson(INBOX, { method: "PATCH", headers, body: JSON.stringify({ id: item.id, status: "answered", reply }) })) !== null;
}

// ---- the release -------------------------------------------------------------------------------------------

async function release({ dry, drill }) {
  const cfg = lib.config().ship;
  const repo = cfg.repo ?? "hogwarts", dir = lib.repoDir(repo);
  const fixes = drill ? [] : pick(lib.allWork(), repo, cfg.max_fixes);
  const live = (await getJson(cfg.health))?.commit ?? null;
  const known = !!live && lib.tryRun("git", ["-C", dir, "rev-parse", "--verify", "--quiet", `${live}^{commit}`]).ok;
  const why = blocked({ paused: lib.paused(), enabled: cfg.enabled, drill, fixes: fixes.length, mains: onMains(), freeGb: freeGb(), minFreeGb: cfg.min_free_gb, live, known });
  if (why) { log(`not tonight: ${why}`); return fixes.length && !dry ? (lib.notify("Kun: no release tonight", why), 0) : 0; }

  const { commit, took, left } = releaseCommit(dir, live, fixes);
  for (const f of left) {
    log(`${repo}#${f.number} does not apply to the live code; it ships with the next normal deploy`);
    if (!dry) lib.setWork(repo, f.number, { why: "It needs code that is not live yet, so it ships with the next normal deploy" });
  }
  if (!drill && took.length === 0) { log("nothing applies to the live code"); return 0; }

  // proved on main is not proved here: run each fix's own test on the code that will really ship
  for (const f of took) {
    const w = copyOf(repo, "release", commit);
    try {
      if (!isGreen(vitest(w, ["run", f.test]).json)) { log(`${repo}#${f.number} fails its test on the live code`); if (!dry) lib.setWork(repo, f.number, { stage: "held", why: "Its test fails on the code that is live" }); return 1; }
    } finally { w.remove(); }
  }
  const short = lib.sh("git", ["-C", dir, "rev-parse", "--short=9", commit]);
  log(`${dry ? "would ship" : "shipping"} ${short} = ${live} + ${took.map((f) => `#${f.number}`).join(", ") || "nothing"}`);
  if (dry) return 0;

  const before = lib.sh(path.join(dir, "scripts/rollback-cloudflare.sh"), ["live"]);
  lib.sh("git", ["-C", dir, "update-ref", `refs/reports/${short}`, commit]); // so tomorrow's release still finds it
  const env = path.join(lib.CACHE, "release.env"), build = path.join(lib.CACHE, "release-build");
  const script = path.join(dir, "scripts/deploy-cloudflare.sh");
  const run = (cmd, args, extra = {}) => {
    const r = lib.tryRun(cmd, args, { cwd: dir, timeout: 60 * 60_000, env: { ...process.env, CF_SOURCE: commit, CF_BUILD_DIR: build, ...extra } });
    fs.writeFileSync(path.join(lib.HOME, ".claude/logs", `reports-ship-${short}-${args[1] ?? "x"}.log`), r.out, { mode: 0o600 });
    if (!r.ok) throw new Error(`${path.basename(cmd)} ${args[1] ?? ""} failed (exit ${r.code})`);
  };
  const startedDocker = !lib.tryRun("docker", ["info"]).ok;
  let deployed = false, trouble = null;
  try {
    fs.writeFileSync(env, "", { mode: 0o600 });
    run("vercel", ["env", "pull", env, "--environment=production", "--scope", "databayt", "--yes"]);
    fs.appendFileSync(env, `\n${lib.sh(path.join(dir, "scripts/cf-keychain-env.sh"), [])}\n`);
    if (startedDocker) run("colima", ["start"]);
    run(script, [env, "build"]);
    run(script, [env, "smoke"]);
    deployed = true; // the new Worker is live before its image is pushed: from here on, a failure means going back
    run(script, [env, "deploy"]);
    trouble = await watch(cfg.health, short, 20);
  } catch (e) {
    trouble = e.message;
  } finally {
    fs.rmSync(env, { force: true });
    fs.rmSync(build, { recursive: true, force: true });
    if (startedDocker) lib.tryRun("colima", ["stop"]);
  }

  const back = () => lib.tryRun(path.join(dir, "scripts/rollback-cloudflare.sh"), ["to", before, live], { cwd: dir, timeout: 20 * 60_000 });
  if (drill && !trouble) {
    log("the drill is live; putting the old image back");
    const r = back();
    const after = (await getJson(cfg.health))?.commit;
    const ok = r.ok && after === live;
    log(ok ? `drill passed: ${live} → ${short} → ${live}` : `DRILL FAILED: the site runs ${after}\n${r.out.slice(-1500)}`);
    return ok ? 0 : 1;
  }
  if (!trouble) {
    log(`live: ${short}`);
    lib.tryRun("git", ["-C", dir, "push", "origin", "main"]);
    for (const f of took) {
      lib.setWork(repo, f.number, { stage: "shipped", why: `Live in ${short}` });
      lib.labels(repo, f.number, ["status:review"], ["status:in-progress"]);
      lib.comment(repo, f.number, `Live on production in ${short} (fix ${f.commit.slice(0, 9)}).\n\n- [x] A test that failed before the fix passes after it: \`${f.test}\`\n- [x] It passes on the released code\n- [x] The site was healthy after the release\n\nالإصلاح متاح الآن على المنصة.`);
      log(`${repo}#${f.number} ${(await tellReporter(f.number)) ? "reporter told" : "no reporter to tell"}`);
    }
    return 0;
  }

  log(`FAILED: ${trouble}`);
  if (deployed) {
    const r = back();
    log(r.ok ? `rolled back to ${live}` : `ROLLBACK FAILED\n${r.out.slice(-2000)}`);
    lib.pause(r.ok ? `The release ${short} was rolled back: ${trouble}` : `The release ${short} failed and the rollback failed too: ${trouble}`);
  }
  for (const f of took) {
    lib.setWork(repo, f.number, { stage: "held", why: `The release ${deployed ? "was rolled back" : "did not build"}: ${trouble}`.slice(0, 300) });
    if (deployed) { lib.tryRun("gh", ["issue", "reopen", String(f.number), "--repo", `databayt/${repo}`]); lib.labels(repo, f.number, ["needs-human"], ["status:in-progress"]); }
  }
  lib.notify("Kun: the release failed", trouble.slice(0, 180));
  return 1;
}

async function main([cmd, ...flags]) {
  if (cmd !== "run" && cmd !== "drill") { console.error("usage: ship.mjs run [--dry] | drill"); return 2; }
  if (!lib.lock("ship")) { console.log("another release is running"); return 0; }
  return release({ dry: flags.includes("--dry"), drill: cmd === "drill" });
}
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) process.exitCode = await main(process.argv.slice(2));
