import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runClassify, validateVerdict, formulaMarkdown, MAX_TRIES } from "./classify.mjs";
import { rawFile } from "./lib.mjs";

const okScrub = (_s, t) => ({ ok: true, results: t.map(() => ({ ok: true, hits: [] })) });
const blockScrub = (_s, t) => ({ ok: false, results: t.map(() => ({ ok: false, hits: [{ kind: "name" }] })) });
const FORMULA = { task: "Fix the login page so a teacher with a valid PIN can sign in.", context: "A teacher reports the sign-in button does nothing.", references: ["guide: login", "src/components/auth"], constraints: ["No names or PINs."], deliverable: "A commit on main.", acceptance: ["The button signs a valid teacher in", "A test covers it"] };
const verdict = (o = {}) => ({ kind: "change", topic: "login", tier: 2, guideSlug: "login", confidence: 0.8, reason: "the button is broken", formula: FORMULA, ...o });
const uncovered = () => ({ tier: 1, guideSlug: "contact", kbEntry: null, covered: false });
const covered = () => ({ tier: 0, guideSlug: "login", kbEntry: null, covered: true });

function setup({ door = "report", text = "ما قادر ادخل بكلمة السر", caseExtra = {}, reading = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "classify-"));
  process.env.SUPPORT_CACHE_ROOT = path.join(root, "cache");
  const stateDir = path.join(root, "state"); fs.mkdirSync(stateDir);
  const id = "alabidae-20261205-001";
  const c = { id, school: "alabidae", issue: null, url: null, title: "[login] x", topic: "login", stage: "ingest", lane: "human", tier: 1, openedAt: "2026-12-05T10:00:00.000Z", slaDueAt: "2026-12-05T10:30:00.000Z", waitingOn: "human", draftPath: null, updatedAt: "x", door, senderRole: "TEACHER", inboxId: "in1", media: null, readAt: null, ...caseExtra };
  fs.writeFileSync(path.join(stateDir, "cases.json"), JSON.stringify({ cases: [c] }));
  fs.mkdirSync(path.dirname(rawFile("alabidae", id)), { recursive: true });
  fs.writeFileSync(rawFile("alabidae", id), JSON.stringify({ id, school: "alabidae", chat: "door:" + door, door, text, scrubbedText: text, inboxId: "in1" }));
  if (reading) { const d = path.join(root, "cache", "alabidae", "readings"); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, id + ".md"), reading); }
  const calls = { lane: [], spawn: [], fetch: [] };
  const o = {
    stateDir, token: "tok", base: "https://x.test", flags: { intake: true, live: false, post: false }, triage: uncovered,
    now: () => new Date("2026-12-05T11:00:00.000Z"), scrub: okScrub,
    lane: (l, p, x) => { calls.lane.push({ l, p, x }); return { ok: true, text: JSON.stringify(verdict()) }; },
    spawn: (cmd, args) => { calls.spawn.push([cmd, ...args]); return { status: 0, stdout: JSON.stringify({ ok: true, dry: true, steps: [{ n: 1 }, { n: 2 }] }) + "\n" }; },
    fetch: async (url, init) => { calls.fetch.push({ url, ...init, body: JSON.parse(init.body) }); return { ok: true, status: 200 }; },
  };
  const cases = () => JSON.parse(fs.readFileSync(path.join(stateDir, "cases.json"), "utf8")).cases;
  const meta = () => JSON.parse(fs.readFileSync(path.join(stateDir, "cases-meta.json"), "utf8"));
  const raw = () => JSON.parse(fs.readFileSync(rawFile("alabidae", id), "utf8"));
  return { id, o, calls, cases, meta, raw, root, run: (x = {}) => runClassify({ ...o, ...x }) };
}

test("covered by a guide or live KB entry: guide, stage draft, no lane call, PATCH guide", async () => {
  const s = setup(); s.o.triage = covered;
  const r = await s.run();
  assert.equal(s.calls.lane.length, 0); assert.equal(r.guide, 1);
  const [c] = s.cases();
  assert.equal(c.kind, "guide"); assert.equal(c.stage, "draft"); assert.equal(c.tier, 0); assert.equal(c.waitingOn, "agent");
  assert.deepEqual(s.raw().triage, { tier: 0, guideSlug: "login", covered: true });
  assert.deepEqual(s.calls.fetch.map((x) => [x.method, x.body]), [["PATCH", { id: "in1", status: "guide" }]]);
  assert.equal(s.calls.spawn.length, 0);
});

