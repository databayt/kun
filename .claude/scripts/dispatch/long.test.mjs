import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { parseBrief, buildBody, clearAuthorCache } from "./lib.mjs";
import { stableNode } from "./install.mjs";
import { pinDataPolicy } from "../lib/data-policy.mjs";
import { pass, longHandoff } from "./runner.mjs";
import { parseSteps, appendSteps, tickStep, parsePlan, stepVerdict, fileLong, runIssue, runLong, makeBus, files, parentOf, statusJson, logJson, cli } from "./long.mjs";

pinDataPolicy(false); // these are the rules of the closed switch

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "long-"));
const noSleep = async () => {};

// A fake GitHub with issues, labels, comments, events.
function fakeGh(init = {}, { failComments = 0 } = {}) {
  const st = { issues: {}, t: 0, failComments, calls: [], permission: "write" };
  st.issues[5] = { number: 5, author: { login: "abdout" }, title: "long: t", state: "OPEN", body: "make files\n\n```yaml\nrepo: " + os.tmpdir() + "\nhours: 8\nstep_timeout_min: 1\nsteps_max: 5\n```\n", labels: ["dispatch", "long", "to:fcc", "machine:abdout"], comments: [], events: [], ...init };
  const gh = (args, { input } = {}) => {
    st.calls.push(args.join(" "));
    const j = args.join(" ");
    const num = Number(args[2]);
    const I = st.issues[num];
    if (j.startsWith("api user")) return "abdout";
    if (j.includes("/collaborators/")) return JSON.stringify({ permission: st.permission });
    if (j.startsWith("label create")) return "";
    if (j.startsWith("issue view")) return JSON.stringify({ ...I, labels: I.labels.map((name) => ({ name })) });
    if (j.startsWith("issue list")) return JSON.stringify(Object.values(st.issues).filter((i) => i.state === "OPEN" && i.labels.includes("long")).map((i) => ({ ...i, labels: i.labels.map((name) => ({ name })), comments: i.comments.map((body) => ({ body, createdAt: "2026-01-01T00:00:00Z" })) })));
    if (j.startsWith("issue edit")) {
      if (args.includes("--body-file")) I.body = input;
      if (args.includes("--add-label")) { const l = args[args.indexOf("--add-label") + 1]; if (!I.labels.includes(l)) I.labels.push(l); if (l.startsWith("claimed:")) I.events.push({ id: ++st.t, event: "labeled", label: { name: l }, created_at: new Date(1e12 + st.t * 1000).toISOString() }); }
      if (args.includes("--remove-label")) { const l = args[args.indexOf("--remove-label") + 1]; I.labels = I.labels.filter((x) => x !== l); }
      return "";
    }
    if (j.startsWith("api repos")) return JSON.stringify(I?.events || st.issues[5].events);
    if (j.startsWith("issue comment")) { if (st.failComments > 0) { st.failComments--; throw new Error("network down"); } I.comments.push(input); return ""; }
    if (j.startsWith("issue close")) { I.state = "CLOSED"; return ""; }
    if (j.startsWith("issue create")) return "https://github.com/" + args[args.indexOf("--repo") + 1] + "/issues/9\n";
    throw new Error("unmocked gh " + j);
  };
  return { gh, st };
}

beforeEach(() => clearAuthorCache());
const baseCtx = (gh, dir, exec, extra = {}) => ({ profile: [], rawGh: gh, exec, sleep: noSleep, host: "h1", me: "abdout", engine: { dispatch: { private_repo: "databayt/ops" } }, stateDir: dir, power: () => "AC", proc: new EventEmitter(), ...extra });

test("stableNode never returns a Cellar path", () => {
  assert.equal(stableNode({ candidates: ["/opt/homebrew/bin/node"], ok: () => true, execPath: "/x/node" }), "/opt/homebrew/bin/node");
  assert.equal(stableNode({ candidates: ["/a/Cellar/node@24/1/bin/node", "/usr/local/bin/node"], ok: (p) => true, execPath: "/x/node" }), "/usr/local/bin/node");
  assert.equal(stableNode({ candidates: ["/nope"], ok: () => false, execPath: "/x/node" }), "/x/node");
});

test("brief carries long keys; steps parse, append and tick by text", () => {
  const body = buildBody("goal", { repo: "kun", hours: 8, step_timeout_min: 30, steps_max: 15 });
  assert.deepEqual(parseBrief(body).cfg, { repo: "kun", hours: 8, step_timeout_min: 30, steps_max: 15 });
  const b2 = appendSteps(body, ["a", "b"]);
  assert.deepEqual(parseSteps(b2).steps, [{ done: false, text: "a" }, { done: false, text: "b" }]);
  const b3 = tickStep(b2, "b");
  assert.deepEqual(parseSteps(b3).steps.map((s) => s.done), [false, true]);
  assert.equal(tickStep(b3, "zzz"), null);
  assert.equal(parseSteps(appendSteps(b2, ["c"])).steps.length, 1, "re-appending replaces the section");
  assert.deepEqual(parsePlan("blah\n- [ ] one\n- [ ] two\n- [ ] three", 2), ["one", "two"]);
  assert.deepEqual(stepVerdict("x\nSTEP: failed — no disk\n"), { status: "failed", reason: "no disk" });
  assert.equal(stepVerdict("hi"), null);
});

