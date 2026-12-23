// gabriel.test.mjs — run: node --test .claude/scripts/gabriel.test.mjs
// Covers `gabriel plan`: the pure validation, ordering and next-pick, and the CLI against a
// GABRIEL_FIXTURE (no network, nothing opened).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { bodyFp } from "./lib/fingerprint.mjs";
import { PROMPT_MARK } from "./prompt.mjs";
import { changedBody, deadRun, answerIn, keepAnswer, publicAnswer, publicPlan, publicText, resultsJSON, stoppedWhy, judged, decide, mandateText, isAutoAsk, isChainJob, stepAcceptance, deptRules, stuckParents, scoreDoors, scoreGate, scoreRuns, scoreSteps, verdicts, scoreAll, renderScore, validateSteps, topoOrder, pickNext, settle, idleResult, childMeta, parseSteps, parseRef, policy } from "./gabriel.mjs";

const GABRIEL = join(dirname(fileURLToPath(import.meta.url)), "gabriel.mjs");
const ctx = { depts: ["tech", "marketing"], subs: { content: { parent: "marketing" } }, formulas: ["tech.lane.plan"], patterns: policy().ask_patterns, repo: "kun" };
const step = (o = {}) => ({ title: "Do a thing", dept: "tech", lane: "build", acceptance: "tests pass", depends_on: [], ...o });

test("a good plan validates and orders", () => {
  const v = validateSteps([step(), step({ title: "Then", depends_on: [1], dept: "content", formula: "tech.lane.plan" })], ctx);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.order, [0, 1]);
  assert.equal(v.steps[1].dept, "marketing");
  assert.equal(v.steps[1].sub, "content");
});
test("unknown dept, formula and lane are refused; judge needs the owner", () => {
  const e = validateSteps([step({ dept: "nope" }), step({ formula: "x.y" }), step({ lane: "fable" }), step({ lane: "judge" })], ctx).errors.join("|");
  assert.match(e, /unknown department "nope"/);
  assert.match(e, /unknown formula "x.y"/);
  assert.match(e, /lane "fable"/);
  assert.match(e, /judge needs the owner/);
});
test("a step's tool comes from its department's table; the planner's steps keep it", () => {
  const ctx = { depts: ["video", "tech"], subs: {}, formulas: [], repo: "kun", tools: { video: { shoot: { label: "stills", order: "o" }, fal: { label: "fal", order: "o", paid: true } } }, ready: () => false };
  const step = (o) => ({ title: "take the pictures", acceptance: "six files", dept: "video", ...o });
  const v = validateSteps([step({ tool: "shoot" }), step({ tool: "fal" }), step({})], ctx);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.steps.map((s) => s.tool), ["shoot", "shoot", null]);
  assert.match(v.steps[1].toolNote, /fal is not set up here, shoot is used/);
  assert.match(validateSteps([step({ tool: "photoshop" })], ctx).errors[0], /unknown tool "photoshop"/);
  assert.match(validateSteps([step({ dept: "tech", tool: "shoot" })], ctx).errors[0], /no tool table/);
  assert.equal(childMeta({ number: 1, repo: "kun", body: "<!-- kun: step=1; tool=shoot; repo=kun -->" }).tool, "shoot");
});
test("more than 8 steps is refused", () => {
  const e = validateSteps(Array.from({ length: 9 }, () => step()), ctx).errors;
  assert.ok(e.some((x) => /at most 8/.test(x)));
});
test("a cycle and a bad dependency are refused", () => {
  assert.ok(validateSteps([step({ depends_on: [2] }), step({ depends_on: [1] })], ctx).errors.some((x) => /cycle/.test(x)));
  const e = validateSteps([step({ depends_on: [1] }), step({ depends_on: [9] })], ctx).errors.join("|");
  assert.match(e, /depends on itself/);
  assert.match(e, /step 9, which does not exist/);
  assert.equal(topoOrder([[1], [0]]), null);
  assert.deepEqual(topoOrder([[1], [], [0]]), [1, 0, 2]);
});
test("a mandate hit becomes needs-owner", () => {
  const v = validateSteps([step({ title: "Deploy the site to production" }), step({ title: "Write tests" })], ctx);
  assert.deepEqual(v.errors, []);
  assert.match(v.steps[0].needsOwner, /production deploys/);
  assert.equal(v.steps[1].needsOwner, null);
});
test("parseSteps survives prose and fences; parseRef reads the forms", () => {
  assert.equal(parseSteps('Here:\n```json\n{"steps":[{"title":"a"}]}\n```').length, 1);
  assert.equal(parseSteps('[{"title":"a"},{"title":"b"}]').length, 2);
  assert.equal(parseSteps("no json"), null);
  assert.deepEqual(parseRef("databayt/mkan#5"), { repo: "mkan", n: 5 });
  assert.deepEqual(parseRef("256"), { repo: "kun", n: 256 });
});