test("haiku verdict change: diagnose, formula md (0600), outbox issue body = formula, gabriel --dry, PATCH change", async () => {
  const s = setup({ reading: "# Reading\n\n## Images\n\nLogin page, error shown" });
  const r = await s.run();
  assert.equal(r.change, 1);
  assert.equal(s.calls.lane.length, 1);
  assert.equal(s.calls.lane[0].l, "haiku"); assert.equal(s.calls.lane[0].x.stage, "classify");
  assert.match(s.calls.lane[0].p, /Login page, error shown/); assert.match(s.calls.lane[0].p, /ما قادر ادخل/); assert.doesNotMatch(s.calls.lane[0].p, /\{\{/);
  const [c] = s.cases();
  assert.equal(c.kind, "change"); assert.equal(c.stage, "diagnose"); assert.equal(c.tier, 2); assert.equal(c.topic, "login"); assert.equal(c.formulaBlocked, false);
  const md = formulaMarkdown(FORMULA);
  const pf = path.join(s.root, "cache", "alabidae", "prompts", s.id + ".md");
  assert.equal(fs.readFileSync(pf, "utf8"), md + "\n"); assert.equal(fs.statSync(pf).mode & 0o777, 0o600);
  assert.match(md, /## Acceptance\n- \[ \] The button signs a valid teacher in\n- \[ \] A test covers it$/);
  const issue = fs.readFileSync(path.join(s.root, "cache", "alabidae", "outbox", s.id + "-issue.md"), "utf8");
  assert.match(issue, /^DRY-RUN/); assert.ok(issue.includes("\n\n" + md + "\n\n<!-- case:alabidae/20261205/001 -->"));
  assert.deepEqual(s.raw().triage, { tier: 2, guideSlug: "login", covered: false });
  const g = s.calls.spawn[0];
  assert.match(g[1], /gabriel\.mjs$/); assert.equal(g[2], "plan"); assert.ok(g[3].includes("Fix the login page") && g[3].includes("A test covers it"));
  assert.ok(g.includes("--dry") && g.includes("--json") && g[g.indexOf("--repo") + 1] === "hogwarts");
  assert.deepEqual(s.meta()[s.id].plan, { dry: true, steps: 2, id: null });
  assert.deepEqual(s.calls.fetch[0].body, { id: "in1", status: "change" });
});

test("a posting mode creates the issue with the formula as its body and PATCHes the number", async () => {
  const s = setup();
  const fx = path.join(s.root, "fx.json"); fs.writeFileSync(fx, "{}");
  process.env.SUPPORT_GH_FIXTURE = fx; process.env.SUPPORT_GH_POSTS = fx + ".posts.jsonl";
  try { await s.run({ flags: { intake: true, live: false, post: true } }); } finally { delete process.env.SUPPORT_GH_FIXTURE; delete process.env.SUPPORT_GH_POSTS; }
  const posts = fs.readFileSync(fx + ".posts.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const create = posts.find((p) => p.args[0] === "issue" && p.args[1] === "create");
  assert.ok(create.input.startsWith(formulaMarkdown(FORMULA)));
  assert.equal(s.cases()[0].issue, 9999);
  assert.deepEqual(s.calls.fetch[0].body, { id: "in1", status: "change", issueNumber: 9999 });
});

test("scrub blocks the formula: formulaBlocked, file still written, issue not posted, gabriel not called", async () => {
  const s = setup();
  await s.run({ scrub: blockScrub });
  const [c] = s.cases();
  assert.equal(c.formulaBlocked, true); assert.equal(c.waitingOn, "human");
  assert.ok(fs.existsSync(path.join(s.root, "cache", "alabidae", "prompts", s.id + ".md")));
  assert.match(fs.readFileSync(path.join(s.root, "cache", "alabidae", "outbox", s.id + "-issue.md"), "utf8"), /^BLOCKED/);
  assert.equal(s.calls.spawn.length, 0);
});

test("invalid verdict three times: gives up (classifyTries 3, waiting on a human), no retry storm", async () => {
  const s = setup(); s.o.lane = (l, p, x) => { s.calls.lane.push({ l }); return { ok: true, text: '{"kind":"maybe"}' }; };
  for (let k = 0; k < 5; k++) await s.run();
  assert.equal(s.calls.lane.length, MAX_TRIES);
  const [c] = s.cases();
  assert.equal(c.classifyTries, 3); assert.equal(c.waitingOn, "human"); assert.equal(c.stage, "ingest");
  assert.match(s.meta()[s.id].note, /gave up/);
  assert.equal(s.calls.fetch.length, 0);
});

test("intake off and not live: no lane call, case stays at ingest, one log line", async () => {
  const s = setup(); const logs = [];
  await s.run({ flags: { intake: false, live: false, post: false }, log: (x) => logs.push(x) });
  assert.equal(s.calls.lane.length, 0); assert.equal(s.cases()[0].stage, "ingest"); assert.equal(s.calls.fetch.length, 0);
  assert.equal(logs.filter((x) => /intake and live are off/.test(x)).length, 1);
  await s.run({ flags: { intake: false, live: true, post: false } }); // live alone also opens the lane
  assert.equal(s.calls.lane.length, 1);
});

test("waits for media: unread media is not a candidate until readAt or three read tries", async () => {
  const s = setup({ caseExtra: { media: { image: 1, video: 0, audio: 0, file: 0 } } });
  assert.equal((await s.run()).candidates, 0);
  const t = setup({ caseExtra: { media: { image: 1, video: 0, audio: 0, file: 0 }, readTries: 3 } });
  assert.equal((await t.run()).candidates, 1);
});

test("kind both routes like change; guide verdict from haiku routes to draft with a private formula but no issue", async () => {
  const s = setup(); s.o.lane = () => ({ ok: true, text: "```json\n" + JSON.stringify(verdict({ kind: "both", tier: 3 })) + "\n```" });
  await s.run();
  assert.equal(s.cases()[0].stage, "fix"); assert.equal(s.cases()[0].tier, 3);
  const g = setup(); g.o.lane = () => ({ ok: true, text: JSON.stringify(verdict({ kind: "guide", tier: 0 })) });
  await g.run();
  assert.equal(g.cases()[0].stage, "draft");
  assert.ok(fs.existsSync(path.join(g.root, "cache", "alabidae", "prompts", g.id + ".md")));
  assert.ok(!fs.existsSync(path.join(g.root, "cache", "alabidae", "outbox", g.id + "-issue.md")));
  assert.equal(g.calls.spawn.length, 0);
});

test("--dry-run lists candidates and writes nothing; PATCH is never sent", async () => {
  const s = setup();
  const r = await s.run({ dryRun: true });
  assert.equal(r.candidates, 1); assert.equal(s.calls.lane.length, 0); assert.equal(s.calls.fetch.length, 0);
  assert.equal(s.cases()[0].stage, "ingest");
});

test("validateVerdict is strict about enum, tier and formula fields", () => {
  assert.ok(validateVerdict(verdict()).ok);
  for (const bad of [verdict({ kind: "x" }), verdict({ tier: 4 }), verdict({ tier: 1.5 }), verdict({ topic: "pizza" }), verdict({ confidence: 2 }), verdict({ formula: { ...FORMULA, acceptance: [] } }), verdict({ formula: { ...FORMULA, task: "" } }), null])
    assert.ok(validateVerdict(bad).error, JSON.stringify(bad)?.slice(0, 60));
});

test("a school with no roster keeps the work order in the outbox for a person, even when posting is on", async () => {
  const s = setup();
  const fx = path.join(s.root, "fx.json"); fs.writeFileSync(fx, "{}");
  process.env.SUPPORT_GH_FIXTURE = fx; process.env.SUPPORT_GH_POSTS = fx + ".posts.jsonl";
  try { await s.run({ flags: { intake: true, live: false, post: true }, hasRoster: () => false }); } finally { delete process.env.SUPPORT_GH_FIXTURE; delete process.env.SUPPORT_GH_POSTS; }
  const posts = fs.existsSync(fx + ".posts.jsonl") ? fs.readFileSync(fx + ".posts.jsonl", "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  assert.equal(posts.filter((p) => p.args[0] === "issue" && p.args[1] === "create").length, 0);
  const [c] = s.cases();
  assert.equal(c.issue, null); assert.equal(c.waitingOn, "human");
});