test("fileLong: labels, private repo rules", () => {
  const calls = [];
  const gh = (a) => (calls.push(a), a[0] === "api" ? "abdout" : "https://github.com/databayt/kun/issues/12\n");
  const r = fileLong(["do it", "--repo", "kun", "--hours", "2", "--queue"], { gh, engine: {} });
  assert.equal(r.number, 12); assert.equal(r.queue, true);
  const create = calls.find((a) => a[0] === "issue" && a[1] === "create");
  assert.ok(["dispatch", "long", "to:fcc", "machine:abdout"].every((l) => create.includes(l)));
  assert.match(create[create.indexOf("--body") + 1], /hours: 2/);
  assert.throws(() => fileLong(["x", "--private"], { gh, engine: { dispatch: { private_repo: null } } }), /set engine\.json dispatch\.private_repo/);
  assert.throws(() => fileLong(["x", "--private", "--to", "fcc"], { gh, engine: { dispatch: { private_repo: "databayt/ops" } } }), /only on claude/);
  calls.length = 0;
  fileLong(["x", "--private"], { gh, engine: { dispatch: { private_repo: "databayt/ops" } } });
  const c2 = calls.find((a) => a[0] === "issue" && a[1] === "create");
  assert.equal(c2[c2.indexOf("--repo") + 1], "databayt/ops");
  assert.ok(c2.includes("data:private") && c2.includes("to:claude"));
});

test("fileLong: the issue lives where the work happens; a refused goal creates nothing", () => {
  const eng = { dispatch: { private_repo: "databayt/ops" } };
  const known = { hogwarts: "databayt/hogwarts", kun: "databayt/kun" };
  const calls = [];
  const gh = (a) => (calls.push(a), a[0] === "api" ? "abdout" : "https://github.com/databayt/kun/issues/12\n");
  const home = (argv) => { calls.length = 0; fileLong(argv, { gh, engine: eng, known }); const c = calls.find((a) => a[0] === "issue" && a[1] === "create"); return c[c.indexOf("--repo") + 1]; };
  assert.equal(home(["do it", "--repo", "hogwarts"]), "databayt/hogwarts");
  assert.ok(calls.filter((a) => a[0] === "label").every((a) => a[a.indexOf("--repo") + 1] === "databayt/hogwarts"), "labels in the work repo");
  assert.equal(home(["do it", "--in", "databayt/mkan"]), "databayt/mkan");
  assert.equal(home(["do it", "--private"]), "databayt/ops");
  assert.equal(home(["do it", "--repo", "my-folder"]), "databayt/kun");
  assert.equal(home(["do it", "--repo", "/Users/x/work"]), "databayt/kun");
  calls.length = 0;
  assert.throws(() => fileLong(["ring +249 91 234 5678", "--repo", "hogwarts"], { gh, engine: eng, known }), /refused: It has a phone number/);
  assert.deepEqual(calls.filter((a) => a[0] !== "api"), [], "nothing written, not even a label");
  fileLong(["ring +249 91 234 5678", "--private"], { gh, engine: eng, known });
  assert.ok(calls.some((a) => a[0] === "issue" && a[1] === "create"), "the private repo takes it");
});

test("full loop: plan, steps, ticks, summary, done and closed", async () => {
  const { gh, st } = fakeGh();
  const dir = tmp();
  const specs = [];
  let t = 1e12;
  const exec = async (spec) => {
    specs.push(spec);
    t += 5000;
    if (specs.length === 1) return { code: 0, output: "## Steps\n- [ ] make a\n- [ ] make b", timedOut: false };
    return { code: 0, output: `did it\nSTEP: done`, timedOut: false };
  };
  const res = await runIssue(5, "databayt/kun", { ...baseCtx(gh, dir, exec), now: () => t });
  assert.equal(res.state, "done");
  const I = st.issues[5];
  assert.equal(I.state, "CLOSED");
  assert.ok(I.labels.includes("done") && I.labels.includes("claimed:h1"));
  assert.deepEqual(parseSteps(I.body).steps.map((s) => s.done), [true, true]);
  const kinds = I.comments.map((c) => c.match(/\*\*(long [a-z]+)/)?.[1]);
  assert.deepEqual(kinds, ["long started", "long plan", "long step", "long step", "long done"]);
  assert.match(I.comments[0], /deadline/);
  assert.equal(specs[0].env.KUN_FREE_ROUTE, "pool");
  assert.equal(specs[0].env.KUN_FREE_COMBO, "long");
  assert.match(specs[1].args[1], /You are on step 1 of 2: make a/);
  assert.match(specs[0].args[1], /Change no files/);
  assert.ok(fs.readFileSync(files(5, dir).journal, "utf8").includes("long started"));
});

test("a failed step retries once, a second failure stops with failed", async () => {
  const { gh, st } = fakeGh({ body: "g\n\n## Steps\n\n- [ ] only\n" });
  let calls = 0;
  const res = await runIssue(5, "databayt/kun", baseCtx(gh, tmp(), async () => (calls++, { code: 0, output: "STEP: failed — nope", timedOut: false })));
  assert.equal(res.state, "failed");
  assert.equal(calls, 2);
  assert.ok(st.issues[5].labels.includes("failed") && st.issues[5].state === "OPEN");
  assert.ok(st.issues[5].comments.some((c) => /step 1\/1 failed \(attempt 2\)/.test(c)));
});

