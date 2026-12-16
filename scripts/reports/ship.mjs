#!/usr/bin/env node
// ship.mjs — the nightly release of proved fixes (databayt/kun#373).
//
//   node scripts/reports/ship.mjs run            tonight's release, if everything below holds
//   node scripts/reports/ship.mjs run --dry      say what it would do; build nothing, change nothing
//   node scripts/reports/ship.mjs drill          ship an empty commit on top of the live one, then roll it back: the proof that
//                                                must pass before reports.json ship.enabled is set
//   node scripts/reports/ship.mjs recover        finish or undo a release whose process died; nothing to do is the normal answer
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

/** Why production must not be restarted this minute, or null. `classes` is {live, soon}, or null when it could not be read. */
export function notNow({ mains, classes }) {
  if (!mains) return "the Mac is on battery";
  if (!classes) return "the timetable could not be read";
  if (classes.live > 0) return `live classes are running: ${classes.live}`;
  return classes.soon > 0 ? `classes are about to start: ${classes.soon}` : null;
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

/** The site runs neither this release nor what was there before it: someone deployed since, and that is never rolled back. */
export const theirs = (open, now) => !!now && now !== open.short && now !== open.live;

/** What to do with a release whose process died: it was never sent or someone deployed over it, it is live and well, or it must go back. */
export const recovery = (open, wrong, now) => (!open.sent || theirs(open, now) ? "forget" : wrong ? "back" : "finish");

/** The stage of a fix whose release failed. Back from production: a person looks. Never built: our fault, so it waits for the next
 *  nights, three in all. */
export function afterFailure(work, deployed, trouble) {
  const nights = (work.nights ?? 0) + 1;
  if (deployed) return { stage: "held", nights, why: `The release was rolled back: ${trouble}`.slice(0, 300) };
  if (nights >= 3) return { stage: "held", nights, why: `The release failed three nights: ${trouble}`.slice(0, 300) };
  return { stage: "tonight", nights, why: `The last release did not build, so it is tried again: ${trouble}`.slice(0, 300) };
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

async function look(healthUrl, commit) {
  const pages = [];
  for (const p of PAGES) pages.push({ path: new URL(p).pathname, status: await statusOf(p) });
  return unhealthy(await getJson(healthUrl), commit, pages);
}
async function watch(healthUrl, commit, minutes) {
  let why = "no answer yet";
  let good = 0;
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; ) {
    why = await look(healthUrl, commit);
    good = why ? 0 : good + 1;
    if (good === 3) return null; // three clean looks in a row, 30 s apart
    await sleep(why ? 15 : 30);
  }
  return why ?? "it never stayed healthy";
}

/** Classes running now, and planned ones that start within half an hour or should have started in the last quarter of one.
 *  The practice room is always open and does not count. Read only. */
const CLASSES = `select count(*) filter (where status = 'live'), count(*) filter (where status = 'scheduled'
  and "scheduledStart" between (now() at time zone 'utc') - interval '15 minutes' and (now() at time zone 'utc') + interval '30 minutes')
  from live_class_sessions where not "isPractice" and "deletedAt" is null`;
export function classes(envFile) {
  const url = fs.readFileSync(envFile, "utf8").split("\n").filter((l) => l.startsWith("DATABASE_URL=")).pop()?.slice(13).replace(/^"|"$/g, "");
  if (!url) return null;
  const u = new URL(url); // in the environment, not as an argument: arguments show in the process list
  const env = { ...process.env, PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1), PGSSLMODE: "require", PGCONNECT_TIMEOUT: "15" };
  const m = lib.tryRun("psql", ["-XAtF", " ", "-c", "begin read only", "-c", CLASSES], { env, timeout: 60_000 }).stdout.match(/^(\d+) (\d+)$/m);
  return m && { live: Number(m[1]), soon: Number(m[2]) };
}

/** Waits for a quiet minute, an hour at most. Returns the reason when none came. */
async function quiet(envFile, minutes = 60) {
  let why, said;
  for (const end = Date.now() + minutes * 60_000; ; await sleep(60)) {
    why = notNow({ mains: onMains(), classes: classes(envFile) });
    if (!why || Date.now() > end) return why;
    if (why !== said) log(`waiting: ${(said = why)}`);
  }
}

