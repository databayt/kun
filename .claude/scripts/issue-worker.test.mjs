// The machine's end of the opened-issue queue (databayt/kun#630): what it takes, what it asks, and what it puts back.
import assert from "node:assert/strict";
import test from "node:test";
import { handle, room, shaped, step } from "./dispatch/issue-worker.mjs";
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