test("exit 0 without a STEP line passes with a note; timeout is a failure", async () => {
  const { gh, st } = fakeGh({ body: "g\n\n## Steps\n\n- [ ] one\n" });
  const res = await runIssue(5, "databayt/kun", baseCtx(gh, tmp(), async () => ({ code: 0, output: "ok", timedOut: false })));
  assert.equal(res.state, "done");
  assert.ok(st.issues[5].comments.some((c) => /no STEP line/.test(c)));
  const f2 = fakeGh({ body: "g\n\n## Steps\n\n- [ ] one\n" });
  const r2 = await runIssue(5, "databayt/kun", baseCtx(f2.gh, tmp(), async () => ({ code: 124, output: "", timedOut: true })));
  assert.equal(r2.state, "failed");
});

test("stop file pauses after the current step; deadline pauses", async () => {
  const { gh, st } = fakeGh({ body: "g\n\n## Steps\n\n- [ ] a\n- [ ] b\n" });
  const dir = tmp();
  const res = await runIssue(5, "databayt/kun", baseCtx(gh, dir, async () => { fs.writeFileSync(files(5, dir).stop, "x"); return { code: 0, output: "STEP: done", timedOut: false }; }));
  assert.equal(res.state, "paused");
  assert.ok(st.issues[5].labels.includes("paused"));
  assert.deepEqual(parseSteps(st.issues[5].body).steps.map((s) => s.done), [true, false]);
  assert.ok(st.issues[5].comments.some((c) => /paused by person at step 2\/2/.test(c)));
  // resume on the same host continues; deadline
  let t = 1e12;
  const r2 = await runIssue(5, "databayt/kun", { ...baseCtx(gh, dir, async () => { t += 9 * 3600_000; return { code: 0, output: "STEP: done", timedOut: false }; }), now: () => t });
  assert.equal(r2.state, "done", "the last step finished before the deadline check");
  const f3 = fakeGh({ body: "g\n\n```yaml\nhours: 1\n```\n\n## Steps\n\n- [ ] a\n- [ ] b\n" });
  let t3 = 1e12;
  const r3 = await runIssue(5, "databayt/kun", { ...baseCtx(f3.gh, tmp(), async () => { t3 += 2 * 3600_000; return { code: 0, output: "STEP: done", timedOut: false }; }), now: () => t3 });
  assert.equal(r3.state, "paused");
  assert.ok(f3.st.issues[5].comments.some((c) => /deadline/.test(c)));
});

test("data rule: private needs claude; free agents and escalate lanes are refused", async () => {
  let f = fakeGh({ labels: ["dispatch", "long", "to:fcc", "data:private"] });
  let ran = false;
  let r = await runIssue(5, "databayt/ops", baseCtx(f.gh, tmp(), async () => (ran = true, {})));
  assert.equal(r.state, "failed"); assert.equal(ran, false);
  assert.match(f.st.issues[5].comments[0], /never goes to a free agent/);
  f = fakeGh({ labels: ["dispatch", "long", "to:fcc", "data:private"] });
  r = await runIssue(5, "databayt/hogwarts", baseCtx(f.gh, tmp(), async () => (ran = true, {})));
  assert.equal(r.state, "failed", "also in a work repo");
  assert.equal(ran, false);
  f = fakeGh({ labels: ["dispatch", "long", "to:claude", "lane:escalate"] });
  r = await runIssue(5, "databayt/kun", baseCtx(f.gh, tmp(), async () => ({})));
  assert.match(f.st.issues[5].comments[0], /attended-only/);
});

const STEP = "g\n\n## Steps\n\n- [ ] one\n";
const secret = "owner phone +249 91 234 5678 and the deal is 10 SAR";

test("data:private in a work repo runs on claude; no comment carries agent output; the journal does", async () => {
  const f = fakeGh({ labels: ["dispatch", "long", "to:claude", "data:private"], body: STEP });
  const dir = tmp();
  let agentRan = null;
  const res = await runIssue(5, "databayt/hogwarts", baseCtx(f.gh, dir, async (spec) => { agentRan = spec.cmd; return { code: 0, output: secret + "\nSTEP: done", timedOut: false }; }, { engine: { dispatch: { private_repo: "databayt/ops" } } }));
  assert.equal(res.state, "done");
  assert.match(agentRan, /kun-claude\.sh$/);
  const all = f.st.issues[5].comments.join("\n");
  assert.doesNotMatch(all, /234 5678|10 SAR|STEP: done/);
  assert.match(all, /long step 1\/1 done \(attempt 1\)\*\* — `claude` on `h1` in \d+s/);
  assert.match(all, /Output withheld: this run read private data\. It is in the local journal on h1\./);
  assert.doesNotMatch(all, /<details/);
  assert.match(fs.readFileSync(files(5, dir).journal, "utf8"), /234 5678/, "the full output is in the local journal");
});

test("data:private in a work repo with no checklist: the plan is never posted", async () => {
  const f = fakeGh({ labels: ["dispatch", "long", "to:claude", "data:private"] });
  let ran = false;
  const r = await runIssue(5, "databayt/hogwarts", baseCtx(f.gh, tmp(), async () => (ran = true, { code: 0, output: "- [ ] x", timedOut: false })));
  assert.equal(r.state, "failed");
  assert.equal(ran, false);
  assert.match(f.st.issues[5].comments.join("\n"), /checklist written by a person/);
});

