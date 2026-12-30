// The machine's end of the opened-issue queue (databayt/kun#630): what it takes, what it asks, and what it puts back.
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { handle, machineToken, mayWork, reposHere, room, shaped, startQueue, step, windowsFacts } from "./dispatch/issue-worker.mjs";
import { bashOf } from "./dispatch/windows.mjs";
import { claudeCall } from "./lib/claude-call.mjs";
import { diffOf, makeCopy, patchOf, runCheck } from "./lib/auto-run.mjs";
import { rulesMiss } from "./lib/ready.mjs";
import { admit } from "./gabriel.mjs";

const answer = { ready: true, goal: "The help text names the new flag.", scope: "Only `scripts/a.mjs`; nothing else.", boxes: ["The help text names --list", "The test passes"], check: "node --test scripts/a.test.mjs", type: "docs" };
const ready = shaped("Please add the flag to the help", answer);

function github({ body = ready, author = "abdout", state = "OPEN", edits = [] } = {}) {
  const calls = [];
  let reads = 0;
  const gh = (args, o = {}) => {
    calls.push([args.slice(0, 2).join(" "), args, o.input]);
    if (args[1] === "view") return JSON.stringify({ number: 7, title: "Name the flag", body: edits[reads++] ?? body, state, labels: [], author: { login: author } });
    return "";
  };
  return { gh, calls, did: (k) => calls.filter((c) => c[0] === k) };
}
const row = { repo: "kun", number: 7, approved: true };
const base = { lead: "abdout", mayRun: () => true, judge: () => {}, log: () => {} };

test("a one-line issue is written out under the person's own words and then passes the ready check", () => {
  assert.ok(rulesMiss("Please add the flag to the help").length);
  assert.deepEqual(rulesMiss(ready), []);
  assert.ok(ready.startsWith("Please add the flag to the help"));
  assert.equal(shaped("x", { ...answer, ready: false }), null);
  assert.equal(shaped("x", null), null);
});

test("a machine without room says every reason", () => {
  assert.deepEqual(room({ freeGb: 40, onAC: true, battery: 5, load: 0.2, pressure: 1 }), []);
  assert.deepEqual(room({ freeGb: 40, onAC: false, battery: 60, load: 0.2, pressure: 1 }), []);
  assert.equal(room({ freeGb: 3, onAC: false, battery: 28, load: 4, pressure: 4 }).length, 4);
});

test("a ready issue by the lead runs, and is judged when it is proved", async () => {
  const g = github();
  let judged = 0;
  const end = await handle(row, { ...base, gh: g.gh, run: async () => ({ state: "proved", why: "", commit: "abcdef0123456" }), judge: () => judged++ });
  assert.deepEqual([end.state, end.why, judged], ["done", "landed abcdef012", 1]);
});

test("a teammate's issue waits for the yes, and a stranger's never runs", async () => {
  const run = async () => assert.fail("it must not run");
  const g = github({ author: "ali-aseil" });
  assert.equal((await handle({ ...row, approved: false }, { ...base, gh: g.gh, run })).state, "asks");
  assert.equal(g.did("issue comment").length, 1);
  const s = github({ author: "stranger" });
  assert.equal((await handle(row, { ...base, gh: s.gh, mayRun: () => false, run })).state, "asks");
  assert.equal(s.did("issue comment").length, 0);
});