// ---- the release commit ------------------------------------------------------------------------------------

/** The live commit plus each fix that applies to it. Built in a throwaway index: no branch, no checkout, nobody's files. */
export function releaseCommit(dir, base, fixes) {
  const index = path.join(os.tmpdir(), `kun-ship-${process.pid}.index`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  const git = (args, opt = {}) => lib.sh("git", ["-C", dir, ...args], { env, ...opt });
  try {
    git(["read-tree", base]);
    const took = [], left = [], there = [];
    for (const f of fixes) {
      const patch = `${lib.tryRun("git", ["-C", dir, "diff-tree", "-p", "--binary", `${f.commit}^`, f.commit]).stdout}`;
      const r = lib.tryRun("git", ["-C", dir, "apply", "--cached", "--whitespace=nowarn", "-"], { env, input: patch });
      // taking it back out works: the live code has it already, from someone's normal deploy
      const has = !r.ok && lib.tryRun("git", ["-C", dir, "apply", "--cached", "--check", "-R", "--whitespace=nowarn", "-"], { env, input: patch }).ok;
      (r.ok ? took : has ? there : left).push(f);
    }
    const names = took.map((f) => `${f.repo}#${f.number}`).join(", ") || "a drill, no change";
    const commit = git(["commit-tree", git(["write-tree"]), "-p", base, "-m", `release: ${names}`]);
    return { commit, took, left, there };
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

const OPEN = path.join(lib.STATE, "release.json"); // a release under way; a file with no process behind it is one that died
const readOpen = () => { try { return JSON.parse(fs.readFileSync(OPEN, "utf8")); } catch { return null; } };
const setOpen = (v) => { fs.writeFileSync(`${OPEN}.tmp`, JSON.stringify(v, null, 1)); fs.renameSync(`${OPEN}.tmp`, OPEN); };

async function shipped(repo, short, fixes) {
  for (const f of fixes) {
    await lib.setWork(repo, f.number, { stage: "shipped", why: `Live in ${short}` });
    lib.labels(repo, f.number, ["status:review"], ["status:in-progress"]);
    lib.comment(repo, f.number, `Live on production in ${short} (fix ${f.commit.slice(0, 9)}).\n\n- [x] A test that failed before the fix passes after it: \`${f.test}\`\n- [x] The site was healthy after the release\n\nالإصلاح متاح الآن على المنصة.`);
    log(`${repo}#${f.number} ${(await tellReporter(f.number)) ? "reporter told" : "no reporter to tell"}`);
  }
}

/** Puts the old image back and stops the loop until a person looks. */
async function goBack(dir, open, trouble) {
  const { short, live, before } = open;
  const now = (await getJson(lib.config().ship.health))?.commit;
  if (theirs(open, now)) {
    log(`someone deployed ${now} meanwhile: nothing is rolled back`);
    await lib.pause(`The release ${short} failed (${trouble}), and someone deployed ${now} over it`);
    return true;
  }
  const r = lib.tryRun(path.join(dir, "scripts/rollback-cloudflare.sh"), ["to", before, live], { cwd: dir, timeout: 20 * 60_000 });
  log(r.ok ? `rolled back to ${live}` : `ROLLBACK FAILED\n${r.out.slice(-2000)}`);
  await lib.pause(r.ok ? `The release ${short} was rolled back: ${trouble}` : `The release ${short} failed and the rollback failed too: ${trouble}`);
  return r.ok;
}
async function failed(repo, fixes, deployed, trouble) {
  for (const f of fixes) {
    const v = afterFailure(lib.stateOf(repo, f.number) ?? {}, deployed, trouble);
    await lib.setWork(repo, f.number, v);
    if (v.stage !== "held") continue;
    if (deployed) lib.tryRun("gh", ["issue", "reopen", String(f.number), "--repo", `databayt/${repo}`]);
    lib.labels(repo, f.number, ["needs-human"], ["status:in-progress"]);
  }
  lib.notify("Kun: the release failed", trouble.slice(0, 180));
}

/** A release whose process died (the Mac slept, restarted or ran out of memory) is finished or undone, never left half way. */
async function recover() {
  const open = readOpen();
  if (!open) return 0;
  const dir = lib.repoDir(open.repo);
  const wrong = open.sent ? await watch(lib.config().ship.health, open.short, 5) : null;
  const what = recovery(open, wrong, (await getJson(lib.config().ship.health))?.commit);
  log(`the release ${open.short} stopped half way: ${what}${wrong ? ` (${wrong})` : ""}`);
  if (what === "finish" && !open.drill) await shipped(open.repo, open.short, open.fixes);
  if (what === "back" || (what === "finish" && open.drill)) {
    const ok = await goBack(dir, open, wrong ?? "a drill that stopped half way");
    await failed(open.repo, open.fixes, true, wrong ?? "a drill that stopped half way");
    if (!ok) return 1; // the note stays, so the next look tries again
  }
  fs.rmSync(OPEN, { force: true });
  return 0;
}

async function release({ dry, drill }) {
  const cfg = lib.config().ship;
  const repo = cfg.repo ?? "hogwarts", dir = lib.repoDir(repo);
  lib.sh("git", ["-C", dir, "fetch", "-q", "origin", "main"]); // a fix may come from another machine
  let fixes = drill ? [] : pick(lib.allWork(), repo, cfg.max_fixes);
  const live = (await getJson(cfg.health))?.commit ?? null;
  const known = !!live && lib.tryRun("git", ["-C", dir, "rev-parse", "--verify", "--quiet", `${live}^{commit}`]).ok;
  const why = blocked({ paused: (await lib.unsentPause()) ?? lib.paused(), enabled: cfg.enabled, drill, fixes: fixes.length, mains: onMains(), freeGb: freeGb(), minFreeGb: cfg.min_free_gb, live, known });
  if (why) { log(`not tonight: ${why}`); return fixes.length && !dry ? (lib.notify("Kun: no release tonight", why), 0) : 0; }
  // a site that is unwell already would be blamed on the fix, and rolled back to the same trouble
  const unwell = await look(cfg.health, live);
  if (unwell) { log(`not tonight: the site is unwell before the release: ${unwell}`); if (!dry) lib.notify("Kun: no release tonight", `The site is unwell: ${unwell}`); return 0; }

  // proved on main is not proved here: run each fix's own test on the code that will really ship, and go on without one that fails
  let r;
  for (;;) {
    r = releaseCommit(dir, live, fixes);
    let bad = null;
    for (const f of r.took) {
      const w = copyOf(repo, "release", r.commit);
      try { if (!isGreen(vitest(w, ["run", f.test]).json)) { bad = f; break; } } finally { w.remove(); }
    }
    if (!bad) break;
    log(`${repo}#${bad.number} fails its test on the live code`);
    if (!dry) { await lib.setWork(repo, bad.number, { stage: "held", why: "Its test fails on the code that is live" }); lib.labels(repo, bad.number, ["needs-human"], ["status:in-progress"]); }
    fixes = fixes.filter((f) => f !== bad);
  }
  const { commit, took, left, there } = r;
  for (const f of left) {
    log(`${repo}#${f.number} does not apply to the live code; it ships with the next normal deploy`);
    if (!dry) await lib.setWork(repo, f.number, { why: "It needs code that is not live yet, so it ships with the next normal deploy" });
  }
  for (const f of there) log(`${repo}#${f.number} is live already, from a normal deploy`);
  if (!dry) await shipped(repo, live, there);
  if (!drill && took.length === 0) { log("nothing new to ship"); return 0; }
  const short = lib.sh("git", ["-C", dir, "rev-parse", "--short=9", commit]);
  log(`${dry ? "would ship" : "shipping"} ${short} = ${live} + ${took.map((f) => `#${f.number}`).join(", ") || "nothing"}`);
  if (dry) return 0;

  const before = lib.sh(path.join(dir, "scripts/rollback-cloudflare.sh"), ["live"]);
  if (!/^registry\.cloudflare\.com\/\S+$/.test(before)) { log("not tonight: the live image has no name to go back to"); return 1; }
  lib.sh("git", ["-C", dir, "update-ref", `refs/reports/${short}`, commit]); // so tomorrow's release still finds it
  const open = { repo, short, live, before, drill, sent: false, fixes: took.map(({ number, commit, test }) => ({ number, commit, test })), at: new Date().toISOString() };
  setOpen(open);
  const env = path.join(lib.CACHE, "release.env"), build = path.join(lib.CACHE, "release-build");
  const script = path.join(dir, "scripts/deploy-cloudflare.sh");
  const run = (cmd, args, extra = {}) => {
    const r = lib.tryRun(cmd, args, { cwd: dir, timeout: 60 * 60_000, env: { ...process.env, CF_SOURCE: commit, CF_BUILD_DIR: build, ...extra } });
    fs.writeFileSync(path.join(lib.HOME, ".claude/logs", `reports-ship-${short}-${args[1] ?? "x"}.log`), r.out, { mode: 0o600 });
    if (!r.ok) throw new Error(`${path.basename(cmd)} ${args[1] ?? ""} failed (exit ${r.code})`);
  };
  const startedDocker = !lib.tryRun("docker", ["info"]).ok;
  let trouble = null, busy = null, after = null;
  try {
    fs.writeFileSync(env, "", { mode: 0o600 });
    run("vercel", ["env", "pull", env, "--environment=production", "--scope", "databayt", "--yes"]);
    fs.appendFileSync(env, `\n${lib.sh(path.join(dir, "scripts/cf-keychain-env.sh"), [])}\n`);
    if (startedDocker) run("colima", ["start"]);
    run(script, [env, "build"]);
    run(script, [env, "smoke"]);
    // the build took a while: what was quiet when it started may not be now
    if ((busy = await quiet(env))) throw new Error(busy);
    open.sent = true; // the new Worker is live before its image is pushed: from here on, a failure means going back
    setOpen(open);
    run(script, [env, "deploy"]);
    trouble = await watch(cfg.health, short, 20);
    if (drill && !trouble) after = await quiet(env); // going back restarts the site a second time
  } catch (e) {
    trouble = e.message;
  } finally {
    fs.rmSync(env, { force: true });
    fs.rmSync(build, { recursive: true, force: true });
    if (startedDocker) lib.tryRun("colima", ["stop"]);
  }

  if (busy) { // nothing was sent and nothing is wrong with the fixes: they wait for the next night
    log(`not tonight: ${busy}`);
    lib.notify("Kun: no release tonight", busy);
    fs.rmSync(OPEN, { force: true });
    return drill ? 1 : 0;
  }
  if (after) { // the drill's build is the same code, so it can stay until the nightly run undoes it (recover)
    log(`the drill stops half way, and the next run puts the old image back: ${after}`);
    return 1;
  }
  if (drill && !trouble) {
    log("the drill is live; putting the old image back");
    const r = lib.tryRun(path.join(dir, "scripts/rollback-cloudflare.sh"), ["to", before, live], { cwd: dir, timeout: 20 * 60_000 });
    const now = (await getJson(cfg.health))?.commit;
    const ok = r.ok && now === live;
    log(ok ? `drill passed: ${live} → ${short} → ${live}` : `DRILL FAILED: the site runs ${now}\n${r.out.slice(-1500)}`);
    if (ok) fs.rmSync(OPEN, { force: true });
    return ok ? 0 : 1;
  }
  if (!trouble) {
    log(`live: ${short}`);
    await shipped(repo, short, took);
    fs.rmSync(OPEN, { force: true });
    return 0;
  }
  log(`FAILED: ${trouble}`);
  const back = open.sent ? await goBack(dir, open, trouble) : true;
  await failed(repo, took, open.sent, trouble);
  if (back) fs.rmSync(OPEN, { force: true });
  return 1;
}

async function main([cmd, ...flags]) {
  if (!["run", "drill", "recover"].includes(cmd)) { console.error("usage: ship.mjs run [--dry] | drill | recover"); return 2; }
  if (!lib.lock("ship")) { console.log("another release is running"); return 0; }
  await lib.refresh();
  if (!flags.includes("--dry")) {
    if (!(await lib.claim(`ship:${lib.config().ship.repo ?? "hogwarts"}`, 7200))) { console.log("another machine is releasing"); return 0; }
    const code = await recover();
    if (code || cmd === "recover") return code;
  }
  try { return await release({ dry: flags.includes("--dry"), drill: cmd === "drill" }); }
  finally { if (!flags.includes("--dry")) await lib.release(`ship:${lib.config().ship.repo ?? "hogwarts"}`); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) process.exitCode = await main(process.argv.slice(2));