const kid = (o) => childMeta({ state: "open", labels: [], repo: "kun", ...o });
test("pickNext: first unblocked in step order; skips needs-owner, running, review; limit 2", () => {
  const a = kid({ number: 1, step: 1, title: "a", state: "closed" });
  const b = kid({ number: 2, step: 2, title: "b", labels: ["needs-owner"] });
  const c = kid({ number: 3, step: 3, title: "c", body: "<!-- kun: depends=kun#1; lane=research -->" });
  const d = kid({ number: 4, step: 4, title: "d", body: "<!-- kun: depends=kun#2 -->" });
  assert.equal(pickNext([d, c, b, a]).pick.ref, "kun#3");
  assert.equal(c.lane, "research");
  assert.equal(pickNext([a, b, d]).pick, null); // d waits on needs-owner b
  assert.match(pickNext([a, b, d]).reason, /wait for the owner/);
  const r1 = kid({ number: 5, step: 5, title: "r1", labels: ["in-progress"] });
  const r2 = kid({ number: 6, step: 6, title: "r2", labels: ["in-progress"] });
  assert.match(pickNext([a, c, r1, r2]).reason, /2 children already running/);
  assert.equal(pickNext([a, c, r1]).pick, null); // a build runs in kun: nothing shares its tree
  assert.equal(pickNext([a, c, { ...r1, lane: "lookup" }]).pick.ref, "kun#3"); // both only read
  assert.equal(pickNext([a, c, { ...r1, repo: "mkan" }]).pick.ref, "kun#3");
  assert.equal(pickNext([kid({ number: 7, title: "x", labels: ["status:review"] })]).pick, null);
});
test("pickNext: all closed is done", () => {
  assert.equal(pickNext([kid({ number: 1, title: "a", state: "closed" })]).done, true);
});