test("an ordinary step whose output has a phone number is withheld; a clean one is posted; the private repo gets all", async () => {
  let f = fakeGh({ body: STEP });
  await runIssue(5, "databayt/hogwarts", baseCtx(f.gh, tmp(), async () => ({ code: 0, output: secret + "\nSTEP: done", timedOut: false })));
  let all = f.st.issues[5].comments.join("\n");
  assert.doesNotMatch(all, /234 5678/);
  assert.match(all, /Output withheld: It has a phone number/);
  f = fakeGh({ body: STEP });
  await runIssue(5, "databayt/hogwarts", baseCtx(f.gh, tmp(), async () => ({ code: 0, output: "all fine\nSTEP: done", timedOut: false })));
  assert.match(f.st.issues[5].comments.join("\n"), /all fine/);
  f = fakeGh({ body: STEP, labels: ["dispatch", "long", "to:claude", "data:private"] });
  await runIssue(5, "databayt/ops", baseCtx(f.gh, tmp(), async () => ({ code: 0, output: secret + "\nSTEP: done", timedOut: false })));
  all = f.st.issues[5].comments.join("\n");
  assert.match(all, /234 5678/);
  assert.doesNotMatch(all, /withheld/);
});

test("an author without write access is skipped: failed, one comment, not claimed", async () => {
  const f = fakeGh({ body: STEP });
  f.st.permission = "read";
  let ran = false;
  const r = await runIssue(5, "databayt/kun", baseCtx(f.gh, tmp(), async () => (ran = true, {})));
  assert.equal(r.state, "skipped");
  assert.equal(ran, false);
  const I = f.st.issues[5];
  assert.ok(I.labels.includes("failed") && !I.labels.some((l) => l.startsWith("claimed:")));
  assert.equal(I.comments.length, 1);
  assert.match(I.comments[0], /^Skipped: the author of this issue has no write access/);
  // no author at all
  const g = fakeGh({ body: STEP, author: null });
  assert.equal((await runIssue(5, "databayt/kun", baseCtx(g.gh, tmp(), async () => ({})))).state, "skipped");
  // the runner does not start a loop for it either
  const h = fakeGh({ body: STEP });
  h.st.permission = "read";
  const spawned = [];
  const out = await pass({ picker: null, own: null, gh: h.gh, installed: ["fcc"], stateDir: tmp(), repos: ["databayt/kun"], log() {}, spawnLong: (i) => spawned.push(i.number) });
  assert.deepEqual(spawned, []);
  assert.deepEqual(out, []);
  assert.ok(h.st.issues[5].labels.includes("failed"));
  assert.equal(h.st.issues[5].comments.length, 1);
});

test("comments survive a network drop: backlog posted late", async () => {
  const { gh, st } = fakeGh({ body: "g\n\n## Steps\n\n- [ ] one\n" }, { failComments: 12 });
  const res = await runIssue(5, "databayt/kun", baseCtx(gh, tmp(), async () => ({ code: 0, output: "STEP: done", timedOut: false })));
  assert.equal(res.state, "done");
  const all = st.issues[5].comments.join("\n");
  assert.match(all, /posted late/);
  assert.match(all, /long started/);
  assert.match(all, /long done/);
});

test("makeBus retries gh and journals", async () => {
  let n = 0;
  const dir = tmp();
  const bus = makeBus((a) => { if (++n < 3) throw new Error("x"); return "ok"; }, { n: 1, repo: "r", stateDir: dir, sleep: noSleep });
  assert.equal(await bus.gh(["a"]), "ok");
  assert.equal(n, 3);
});

test("SIGTERM comments, pauses and releases", async () => {
  const { gh, st } = fakeGh({ body: "g\n\n## Steps\n\n- [ ] one\n" });
  const proc = new EventEmitter(); let exited;
  proc.exit = (c) => { exited = c; };
  const dir = tmp();
  await runIssue(5, "databayt/kun", baseCtx(gh, dir, async () => { proc.emit("SIGTERM", "SIGTERM"); await new Promise((r) => setTimeout(r, 20)); return { code: 0, output: "STEP: done", timedOut: false }; }, { proc }));
  assert.equal(exited, 143);
  assert.ok(st.issues[5].comments.some((c) => /interrupted/.test(c) && /step 1\/1/.test(c)));
  assert.ok(st.issues[5].labels.includes("paused"));
});

test("runLong drains the next long issue", async () => {
  const { gh, st } = fakeGh({ body: "g\n\n## Steps\n\n- [ ] one\n" });
  st.issues[6] = { ...st.issues[5], number: 6, labels: ["dispatch", "long", "to:fcc"], events: [], comments: [], body: "h\n\n## Steps\n\n- [ ] two\n" };
  st.issues[6].events = [];
  const gh2 = (a, o) => { const r = gh(a, o); return r; };
  const res = await runLong(5, { ...baseCtx(gh2, tmp(), async () => ({ code: 0, output: "STEP: done", timedOut: false })), installed: ["fcc"], engine: {}, repo: "databayt/kun" });
  assert.deepEqual(res.map((r) => [r.n, r.state]), [[5, "done"], [6, "done"]]);
});