test("a thin issue is filled in first; one that needs a person gets a comment and does not run", async () => {
  const thin = github({ body: "Please add the flag to the help" });
  let ran = 0;
  await handle(row, { ...base, gh: thin.gh, shape: () => answer, run: async () => (ran++, { state: "proved" }) });
  assert.equal(ran, 1);
  assert.match(thin.did("issue edit")[0][2], /## Check/);
  const ask = github({ body: "Make it nicer" });
  const end = await handle(row, { ...base, gh: ask.gh, shape: () => ({ ready: false, missing: "Which screen do you mean?" }), run: async () => assert.fail("it must not run") });
  assert.equal(end.state, "asks");
  assert.match(ask.did("issue comment")[0][2], /Which screen do you mean\?/);
  assert.equal(ask.did("issue edit").length, 0);
});

test("a person who edits while it is being written wins", async () => {
  const g = github({ edits: ["Please add the flag", "Please add the flag, in Arabic too"] });
  const end = await handle(row, { ...base, gh: g.gh, shape: () => answer, run: async () => assert.fail("it must not run") });
  assert.equal(end.state, "waiting");
  assert.equal(g.did("issue edit").length, 0);
});

test("no room asks for nothing; a break leaves the hold to run out", async () => {
  const sent = [];
  const api = async (p, b) => (sent.push([p, b]), p.endsWith("next") ? { issue: row } : {});
  const io = { api, me: "mac", lead: "abdout", save: () => {}, log: () => {} };
  assert.equal(await step({ ...io, roomNow: () => ["low disk"] }), "full");
  assert.equal(sent.length, 0);
  await step({ ...io, roomNow: () => [], doOne: async () => { throw new Error("boom"); } });
  assert.deepEqual(sent.map((s) => s[0]), ["/v1/issues/next"]);
  await step({ ...io, roomNow: () => [], doOne: async () => ({ state: "done", why: "landed" }) });
  assert.equal(sent.at(-1)[1].state, "done");
});

test("the caps, the stop and the mandate hold for an issue from the queue too", () => {
  const pol = { label: "queue", daily_cap_auto: 12, ask_patterns: [{ rule: "deploys", re: /deploy to production/i }] };
  const i = { title: "Fix it", body: "small", labels: [], state: "OPEN", repo: "kun" };
  assert.equal(admit(i, pol), null);
  assert.equal(admit({ ...i, state: "CLOSED" }, pol).state, "skip");
  assert.equal(admit({ ...i, labels: ["queue:running"] }, pol).state, "later");
  assert.equal(admit({ ...i, labels: ["queue:done"] }, pol).state, "skip");
  assert.equal(admit({ ...i, labels: ["needs:human"] }, pol).state, "asks");
  assert.equal(admit(i, pol, { autoRan: 12 }).state, "later");
  assert.equal(admit(i, pol, { stopped: "three failed" }).state, "later");
  assert.equal(admit({ ...i, body: "then deploy to production" }, pol).state, "asks");
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "kun queue "));

test("only named computers work, and only in repos they have and may push to", () => {
  const pol = { queue: { workers: ["abdout", "moedck"] } };
  assert.deepEqual([mayWork("MoedCK", pol), mayWork("eve", pol), mayWork("abdout", {}), mayWork("moedck", {})], [true, false, true, false]);
  const gh = (a) => JSON.stringify({ permissions: { push: a[1].endsWith("/kun") } });
  const r = reposHere(["kun", "mkan", "hogwarts"], { gh, cwdOf: (x) => (x === "hogwarts" ? null : x), has: () => true });
  assert.deepEqual(r.can, ["kun"]);
  assert.match(r.why.mkan, /may not push/);
  assert.match(r.why.hogwarts, /no copy/);
});

test("the machine asks for its own repos and leaves the verdict to the lead's computer", async () => {
  const sent = [];
  let given;
  const api = async (p, b) => (sent.push(b), p.endsWith("next") ? { issue: row } : {});
  const judge = async () => "later";
  await step({ api, me: "pc", lead: "abdout", repos: ["kun"], judge, save: () => {}, log: () => {}, roomNow: () => [], doOne: async (_r, o) => { given = o; return { state: "done" }; } });
  assert.deepEqual(sent[0].repos, ["kun"]);
  assert.equal(given.judge, judge);
});

test("Windows: power, load and memory are read; the token is the signed-in person's", () => {
  assert.deepEqual(room({ freeGb: 40, ...windowsFacts("2|100|12|8000000") }), []);
  assert.deepEqual(room({ freeGb: 40, ...windowsFacts("||5|8000000") }), [], "a desktop has no battery");
  assert.equal(room({ freeGb: 40, ...windowsFacts("1|20|97|900000") }).length, 3);
  assert.deepEqual(room({ freeGb: 40, ...windowsFacts("") }), [], "nothing readable is no reason to stop");
  const home = tmp();
  fs.mkdirSync(path.join(home, ".kun", "machine"), { recursive: true });
  fs.writeFileSync(path.join(home, ".kun", "machine", "settings.json"), JSON.stringify({ login: "moedck" }));
  assert.equal(machineToken({ home, secret: (n) => (n === "moedck/KUN_MACHINE_TOKEN" ? "t" : null) }), "t");
  assert.equal(machineToken({ home, secret: () => null }), null);
});

test("the task runner starts one worker, on a named Windows computer only", () => {
  const stateDir = tmp();
  const made = [];
  const go = (cmd, args) => (made.push(args.at(-1)), { unref() {} });
  const o = { engine: { queue: { workers: ["moedck"] } }, stateDir, log: () => {}, go };
  assert.equal(startQueue({ ...o, me: "moedck", platform: "darwin" }), false);
  assert.equal(startQueue({ ...o, me: "eve", platform: "win32" }), false);
  assert.equal(startQueue({ ...o, me: "moedck", platform: "win32" }), true);
  fs.writeFileSync(path.join(stateDir, "issue-worker.lock"), String(process.pid));
  assert.equal(startQueue({ ...o, me: "moedck", platform: "win32" }), false, "one is running");
  assert.deepEqual(made, ["stay"]);
});

test("a run is started the way its system can: the wrapper on the Mac, node and stdin on Windows", () => {
  const o = { prompt: "do it", job: "queue:kun#7", lane: "build", turns: 40, minutes: 30, json: true, dirs: ["/n"] };
  const mac = claudeCall(o, { platform: "darwin", env: {} });
  assert.deepEqual(mac.args, ["-p", "do it", "--output-format", "json", "--max-turns", "40", "--permission-mode", "auto", "--add-dir", "/n"]);
  assert.deepEqual(mac.env, { KUN_JOB: "queue:kun#7", KUN_LANE: "build", KUN_MANDATE: "1" });
  const pc = claudeCall({ ...o, readOnly: true }, { platform: "win32", engine: { lanes: { build: { model: "sonnet", effort: "medium" } } }, env: { A: "1" } });
  assert.equal(pc.input, "do it");
  assert.ok(!pc.args.includes("do it"), "a command line on Windows is too short for a prompt");
  const run = JSON.parse(pc.env.KUN_RUN);
  assert.deepEqual([run.model, run.effort, run.tools, run.minutes, run.json, pc.env.A], ["sonnet", "medium", "Read,Grep,Glob", 30, true, "1"]);
});

test("a real copy, a real check in bash, a patch that git takes back, and the packages survive the clean-up", () => {
  const root = tmp();
  const git = (d, ...a) => { const r = spawnSync("git", ["-C", d, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const hub = path.join(root, "hub.git"), src = path.join(root, "src");
  fs.mkdirSync(src);
  spawnSync("git", ["init", "-q", "--bare", "-b", "main", hub]);
  git(src, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(src, "a.txt"), "one\ntwo\n");
  git(src, "add", "a.txt");
  git(src, "commit", "-q", "--no-verify", "-m", "first");
  git(src, "remote", "add", "origin", hub);
  git(src, "push", "-q", "--no-verify", "origin", "main");
  fs.mkdirSync(path.join(src, "node_modules", "p"), { recursive: true });
  fs.writeFileSync(path.join(src, "node_modules", "p", "x"), "x");
  const c = makeCopy(src, "kun-7", path.join(root, "copies"));
  assert.ok(fs.existsSync(path.join(c.dir, "node_modules", "p", "x")));
  fs.writeFileSync(path.join(c.dir, "a.txt"), "one\nthree\n");
  assert.ok(bashOf());
  assert.equal(runCheck("test -f a.txt && node --version", c.dir).ok, true);
  assert.equal(runCheck("test -f missing.txt", c.dir).ok, false);
  assert.deepEqual(diffOf(c).files, ["a.txt"]);
  const patch = patchOf(c, path.join(root, "p.patch"));
  c.remove();
  assert.ok(!fs.existsSync(c.dir));
  assert.ok(fs.existsSync(path.join(src, "node_modules", "p", "x")), "the clean-up must not follow the link");
  git(src, "apply", "--cached", "--check", patch);
});