function cli(args, fixture) {
  const dir = mkdtempSync(join(tmpdir(), "gabriel-plan-"));
  const env = { ...process.env };
  if (fixture) {
    const f = join(dir, "fx.json");
    writeFileSync(f, JSON.stringify(fixture));
    env.GABRIEL_FIXTURE = f;
  }
  const r = spawnSync("node", [GABRIEL, ...args], { encoding: "utf8", env });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const stepsFile = (steps) => {
  const f = join(mkdtempSync(join(tmpdir(), "gabriel-steps-")), "s.json");
  writeFileSync(f, JSON.stringify(steps));
  return f;
};
test("cli: plan --dry --steps-file prints the plan and opens nothing", () => {
  const f = stepsFile([step({ title: "Survey", lane: "research" }), step({ title: "Build it", depends_on: [1] }), step({ title: "Check it", depends_on: [2], lane: "mechanical" })]);
  const r = cli(["plan", "x", "--repo", "kun", "--dry", "--steps-file", f]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /3 steps/);
  assert.match(r.out, /\(after 2\)/);
  assert.match(r.out, /nothing opened/);
});
test("cli: an invalid plan exits non-zero naming the problems", () => {
  const r = cli(["plan", "x", "--dry", "--steps-file", stepsFile([step({ depends_on: [2] }), step({ depends_on: [1], dept: "zzz" })])]);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /cycle/);
  assert.match(r.err, /unknown department "zzz"/);
});
test("cli: plan next / status against a fixture; the parent closes when all are closed", () => {
  const fx = { children: { "kun#9": [
    { number: 1, repo: "kun", title: "one", state: "closed", step: 1, labels: ["dept:tech"] },
    { number: 2, repo: "kun", title: "two", state: "open", step: 2, labels: ["dept:tech"], body: "<!-- kun: depends=kun#1; lane=build -->" },
  ] } };
  assert.match(cli(["plan", "next", "kun#9"], fx).out, /next is kun#2 \(lane build\)/);
  const s = cli(["plan", "status", "kun#9"], fx);
  assert.match(s.out, /1 of 2 closed/);
  assert.doesNotMatch(s.out, /would close/);
  fx.children["kun#9"][1].state = "closed";
  assert.match(cli(["plan", "status", "kun#9"], fx).out, /would close kun#9/);
});

// ── score ──
const NOW = Date.parse("2026-12-04T12:00:00Z");
const SINCE = NOW - 7 * 864e5;
const day = (n) => new Date(NOW - n * 864e5).toISOString();
test("score: gate counts, outcome from the finish row, window respected", () => {
  const recs = [
    { k: "line", id: "a", ts: day(1), raw: "x", enhanced: "X!", dept: "tech", formula: "tech.lane.plan", sub: null, outcome: "pending", ms: 0 },
    { k: "finish", id: "a", outcome: "ok", ms: 4000 },
    { k: "line", id: "b", ts: day(2), raw: "y", enhanced: "y", dept: null, outcome: "pending", ms: 0 },
    { k: "finish", id: "b", outcome: "fallback", ms: 2000 },
    { k: "line", id: "c", ts: day(3), raw: "z", dept: "tech", sub: "ci", outcome: "fail", ms: 6000 },
    { k: "line", id: "old", ts: day(30), dept: "tech" },
    { k: "synced", id: "a" },
  ];
  const g = scoreGate(recs, SINCE, NOW);
  assert.equal(g.messages, 3);
  assert.equal(g.picked, 2);
  assert.equal(g.pickedPct, 66.7);
  assert.equal(g.formula, 1);
  assert.equal(g.sub, 1);
  assert.equal(g.refined, 1);
  assert.deepEqual(g.outcome, { pending: 0, ok: 1, fail: 1, fallback: 1 });
  assert.equal(g.medianMs, 4000);
  assert.deepEqual(g.byDept, { tech: 2, "(none)": 1 });
});
test("score: doors — chat and voice from the app ledger, cli from the resolver log", () => {
  const prompts = [
    { k: "line", id: "a", ts: day(1), source: "typed", dept: "tech" },
    { k: "line", id: "b", ts: day(1), source: "voice", dept: null },
    { k: "line", id: "c", ts: day(2), dept: "sales" },
    { k: "line", id: "old", ts: day(30), source: "voice", dept: "tech" },
    { k: "finish", id: "a", outcome: "ok" },
  ];
  const resolves = [
    { ts: day(1), route: "build", repos: ["machine"] },
    { ts: day(1), route: null, repos: [] },
    { ts: day(40), route: "build", repos: [] },
  ];
  const runs = [
    { ts: day(1), job: "hermes:bridge", lane: "build", status: "ok" },
    { ts: day(2), job: "hermes:bridge", lane: "build", status: "fail" },
    { ts: day(2), job: "queue:184", lane: "build", status: "ok" },
    { ts: day(2), job: "hermes:mkan-sprint-runner", status: "warn" },
  ];
  const d = scoreDoors(prompts, resolves, runs, SINCE, NOW);
  assert.deepEqual(d.typed, { asks: 2, routed: 2, routedPct: 100 });
  assert.deepEqual(d.voice, { asks: 1, routed: 0, routedPct: 0 });
  assert.deepEqual(d.cli, { asks: 2, routed: 1, routedPct: 50, repoPct: 50 });
  assert.deepEqual(d.hermes, { asks: 2, done: 1, donePct: 50 });
  assert.deepEqual(d.issue, { asks: 1, done: 1, donePct: 100 });
  assert.match(renderScore(scoreAll({ days: 7, now: NOW, prompts, resolves, runs, steps: [] })), /DOORS[\s\S]*cli\s+2 asks\s+lane 50%[\s\S]*hermes\s+2 asks\s+done 50%/);
});
test("score: empty gate does not divide by zero", () => {
  const g = scoreGate([], SINCE, NOW);
  assert.equal(g.messages, 0);
  assert.equal(g.pickedPct, null);
  assert.equal(g.medianMs, null);
});
test("score: runs per lane, fail rate, fable flag", () => {
  const rows = [
    { ts: day(1), lane: "build", status: "ok", model: "sonnet", model_actual: "claude-sonnet-5-5", tokens: 100, cost_usd: 0.5 },
    { ts: day(1), lane: "build", status: "fail", model: "sonnet", model_actual: "claude-fable-5-2", tokens: 50, cost_usd: 0.25 },
    { ts: day(2), lane: "free", status: "ok", tokens: 1000, cost_usd: 0 },
    { ts: day(2), status: "ok" },
    { ts: day(40), lane: "build", status: "fail" },
  ];
  const r = scoreRuns(rows, SINCE, NOW);
  assert.equal(r.runs, 3);
  assert.equal(r.fail, 1);
  assert.equal(r.fable, 1);
  assert.equal(r.tokens, 1150);
  assert.equal(r.cost, 0.75);
  assert.deepEqual(r.lanes.build, { runs: 2, fail: 1, tokens: 150, cost: 0.75, failPct: 50 });
  assert.equal(verdicts({ messages: 1, pickedPct: 100 }, r, { oldestOwnerHours: null }).fable, "red");
});
test("score: steps — counts, oldest needs-owner age, plan with every child closed but the parent open", () => {
  const iss = [
    { number: 1, state: "OPEN", labels: ["order-step", "needs-owner"], createdAt: day(3), body: "<!-- kun: parent=kun#9; step=1 -->" },
    { number: 2, state: "open", labels: ["order-step", "in-progress"], createdAt: day(1), body: "<!-- kun: parent=kun#9; step=2 -->" },
    { number: 3, state: "closed", labels: ["order-step"], createdAt: day(2), closedAt: day(1), body: "<!-- kun: parent=kun#8; step=1 -->" },
    { number: 4, state: "closed", labels: ["order-step"], createdAt: day(20), closedAt: day(19), body: "<!-- kun: parent=kun#7; step=1 -->" },
  ];
  const s = scoreSteps(iss, SINCE, NOW, (ref) => ref === "kun#8" || ref === "kun#9");
  assert.equal(s.opened, 3);
  assert.equal(s.closed, 1);
  assert.equal(s.open, 2);
  assert.equal(s.needsOwner, 1);
  assert.equal(s.oldestOwnerHours, 72);
  assert.equal(s.inProgress, 1);
  assert.deepEqual(s.stuckPlans, ["kun#8"]);
  assert.equal(verdicts({ messages: 0 }, { runs: 0, fable: 0 }, s).ownerWait, "warn");
});
test("cli: score --json against a fixture, and the text screen", () => {
  const dir = mkdtempSync(join(tmpdir(), "gscore-"));
  writeFileSync(join(dir, "p.jsonl"), JSON.stringify({ k: "line", id: "a", ts: new Date().toISOString(), dept: "tech", outcome: "ok", ms: 1000 }) + "\n");
  writeFileSync(join(dir, "r.jsonl"), JSON.stringify({ ts: new Date().toISOString(), lane: "build", status: "ok", tokens: 5, cost_usd: 0.1 }) + "\n");
  const fxf = join(dir, "fx.json");
  writeFileSync(fxf, JSON.stringify({ steps: [] }));
  const env = { ...process.env, GABRIEL_FIXTURE: fxf, GABRIEL_PROMPTS: join(dir, "p.jsonl"), GABRIEL_RUNS: join(dir, "r.jsonl") };
  const j = spawnSync("node", [GABRIEL, "score", "--json"], { encoding: "utf8", env });
  const sc = JSON.parse(j.stdout);
  assert.equal(sc.gate.messages, 1);
  assert.equal(sc.runs.lanes.build.runs, 1);
  assert.equal(sc.verdict.fable, "ok");
  const t = spawnSync("node", [GABRIEL, "score", "--days", "3"], { encoding: "utf8", env });
  assert.match(t.stdout, /last 3 days/);
  assert.match(t.stdout, /picked\s+100%/);
});

// ── plan --json (the Machine app's Jibril boundary, kun#263) ──
test("cli: plan --dry --json prints one object with steps, order and the raw input", () => {
  const input = [step({ title: "Survey", lane: "research" }), step({ title: "Build it", depends_on: [1] })];
  const r = cli(["plan", "x", "--repo", "kun", "--dry", "--json", "--steps-file", stepsFile(input)]);
  assert.equal(r.code, 0, r.err);
  const j = JSON.parse(r.out.split("\n").pop());
  assert.equal(j.ok, true);
  assert.equal(j.dry, true);
  assert.equal(j.repo, "kun");
  assert.equal(j.steps.length, 2);
  assert.deepEqual(j.steps[1].deps, [1]);
  assert.deepEqual(j.order, [0, 1]);
  assert.deepEqual(j.raw, input);
});
test("cli: an invalid plan with --json prints ok:false and the errors on stdout", () => {
  const r = cli(["plan", "x", "--dry", "--json", "--steps-file", stepsFile([step({ depends_on: [2] }), step({ depends_on: [1], dept: "zzz" })])]);
  assert.notEqual(r.code, 0);
  const j = JSON.parse(r.out.split("\n").pop());
  assert.equal(j.ok, false);
  assert.ok(j.errors.some((e) => /cycle/.test(e)));
  assert.ok(j.errors.some((e) => /unknown department "zzz"/.test(e)));
});
test("cli: plan status --json gives each child's state and blockers", () => {
  const fx = { children: { "kun#9": [
    { number: 1, repo: "kun", title: "one", state: "open", step: 1, labels: ["dept:tech"] },
    { number: 2, repo: "kun", title: "two", state: "open", step: 2, labels: ["dept:tech"], body: "<!-- kun: depends=kun#1; lane=build -->" },
  ] } };
  const j = JSON.parse(cli(["plan", "status", "kun#9", "--json"], fx).out.split("\n").pop());
  assert.equal(j.parent, "kun#9");
  assert.equal(j.total, 2);
  assert.equal(j.closed, 0);
  assert.equal(j.children[0].state, "ready");
  assert.equal(j.children[1].state, "blocked");
  assert.deepEqual(j.children[1].blockedBy, ["kun#1"]);
});
test("cli: after --, a leading 'status' or 'next' is part of the ask", () => {
  const r = cli(["plan", "--repo", "kun", "--dry", "--json", "--steps-file", stepsFile([step()]), "--", "status of the website redesign"]);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out.split("\n").pop()).ask, "status of the website redesign");
});
test("cli: opening a plan whose ask carries a secret is refused before anything is created", () => {
  const r = cli(["plan", "--repo", "kun", "--json", "--steps-file", stepsFile([step()]), "--", "deploy with GH_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123"]);
  assert.notEqual(r.code, 0);
  const j = JSON.parse(r.out.split("\n").pop());
  assert.equal(j.ok, false);
  assert.match(j.errors[0], /not opened/);
});