test("runner hands a long issue to the long loop, not runTask", async () => {
  const { gh } = fakeGh();
  const spawned = [];
  const dir = tmp();
  const res = await pass({ picker: null, own: null, gh, installed: ["fcc"], stateDir: dir, repos: ["databayt/kun"], log() {}, spawnLong: (i) => spawned.push(i.number), exec: async () => { throw new Error("runTask must not run"); } });
  assert.deepEqual(spawned, [5]);
  assert.equal(res[0].long, true);
  // lock held by a live pid: no second spawn
  fs.writeFileSync(path.join(dir, "long.lock"), String(process.pid));
  spawned.length = 0;
  await pass({ picker: null, own: null, gh, installed: ["fcc"], stateDir: dir, repos: ["databayt/kun"], log() {}, spawnLong: (i) => spawned.push(i.number) });
  assert.deepEqual(spawned, []);
  // paused / other machine / claimed elsewhere are not ours
  const ctx = { me: "abdout", host: "h1", installed: ["fcc"], busy: new Set(), stateDir: tmp(), spawnLong: (i) => spawned.push(i.number) };
  for (const labels of [["dispatch", "long", "paused"], ["dispatch", "long", "machine:ali"], ["dispatch", "long", "claimed:other"]]) assert.equal(longHandoff({ number: 1, labels: labels.map((name) => ({ name })) }, ctx), null);
  assert.equal(longHandoff({ number: 1, labels: ["dispatch", "long", "claimed:h1"].map((name) => ({ name })) }, ctx), true, "own claim, dead loop: resume");
});

test("a verb with no number is a usage error, never a new issue", async () => {
  const calls = [];
  await assert.rejects(() => (async () => { const { cli } = await import("./long.mjs"); return cli(["stop"], { gh: (a) => (calls.push(a), ""), out() {} }); })(), /usage/);
  assert.equal(calls.length, 0);
});

// ---- a long run for an existing issue is a child ----------------------------------------------
const PARENT = "databayt/hogwarts#77";
const withParent = (extra = {}) => {
  const f = fakeGh({ body: `Parent: ${PARENT}\n\ng\n\n## Steps\n\n- [ ] one\n`, ...extra });
  f.st.issues[77] = { number: 77, author: { login: "abdout" }, title: "sprint", state: "OPEN", body: "x", labels: ["rate:3"], comments: [], events: [] };
  return f;
};
const parentCalls = (st) => st.calls.filter((c) => /--repo databayt\/hogwarts/.test(c) || /^issue \w+ 77 /.test(c));