test("plan sweep: only parents whose every step is closed and which are still open", () => {
  const iss = [
    { state: "closed", body: "<!-- kun: parent=kun#8; step=1 -->" },
    { state: "closed", body: "<!-- kun: parent=kun#8; step=2 -->" },
    { state: "closed", body: "<!-- kun: parent=kun#9; step=1 -->" },
    { state: "open", body: "<!-- kun: parent=kun#9; step=2 -->" },
    { state: "closed", body: "<!-- kun: parent=kun#7; step=1 -->" },
    { state: "closed", body: "no block" },
  ];
  assert.deepEqual(stuckParents(iss, (ref) => ref !== "kun#7"), ["kun#8"]);
});

test("plan next: a step carries its department's rules; an unknown or odd name carries none", () => {
  const r = deptRules("tech");
  assert.match(r, /^\n\nThe tech department's rules:\n- /);
  assert.match(r, /main/);
  assert.equal(deptRules("nope"), "");
  assert.equal(deptRules("../x"), "");
  assert.equal(deptRules(null), "");
});

test("plan next: the step's run ticks its own acceptance box, only when it holds, and names the step in its commit", () => {
  const a = stepAcceptance("301", "kun");
  assert.match(a, /gh issue view 301 --repo databayt\/kun/);
  assert.match(a, /Refs databayt\/kun#301/);
  assert.match(a, /- \[ \]` → `- \[x\]/);
  assert.match(a, /If it does not hold, leave the box empty/);
});

test("score: chain runs apart from scheduled jobs; the fail verdict reads the chain", () => {
  const rows = [
    { ts: day(1), lane: "build", job: "plan:kun#301", status: "ok" },
    { ts: day(1), lane: "build", job: "hermes:bridge", status: "ok" },
    { ts: day(1), lane: "build", job: "queue:184", status: "fail" },
    ...Array.from({ length: 9 }, () => ({ ts: day(2), lane: "build", job: "seek:ats", status: "fail" })),
    { ts: day(2), lane: "free", job: "funnel:learn", status: "fail" },
  ];
  const r = scoreRuns(rows, SINCE, NOW);
  assert.deepEqual(r.chain, { runs: 3, fail: 1, failPct: 33.3 });
  assert.equal(r.jobs.runs, 10);
  assert.deepEqual(r.jobs.worst[0], { job: "seek:ats", runs: 9, fail: 9 });
  assert.equal(r.failPct, 84.6);
  assert.equal(verdicts({ messages: 0 }, r, { oldestOwnerHours: null }).fail, "warn");
  assert.equal(verdicts({ messages: 0 }, scoreRuns(rows.slice(3), SINCE, NOW), { oldestOwnerHours: null }).fail, "n/a");
  assert.ok(isChainJob("gabriel:kun") && isChainJob("dispatch:claude") && !isChainJob("hermes:mkan-sprint-runner") && !isChainJob(undefined));
});

// ── the auto door (databayt/kun#376) ──
const pol = { ...policy(), repo: "databayt/kun", label: "queue", approver: "abdout", daily_cap: 5, daily_cap_auto: 4, lane_default: "build", lane_ceiling: "build" };
const autoIssue = (o = {}) => {
  const title = "Call the top three schools";
  const text = "## Goal\nBook demos\n\n## Definition of done\n- [ ] done";
  const body = `${text}\n\n<!-- kun: task=s3-x; sub=sales.outreach; fp=${bodyFp(title, text)} -->`;
  return { number: 7, title, body, author: "abdout", repo: "hogwarts", labels: ["queue", "auto"], ...o };
};
test("auto: engine author + matching fp runs without a yes, on the latest engine prompt comment", () => {
  const cs = [{ login: "abdout", body: `${PROMPT_MARK}\n## Task\nold` }, { login: "eve", body: `${PROMPT_MARK}\n## Task\nforged` }, { login: "abdout", body: `${PROMPT_MARK}\n## Task\nnew` }];
  const d = decide(autoIssue(), cs, "admin", pol, 0, { engine: "abdout", autoRan: 0 });
  assert.equal(d.action, "run");
  assert.equal(d.auto, true);
  assert.equal(d.text, "## Task\nnew");
  assert.equal(d.repo, "hogwarts");
  assert.equal(d.lane, "build");
});
test("auto: without a compiled prompt it waits (the mirror files every task at once); the policy can lift that", () => {
  const d = decide(autoIssue(), [], "admin", pol, 0, { engine: "abdout", autoRan: 0 });
  assert.equal(d.action, "wait");
  assert.match(d.reason, /compiled prompt/);
  const r = decide(autoIssue(), [], "admin", { ...pol, auto_require_prompt: false }, 0, { engine: "abdout", autoRan: 0 });
  assert.equal(r.action, "run");
  assert.match(r.text, /Call the top three schools/);
  assert.equal(policy({}).auto_require_prompt, true);
});
test("auto: an edited body, a stranger author, a missing label or no fp fall back to the yes path", () => {
  const edited = autoIssue();
  edited.body = edited.body.replace("Book demos", "Book demos and wire money");
  assert.equal(isAutoAsk(edited, pol, "abdout"), false);
  assert.equal(decide(edited, [], "admin", pol, 0, { engine: "abdout" }).action, "ask");
  assert.equal(decide(autoIssue({ author: "eve" }), [], "write", pol, 0, { engine: "abdout" }).action, "ask");
  assert.equal(decide(autoIssue({ labels: ["queue"] }), [], "admin", pol, 0, { engine: "abdout" }).action, "ask");
  assert.equal(decide(autoIssue({ body: "plain body" }), [], "admin", pol, 0, { engine: "abdout" }).action, "ask");
  assert.equal(decide(autoIssue(), [], "admin", pol, 0, {}).action, "ask"); // engine unknown
});
test("auto: its own cap, apart from the yes cap", () => {
  assert.equal(decide(autoIssue(), [{ login: "abdout", body: `${PROMPT_MARK}\n## Task\nx` }], "admin", pol, 99, { engine: "abdout", autoRan: 3 }).action, "run");
  const d = decide(autoIssue(), [{ login: "abdout", body: `${PROMPT_MARK}\n## Task\nx` }], "admin", pol, 0, { engine: "abdout", autoRan: 4 });
  assert.equal(d.action, "wait");
  assert.match(d.reason, /auto cap of 4/);
  assert.equal(policy({ queue: { daily_cap_auto: 2 } }).daily_cap_auto, 2);
  assert.equal(policy({}).daily_cap_auto, 4);
});
test("auto: the mandate still refuses, and a closed-out issue is skipped", () => {
  assert.equal(decide(autoIssue({ labels: ["queue", "auto", "queue:done"] }), [], "admin", pol, 0, { engine: "abdout" }).action, "skip");
  const d = decide(autoIssue({ title: "Deploy to production" }), [], "admin", pol, 0, { engine: "abdout" });
  assert.equal(d.action, "ask");
});
test("auto: a metric that names publishing is not an ask to publish", () => {
  const title = "Call the top three schools";
  const text = "## Goal\nRewrite variants per platform\n\n## Metric\n- Publish success rate\n\n## Formula\n-";
  const cs = [{ login: "abdout", body: `${PROMPT_MARK}\n## Task\nx` }];
  const ok = decide(autoIssue({ body: `${text}\n\n<!-- kun: task=s3-x; sub=marketing.social; fp=${bodyFp(title, text)} -->` }), cs, "admin", pol, 0, { engine: "abdout", autoRan: 0 });
  assert.equal(ok.action, "run");
  const bad = decide(autoIssue({ title: "Publish the post to the page" }), cs, "admin", pol, 0, { engine: "abdout", autoRan: 0 });
  assert.equal(bad.action, "ask"); // our own task is never closed for a word
  assert.equal(decide({ ...autoIssue({ title: "Publish the post to the page" }), labels: ["queue"] }, cs, "admin", pol, 0, { engine: "abdout" }).action, "refuse"); // a teammate's ask still is
  assert.equal(mandateText("## Goal\nA\n\n## Metric\n- publish\n\n## Parent\nB").includes("publish"), false);
  assert.ok(mandateText("## Goal\nA\n\n## Metric\n- publish\n\n## Parent\nB").includes("## Parent"));
});
test("auto: a mandate word waits its turn, asks once, runs on yes and is held on no", () => {
  const title = "Publish success is counted";
  const text = "## Goal\nPublish success is counted\n\n## Definition of done\n- [ ] done";
  const issue = autoIssue({ title, body: `${text}\n\n<!-- kun: task=s3-x; fp=${bodyFp(title, text)} -->` });
  const go = (cs, o = {}) => decide(issue, cs, "admin", pol, 0, { engine: "abdout", autoRan: 0, ...o });
  const prompt = { login: "abdout", body: `${PROMPT_MARK}\n## Task\nx` };
  assert.equal(go([]).action, "wait"); // not its turn: no prompt yet, so 13 tasks do not ask at once
  const a = go([prompt]);
  assert.equal(a.action, "ask");
  const asked = { login: "abdout", body: `Gabriel: asked the owner. Ask fingerprint \`${a.fp}\`.` };
  assert.equal(go([prompt, asked]).action, "wait");
  const yes = go([prompt, asked, { login: "abdout", body: "yes" }]);
  assert.equal(yes.action, "run");
  assert.equal(yes.auto, true);
  assert.equal(go([prompt, asked, { login: "abdout", body: "no" }]).action, "hold");
  assert.equal(go([prompt, asked, { login: "eve", body: "yes" }]).action, "wait");
});
test("auto: a cut-off run is found, and private text stays off the issue", () => {
  const s = { running: { repo: "kun", n: 7, pid: 42 } };
  assert.equal(deadRun(s, () => true), null);
  assert.equal(deadRun(s, () => false).n, 7);
  assert.equal(deadRun({}, () => false), null);
  assert.equal(publicText("the check failed: 1 test", "plain"), "the check failed: 1 test");
  assert.equal(publicText("API_KEY=abcdefghijklmnop1234", "plain"), "plain");
});
test("auto: a stopped door waits, and a task that needs a person is skipped", () => {
  const cs = [{ login: "abdout", body: `${PROMPT_MARK}\n## Task\nx` }];
  assert.equal(decide(autoIssue(), cs, "admin", pol, 0, { engine: "abdout", stopped: "stopped" }).action, "wait");
  assert.equal(decide(autoIssue({ labels: ["queue", "auto", "needs:human"] }), cs, "admin", pol, 0, { engine: "abdout" }).action, "skip");
  assert.equal(stoppedWhy({ fails: 2 }), null);
  assert.match(stoppedWhy({ fails: 3 }), /3 tasks in a row/);
  assert.match(stoppedWhy({ red: "kun@abc" }), /CI is red/);
});
test("cli: queue tick against a fixture runs an auto issue and asks for a stranger's", () => {
  const stateDir = mkdtempSync(join(tmpdir(), "gabriel-state-"));
  const dir = mkdtempSync(join(tmpdir(), "gabriel-auto-"));
  const f = join(dir, "fx.json");
  const a = autoIssue();
  writeFileSync(f, JSON.stringify({ engine: "abdout", permissions: { abdout: "admin", eve: "write" }, issues: [{ ...a, repo: undefined }, { ...autoIssue({ number: 8, author: "eve" }), repo: undefined }], comments: { "7": [{ login: "abdout", body: `${PROMPT_MARK}\n## Task\nx` }] } }));
  const r = spawnSync("node", [GABRIEL, "queue", "tick", "--dry"], { encoding: "utf8", env: { ...process.env, GABRIEL_FIXTURE: f, GABRIEL_STATE: stateDir } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /#7 run \(auto\) lane=build/);
  assert.match(r.stdout, /#8 ask/);
});

// ── a plan the app runs step by step ──
test("settle: waits while CI runs, posts one verdict, and names what is missing", () => {
  const rows = [{ result: "HOLD", missing: ["CI is pending on the latest referencing commit"] }, { result: "PASS", missing: [] }, { result: "PASS", missing: [] }];
  const asked = [];
  let waits = 0;
  assert.deepEqual(settle((dry) => (asked.push(dry), rows.shift()), { wait: () => waits++ }), { accepted: true, missing: [] });
  assert.deepEqual([asked, waits], [[true, true, false], 1]);
  const box = { result: "HOLD", missing: ["CI is pending on it", "acceptance checklist 0/1 done"] };
  assert.deepEqual(settle(() => box, { wait: () => assert.fail("a box nobody ticked is not worth waiting for") }), { accepted: false, missing: box.missing });
  assert.equal(settle(() => ({ result: "HOLD", missing: ["CI is pending on it"] }), { wait: () => {}, tries: 3 }).accepted, false);
  const cut = [{ result: "HOLD", missing: ["CI is cancelled on the latest referencing commit"] }, { result: "PASS", missing: [] }, { result: "PASS", missing: [] }];
  assert.equal(settle(() => cut.shift(), { wait: () => {} }).accepted, true);
  assert.deepEqual(settle(() => ({ result: "skipped", why: "open challenge label" }), { wait: () => {} }).missing, ["open challenge label"]);
  assert.equal(settle(() => null, { wait: () => {} }).accepted, false);
});
test("judged: a call cut by its limit still sees the verdict it had posted", () => {
  const cut = { ok: false, out: "", err: "", timedOut: true };
  assert.equal(judged(cut, () => "accepted").result, "PASS");
  assert.equal(judged(cut, () => "closed").result, "error");
  assert.match(judged(cut, () => null).why, /too long/);
  assert.equal(judged({ out: "", err: "boom" }, () => "accepted").why, "boom");
  assert.equal(judged({ out: '{"results":[]}' }, () => "closed").result, "PASS");
  assert.equal(judged({ out: '{"results":[]}' }, () => null), null);
  assert.equal(judged({ out: '{"results":[{"result":"HOLD"}]}' }, () => "closed").result, "HOLD");
});
test("idleResult: one word for why nothing runs", () => {
  const k = (number, more = {}) => childMeta({ number, repo: "kun", title: "t", step: number, ...more });
  assert.equal(idleResult([k(1, { state: "closed" })]).result, "done");
  assert.deepEqual(idleResult([k(1, { labels: ["needs-owner"] })]), { result: "needs-owner", refs: ["kun#1"] });
  assert.deepEqual(idleResult([k(1, { labels: ["status:review"] }), k(2, { depends: ["kun#1"] })]), { result: "held", refs: ["kun#1"] });
  assert.equal(idleResult([k(1, { labels: ["in-progress"] })]).result, "busy");
  assert.equal(idleResult([]).result, "blocked");
});
test("cli: plan next --json ends with one object, for a step that is ready, a plan that is done and a step only the owner may do", () => {
  const kid1 = { number: 1, repo: "kun", title: "one", state: "open", step: 1, labels: ["dept:tech"] };
  const last = (fx) => {
    const r = cli(["plan", "next", "--json", "--", "kun#9"], { children: { "kun#9": [fx] } });
    assert.equal(r.code, 0, r.err);
    return JSON.parse(r.out.split("\n").pop());
  };
  const ready = last(kid1);
  assert.deepEqual([ready.ok, ready.result, ready.step], [true, "ready", { ref: "kun#1", title: "one", n: 1, lane: "build" }]);
  assert.equal(last({ ...kid1, state: "closed" }).result, "done");
  assert.equal(last({ ...kid1, labels: ["needs-owner"] }).result, "needs-owner");
  assert.deepEqual(JSON.parse(cli(["plan", "stop", "--json", "--", "kun#1"], {}).out), { ok: true, ref: "kun#1" });
});

test("plan change: a step that has not started gets the change in its issue; one that runs or is done does not", () => {
  const body = "Do it\n\n## Acceptance\n- [ ] proof\n\n<!-- kun: step=2; repo=kun -->";
  assert.equal(changedBody(body, "make it short"), "Do it\n\n## Acceptance\n- [ ] proof\n\n## Change from the person\nmake it short\n\n<!-- kun: step=2; repo=kun -->");
  assert.equal(changedBody("Do it", "x"), "Do it\n\n## Change from the person\nx\n");
  const child = (number, labels = [], state = "open") => ({ number, repo: "kun", title: "t", state, labels, step: number, body });
  const change = (n) => JSON.parse(cli(["plan", "change", "--json", "--", "kun#9", String(n), "make", "it", "short"], { children: { "kun#9": [child(1, [], "closed"), child(2), child(3, ["in-progress"])] } }).out);
  assert.deepEqual(change(2), { ok: true, ref: "kun#2", reason: null });
  assert.deepEqual(change(1), { ok: false, ref: "kun#1", reason: "closed" });
  assert.deepEqual(change(3), { ok: false, ref: "kun#3", reason: "running" });
  assert.deepEqual(change(8), { ok: false, ref: null, reason: "missing" });
});

test("publicPlan: a client-facing plan never shows the person's words, and phones and emails are masked everywhere", () => {
  const steps = [{ n: 1, dept: "support", title: "Call the parent on +249 91 234 5678", acceptance: "a reply from ahmed@gmail.com" }, { n: 2, dept: "tech", title: "Fix the login", acceptance: "a green test" }];
  const p = publicPlan("Ahmed's mother cannot log in", steps);
  assert.equal(p.ask, "A support request in 2 steps");
  assert.deepEqual(p.steps.map((s) => [s.title, s.acceptance]), [["Call the parent on [phone]", "a reply from [email]"], ["Fix the login", "a green test"]]);
  assert.equal(publicPlan("move the footer, ask 0912345678", [steps[1]]).ask, "move the footer, ask [phone]");
});

test("publicAnswer: a client's answer never reaches the issue, a phone is masked, and a key withholds the whole answer", () => {
  assert.doesNotMatch(publicAnswer("Ahmed's mother pays on Sunday", "support"), /Ahmed/);
  assert.equal(publicAnswer("the cause is line 12; ask +249 91 234 5678", "tech"), "the cause is line 12; ask [phone]");
  assert.doesNotMatch(publicAnswer("API_KEY=abcdefghijklmnop1234", "tech"), /abcdefgh/);
});

test("keepAnswer: what the issue does not say is on this computer, whole and for its owner only", () => {
  const dir = mkdtempSync(join(tmpdir(), "answers-"));
  const file = keepAnswer("databayt/kun", 12, { ok: true, result: "Ahmed's mother pays on Sunday" }, dir);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).text, "Ahmed's mother pays on Sunday");
  assert.equal(statSync(file).mode & 0o077, 0);
});

test("answerIn: the last answer Gabriel wrote, without its receipt and its line of facts", () => {
  const body = "<!-- kun:receipt -->\nArtifacts: the answer below.\n\nGabriel:\n\nThe login\n\nis safe.\n\n— lane research · opus · 4 turns\n— evidence: note";
  assert.deepEqual(answerIn(["yes", "Gabriel (the run did not finish):\n\nran out\n\n— lane build · x", body, "thanks"]), { ok: true, text: "The login\n\nis safe." });
  assert.deepEqual(answerIn(["Gabriel (the run did not finish):\n\nran out\n\n— lane build · x"]), { ok: false, text: "ran out" });
  assert.equal(answerIn(["yes"]), null);
});

test("resultsJSON: the whole answer here comes first, and a step with none is still named", () => {
  const kids = ["kun#1", "kun#2", "kun#3"].map((ref, i) => ({ ref, title: `step ${i + 1}`, state: "closed", labels: [], depends: [] }));
  const here = (ref) => (ref === "kun#1" ? { ok: true, text: "whole" } : null);
  const said = (ref) => (ref === "kun#3" ? null : { ok: false, text: "cut" });
  const out = resultsJSON("kun#9", kids, here, said);
  assert.deepEqual(out.steps.map((s) => [s.text, s.ok, s.here, s.answered]), [["whole", true, true, true], ["cut", false, false, true], ["", false, false, false]]);
});

test("cli: an answer kept by a run is read back whole, not as its public issue says it", () => {
  const state = mkdtempSync(join(tmpdir(), "state-"));
  for (const repo of ["databayt/kun", "kun"]) {
    keepAnswer(repo, 1, { ok: true, result: `whole, from ${repo}` }, join(state, "answers"));
    const fx = { children: { "kun#9": [{ number: 1, repo: "kun", title: "one", state: "closed", step: 1, labels: ["dept:sales"] }] }, answers: { "kun#1": ["Gabriel:\n\ncut\n\n— lane research"] } };
    const file = join(state, "fx.json");
    writeFileSync(file, JSON.stringify(fx));
    const out = spawnSync(process.execPath, [GABRIEL, "plan", "results", "--json", "--", "kun#9"], { encoding: "utf8", env: { ...process.env, GABRIEL_FIXTURE: file, GABRIEL_STATE: state } });
    const [step] = JSON.parse(out.stdout.trim().split("\n").pop()).steps;
    assert.deepEqual([step.here, step.ok, step.dept, step.text], [true, true, "sales", `whole, from ${repo}`]);
  }
});

test("a step's agent is checked, shown, and read back from its issue", () => {
  const v = validateSteps([step({ lane: "research", agent: "codex" }), step()], ctx);
  assert.deepEqual([v.errors, v.steps[0].agent, v.steps[1].agent], [[], "codex", null]);
  assert.match(validateSteps([step({ lane: "build", agent: "codex" })], ctx).errors.join(), /may only read/);
  assert.equal(childMeta({ repo: "kun", number: 1, title: "x", body: "<!-- kun: parent=kun#9; step=1; lane=research; agent=codex; repo=kun -->" }).agent, "codex");
});