test("--parent: the body line, a strict reference, and a parentOf round trip", () => {
  const calls = [];
  const gh = (a) => (calls.push(a), a[0] === "api" ? "abdout" : "https://github.com/databayt/kun/issues/12\n");
  const r = fileLong(["do it", "--parent", PARENT, "--queue"], { gh, engine: {} });
  assert.equal(r.parent, PARENT);
  const create = calls.find((a) => a[0] === "issue" && a[1] === "create");
  const body = create[create.indexOf("--body") + 1];
  assert.match(body, /^Parent: databayt\/hogwarts#77\n\ndo it/);
  assert.equal(parentOf(body), PARENT);
  assert.equal(parentOf("no parent here"), null);
  assert.equal(parseBrief(body).brief.startsWith("Parent:"), true, "parseBrief itself keeps it; goalOf strips it");
  for (const bad of ["hogwarts#77", "other/hogwarts#77", "databayt/hogwarts", "databayt/Hogwarts#7", "databayt/h#7 x", "databayt/h#"]) {
    calls.length = 0;
    assert.throws(() => fileLong(["do it", "--parent", bad], { gh, engine: {} }), /--parent must look like/, bad);
    assert.deepEqual(calls.filter((a) => a[0] !== "api"), [], "nothing created");
  }
  assert.ok(!create.includes("77"), "the parent is not a label or an argument of the create");
});

test("a child run comments on the parent at start and end, and never labels, edits or closes it", async () => {
  const f = withParent();
  const res = await runIssue(5, "databayt/kun", baseCtx(f.gh, tmp(), async () => ({ code: 0, output: "STEP: done", timedOut: false })));
  assert.equal(res.state, "done");
  const p = f.st.issues[77];
  assert.equal(p.state, "OPEN");
  assert.deepEqual(p.labels, ["rate:3"]);
  assert.equal(p.body, "x");
  assert.equal(p.comments.length, 2);
  assert.match(p.comments[0], /^\*\*long run started\*\* — its steps run on https:\/\/github\.com\/databayt\/kun\/issues\/5, one comment per step\. This issue is not changed\.$/);
  assert.match(p.comments[1], /^\*\*long run done\*\* — 1\/1 steps in .*\n\nSteps and evidence: https:\/\/github\.com\/databayt\/kun\/issues\/5$/);
  const touched = f.st.calls.filter((c) => /\b77\b/.test(c) && !/^issue comment 77 --repo databayt\/hogwarts/.test(c));
  assert.deepEqual(touched, [], "only comments reach the parent");
  assert.ok(!f.st.issues[5].body.includes("goal") || parentOf(f.st.issues[5].body) === PARENT);
});

test("a child run's failure and pause are told to the parent; a parent that cannot be commented never stops the loop", async () => {
  const f = withParent({ body: `Parent: ${PARENT}\n\ng\n\n## Steps\n\n- [ ] only\n` });
  const r = await runIssue(5, "databayt/kun", baseCtx(f.gh, tmp(), async () => ({ code: 0, output: "STEP: failed — nope", timedOut: false })));
  assert.equal(r.state, "failed");
  assert.match(f.st.issues[77].comments.at(-1), /^\*\*long run failed\*\*: step 1\/1 failed twice/);
  // the parent does not exist: every comment on it throws; the run still finishes
  const g = withParent();
  delete g.st.issues[77];
  const dir = tmp();
  const r2 = await runIssue(5, "databayt/kun", baseCtx(g.gh, dir, async () => ({ code: 0, output: "STEP: done", timedOut: false })));
  assert.equal(r2.state, "done");
  assert.match(fs.readFileSync(files(5, dir).journal, "utf8"), /parent-comment-failed/);
  // deadline
  const h = withParent({ body: `Parent: ${PARENT}\n\ng\n\n\`\`\`yaml\nhours: 1\n\`\`\`\n\n## Steps\n\n- [ ] a\n- [ ] b\n` });
  let tm = 1e12;
  const r3 = await runIssue(5, "databayt/kun", { ...baseCtx(h.gh, tmp(), async () => { tm += 2 * 3600_000; return { code: 0, output: "STEP: done", timedOut: false }; }), now: () => tm });
  assert.equal(r3.state, "paused");
  assert.match(h.st.issues[77].comments.at(-1), /^\*\*long run paused\*\* — deadline \(1h\) passed at step 2\/2/);
});

test("a private run's parent comment carries no output", async () => {
  const f = withParent({ labels: ["dispatch", "long", "to:claude", "data:private"], body: `Parent: ${PARENT}\n\ng\n\n## Steps\n\n- [ ] one\n` });
  await runIssue(5, "databayt/kun", baseCtx(f.gh, tmp(), async () => ({ code: 0, output: "STEP: failed — " + secret, timedOut: false }), { engine: { dispatch: { private_repo: "databayt/ops" } } }));
  const all = f.st.issues[77].comments.join("\n");
  assert.match(all, /long run started/);
  assert.match(all, /long run failed/);
  assert.doesNotMatch(all, /234 5678|10 SAR|phone/);
  assert.match(all, /Output withheld: this run read private data\./);
});

// ---- status --json and log --json ----------------------------------------------------------------
test("status --json: the shape, with a parent, steps and counts; offline gives []", async () => {
  const f = fakeGh({ body: `Parent: ${PARENT}\n\ng\n\n## Steps\n\n- [x] a\n- [ ] b\n- [ ] c\n`, labels: ["dispatch", "long", "to:claude", "paused", "data:private"], url: "https://github.com/databayt/kun/issues/5" });
  f.st.issues[5].comments = ["**long step 1/3 done (attempt 1)** — x"];
  const rows = statusJson(f.gh, { engine: {}, profile: [], stateDir: tmp() });
  const r = rows.find((x) => x.n === 5);
  assert.deepEqual(Object.keys(r).sort(), ["agent", "done", "labels", "last", "n", "parent", "paused", "private", "repo", "running", "steps", "title", "total", "url"]);
  assert.equal(r.parent, PARENT); assert.equal(r.agent, "claude");
  assert.equal(r.paused, true); assert.equal(r.private, true); assert.equal(r.running, false);
  assert.deepEqual(r.steps, [{ text: "a", done: true }, { text: "b", done: false }, { text: "c", done: false }].map((s) => ({ done: s.done, text: s.text })));
  assert.equal(r.done, 1); assert.equal(r.total, 3);
  assert.equal(r.last, "2026-01-01T00:00:00Z");
  assert.equal(r.url, "https://github.com/databayt/kun/issues/5");
  // through the CLI: one line of JSON
  const lines = [];
  assert.equal(await cli(["status", "--json"], { gh: f.gh, out: (x) => lines.push(x) }), 0);
  assert.equal(lines.length, 1);
  assert.ok(Array.isArray(JSON.parse(lines[0])));
  // no gh, no network
  const off = [];
  assert.equal(await cli(["status", "--json"], { gh: () => { throw new Error("offline"); }, out: (x) => off.push(x) }), 0);
  assert.deepEqual(off, ["[]"]);
});

test("log --json: the tail, the cap, no follow; a missing journal is []", () => {
  const dir = tmp();
  const f = files(9, dir);
  const rows = Array.from({ length: 50 }, (_, i) => JSON.stringify({ ts: "t" + i, n: 9, kind: "comment", body: i === 49 ? "x".repeat(5000) : "b" + i }));
  fs.writeFileSync(f.journal, rows.join("\n") + "\nnot json\n");
  const d40 = logJson(9, { stateDir: dir });
  assert.equal(d40.length, 40);
  assert.equal(d40[0].ts, "t10");
  assert.equal(d40.at(-1).body.length, 2000);
  assert.equal(logJson(9, { tail: 3, stateDir: dir }).map((e) => e.ts).join(), "t47,t48,t49");
  assert.deepEqual(logJson(8, { stateDir: dir }), []);
});

// ---- the ladder ---------------------------------------------------------------------------------
const ONE = "g\n\n## Steps\n\n- [ ] one\n- [ ] two\n";
const ladder = async (script, { installed = ["fcc", "claude"], labels } = {}) => {
  const f = fakeGh({ body: ONE, ...(labels ? { labels } : {}) });
  const seen = [];
  const exec = async (spec) => { seen.push(spec); const r = script(seen.length, spec); return { code: r ? 0 : 1, output: r ? "STEP: done" : "STEP: failed — nope", timedOut: false }; };
  const res = await runIssue(5, "databayt/kun", baseCtx(f.gh, tmp(), exec, { installed }));
  return { f, seen, res };
};

test("ladder: fcc fails twice, claude passes; the next step goes back to fcc", async () => {
  const { f, seen, res } = await ladder((n) => n >= 3);
  assert.equal(res.state, "done");
  assert.deepEqual(seen.map((s) => /kun-claude\.sh$/.test(s.cmd) ? "claude" : "fcc"), ["fcc", "fcc", "claude", "fcc"]);
  const claudeArgs = seen[2].args;
  assert.equal(claudeArgs[0], "-p");
  assert.ok(claudeArgs.includes("--dangerously-skip-permissions"));
  assert.doesNotMatch(claudeArgs.join(" "), /fable|mythos|escalate/i);
  assert.equal(seen[2].env.KUN_LANE, "build");
  assert.equal(seen[2].env.KUN_FREE_ROUTE, undefined);
  const c = f.st.issues[5].comments.join("\n");
  assert.match(c, /long step 1\/2 done \(attempt 3\)\*\* — `claude` on/);
  assert.match(c, /Handed over: `fcc` failed this step twice/);
  assert.match(c, /long step 2\/2 done \(attempt 1\)\*\* — `fcc` on/);
  assert.equal(f.st.issues[5].state, "CLOSED");
});

test("ladder: claude fails too, or is not installed: stops as today", async () => {
  let r = await ladder(() => false);
  assert.equal(r.res.state, "failed");
  assert.equal(r.seen.length, 3);
  assert.match(r.f.st.issues[5].comments.at(-1), /step 1\/2 failed twice/);
  assert.ok(r.f.st.issues[5].labels.includes("failed"));
  r = await ladder(() => false, { installed: ["fcc"] });
  assert.equal(r.res.state, "failed");
  assert.equal(r.seen.length, 2, "no third attempt");
});

test("ladder: a claude run is unchanged (two attempts, no hand-over)", async () => {
  const { seen, res, f } = await ladder(() => false, { labels: ["dispatch", "long", "to:claude"] });
  assert.equal(res.state, "failed");
  assert.equal(seen.length, 2);
  assert.doesNotMatch(f.st.issues[5].comments.join("\n"), /Handed over/);
});

// ---- every step is a native sub-issue ------------------------------------------------------------
function subMock(st, { failOpen = false } = {}) {
  const opened = [], byKey = new Map();
  const openStep = async (o) => {
    opened.push(o);
    if (failOpen) throw new Error("ensure down");
    if (!byKey.has(o.key)) { const num = 100 + byKey.size; byKey.set(o.key, num); st.issues[num] = { number: num, state: "OPEN", labels: [], comments: [], events: [], body: o.body }; }
    return { number: byKey.get(o.key), url: `https://github.com/${o.repo}/issues/${byKey.get(o.key)}` };
  };
  return { openStep, opened, byKey };
}

test("sub-issues: the plan opens one per step, linked and labelled, closed as each step passes", async () => {
  const { gh, st } = fakeGh();
  const subs = subMock(st);
  const calls = [];
  const exec = async () => (calls.push(1), calls.length === 1 ? { code: 0, output: "## Steps\n- [ ] make a\n- [ ] make b", timedOut: false } : { code: 0, output: "did it\nSTEP: done", timedOut: false });
  const res = await runIssue(5, "databayt/kun", baseCtx(gh, tmp(), exec, { openStep: subs.openStep }));
  assert.equal(res.state, "done");
  assert.deepEqual(subs.opened.map((o) => [o.key, o.parent, o.label, o.text]), [
    ["long-kun-5-s1", "databayt/kun#5", "long-step", "make a"],
    ["long-kun-5-s2", "databayt/kun#5", "long-step", "make b"],
  ]);
  assert.match(subs.opened[1].body, /^make b\n\nStep 2 of 2 in databayt\/kun#5: make files\n\n<!-- kun: parent=kun#5; step=2 -->/);
  for (const num of [100, 101]) {
    assert.equal(st.issues[num].state, "CLOSED");
    assert.equal(st.issues[num].comments.length, 1);
    assert.match(st.issues[num].comments[0], /long step \d\/2 done \(attempt 1\)\*\* — `fcc` on `h1` in \d+s/);
  }
  assert.deepEqual(parseSteps(st.issues[5].body).steps.map((s) => s.done), [true, true], "the checklist is still the record");
  assert.ok(st.calls.some((c) => c === "issue close 100 --repo databayt/kun --reason completed"));
});

test("sub-issues: a failed step comments on its sub-issue and leaves it open; the output rule holds there too", async () => {
  const f = fakeGh({ body: "g\n\n## Steps\n\n- [ ] only\n" });
  const subs = subMock(f.st);
  const res = await runIssue(5, "databayt/kun", baseCtx(f.gh, tmp(), async () => ({ code: 0, output: "STEP: failed — nope", timedOut: false }), { openStep: subs.openStep }));
  assert.equal(res.state, "failed");
  const S = f.st.issues[100];
  assert.equal(S.state, "OPEN");
  assert.equal(S.comments.length, 2, "one per attempt");
  assert.match(S.comments[1], /step 1\/1 failed \(attempt 2\)/);
  assert.match(S.comments[1], /Agent reported: nope/);
  // withheld output stays withheld on the sub-issue
  const g = fakeGh({ body: "g\n\n## Steps\n\n- [ ] only\n" });
  const gs = subMock(g.st);
  await runIssue(5, "databayt/hogwarts", baseCtx(g.gh, tmp(), async () => ({ code: 0, output: secret + "\nSTEP: done", timedOut: false }), { openStep: gs.openStep }));
  assert.doesNotMatch(g.st.issues[100].comments.join("\n"), /234 5678/);
  assert.match(g.st.issues[100].comments[0], /Output withheld/);
  assert.equal(g.st.issues[100].state, "CLOSED");
});

test("sub-issues: a data:private run outside the private repo opens none; a step text that is refused skips them all with one note", async () => {
  const f = fakeGh({ labels: ["dispatch", "long", "to:claude", "data:private"], body: STEP });
  const subs = subMock(f.st);
  const res = await runIssue(5, "databayt/hogwarts", baseCtx(f.gh, tmp(), async () => ({ code: 0, output: "STEP: done", timedOut: false }), { openStep: subs.openStep, engine: { dispatch: { private_repo: "databayt/ops" } } }));
  assert.equal(res.state, "done");
  assert.deepEqual(subs.opened, []);
  const g = fakeGh({ body: "g\n\n## Steps\n\n- [ ] ring +249 91 234 5678\n- [ ] two\n" });
  const gs = subMock(g.st);
  const r2 = await runIssue(5, "databayt/kun", baseCtx(g.gh, tmp(), async () => ({ code: 0, output: "STEP: done", timedOut: false }), { openStep: gs.openStep }));
  assert.equal(r2.state, "done", "the checklist carries on");
  assert.deepEqual(gs.opened, []);
  assert.equal(g.st.issues[5].comments.filter((c) => /No sub-issues for this run's steps/.test(c)).length, 1);
});

test("sub-issues: a failure to open or to close one never stops the run, and is journaled", async () => {
  const f = fakeGh({ body: "g\n\n## Steps\n\n- [ ] a\n- [ ] b\n" });
  const subs = subMock(f.st, { failOpen: true });
  const dir = tmp();
  const res = await runIssue(5, "databayt/kun", baseCtx(f.gh, dir, async () => ({ code: 0, output: "STEP: done", timedOut: false }), { openStep: subs.openStep }));
  assert.equal(res.state, "done");
  assert.equal(subs.opened.length, 2);
  assert.match(fs.readFileSync(files(5, dir).journal, "utf8"), /substep-open-failed/);
  const g = fakeGh({ body: "g\n\n## Steps\n\n- [ ] a\n- [ ] b\n" });
  const gs = subMock(g.st);
  const dir2 = tmp();
  const r2 = await runIssue(5, "databayt/kun", baseCtx(g.gh, dir2, async () => ({ code: 0, output: "STEP: done", timedOut: false }), { openStep: gs.openStep, closeStep: async () => { throw new Error("gh down"); } }));
  assert.equal(r2.state, "done");
  assert.match(fs.readFileSync(files(5, dir2).journal, "utf8"), /substep-update-failed/);
});

test("sub-issues: resume ensures the same keys again, so no duplicates", async () => {
  const f = fakeGh({ body: "g\n\n## Steps\n\n- [ ] a\n- [ ] b\n" });
  const subs = subMock(f.st);
  const dir = tmp();
  const r1 = await runIssue(5, "databayt/kun", baseCtx(f.gh, dir, async () => { fs.writeFileSync(files(5, dir).stop, "x"); return { code: 0, output: "STEP: done", timedOut: false }; }, { openStep: subs.openStep }));
  assert.equal(r1.state, "paused");
  assert.deepEqual([...subs.byKey.keys()], ["long-kun-5-s1", "long-kun-5-s2"]);
  assert.equal(f.st.issues[100].state, "CLOSED");
  assert.equal(f.st.issues[101].state, "OPEN");
  const r2 = await runIssue(5, "databayt/kun", baseCtx(f.gh, dir, async () => ({ code: 0, output: "STEP: done", timedOut: false }), { openStep: subs.openStep }));
  assert.equal(r2.state, "done");
  assert.deepEqual([...subs.byKey.keys()], ["long-kun-5-s1", "long-kun-5-s2"], "still two issues");
  assert.deepEqual(subs.opened.map((o) => o.key), ["long-kun-5-s1", "long-kun-5-s2", "long-kun-5-s2"], "the resume asked only for the open step, by its old key");
  assert.equal(f.st.issues[101].state, "CLOSED");
});

test("with the data policy open --private still files in the private repo, for any agent", () => {
  pinDataPolicy(true);
  try {
    const calls = [];
    const gh = (a) => (calls.push(a), a[0] === "api" ? "abdout" : "https://github.com/databayt/ops/issues/9\n");
    fileLong(["x", "--private", "--to", "fcc"], { gh, engine: { dispatch: { private_repo: "databayt/ops" } } });
    const c = calls.find((a) => a[0] === "issue" && a[1] === "create");
    assert.equal(c[c.indexOf("--repo") + 1], "databayt/ops");
    assert.ok(c.includes("data:private") && c.includes("to:fcc"));
  } finally {
    pinDataPolicy(false);
  }
});
