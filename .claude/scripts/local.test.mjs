// node --test .claude/scripts/local.test.mjs — Jibril's local model client: every failure is { ok: false }, never a guess (kun#298).
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDecision, checkOrder, inventedNumbers, localBrief, localOrder, decideSchema, localDecide, localJSON, localSplit, loopback } from "./lib/local.mjs";

const depts = [{ name: "tech", description: "Build." }, { name: "sales", description: "Sell." }];
const reply = (value, extra = {}) => async () => ({ ok: true, json: async () => ({ choices: [{ finish_reason: "stop", message: { content: typeof value === "string" ? value : JSON.stringify(value) }, ...extra }] }) });
const d = (o) => ({ why: "x", kind: "delegate", dept: "tech", route: "quick", reply: "", ...o });

test("only this computer is ever called", async () => {
  for (const u of ["http://127.0.0.1:8091", "http://localhost:1", "http://[::1]:1"]) assert.equal(loopback(u), true, u);
  for (const u of ["https://example.com", "http://127.0.0.1.example.com", "http://x@127.0.0.1", "http://10.0.0.2", "nope"]) assert.equal(loopback(u), false, u);
  let called = false;
  const r = await localJSON([], {}, { url: "http://example.com", fetch: async () => { called = true; } });
  assert.equal(r.ok, false);
  assert.equal(called, false);
});

test("server down, http error, bad json, cut off and timeout are failures", async () => {
  const run = (fetch) => localDecide({ text: "x", depts }, { fetch });
  assert.equal((await run(async () => { throw new TypeError("fetch failed"); })).error, "not reachable");
  assert.equal((await run(async () => ({ ok: false, status: 503 }))).error, "http 503");
  assert.equal((await run(reply("{oops"))).error, "bad json");
  assert.equal((await run(reply(d(), { finish_reason: "length" }))).error, "cut off");
  assert.equal((await run(async () => { throw Object.assign(new Error(), { name: "TimeoutError" }); })).error, "timeout");
  assert.equal((await run(reply(d({ kind: "deploy" })))).ok, false);
});

test("a value outside the lists is unsure, and the gate's department stands", () => {
  assert.equal(checkDecision(d({ dept: "legal" }), { depts }).kind, "unsure");
  assert.equal(checkDecision(d({ route: "yolo" }), { depts }).kind, "unsure");
  assert.equal(checkDecision(d({ kind: "answer", reply: " " }), { depts }).kind, "unsure");
  assert.equal(checkDecision(d({ kind: "split" }), { depts, kinds: ["delegate", "unsure"] }), null);
  assert.equal(checkDecision(d({ dept: "tech" }), { depts, dept: "sales" }).dept, "sales");
  assert.deepEqual(decideSchema({ depts, dept: "sales" }).properties.dept.enum, ["sales"]);
});

test("a good reply is a decision; the request has no tools", async () => {
  let body;
  const r = await localDecide({ text: "fix it", depts }, { fetch: async (u, o) => { body = JSON.parse(o.body); return reply(d())(); } });
  assert.deepEqual(r.decision, { kind: "delegate", dept: "tech", route: "quick", reply: "" });
  assert.equal(body.tools, undefined);
  assert.equal(body.chat_template_kwargs.enable_thinking, false);
});

test("split steps carry the repo and are left for validateSteps to judge", async () => {
  const r = await localSplit({ ask: "a", repo: "mkan", depts }, { fetch: reply({ steps: [{ title: "Do a", dept: "tech", lane: "build", depends_on: [], acceptance: "done" }] }) });
  assert.equal(r.steps[0].repo, "mkan");
});

const call = (name, args) => ({ type: "function", function: { name, arguments: JSON.stringify(args) } });
const give = (department, task, after) => call("delegate", { department, task, route: "plan", done_when: "done", after });

test("tool mode: one delegate is a hand-over, two departments are a split, talk never beats work", () => {
  assert.equal(checkOrder([give("tech", "a")], { depts }).kind, "delegate");
  assert.equal(checkOrder([give("tech", "a"), give("tech", "b")], { depts }).kind, "delegate");
  const s = checkOrder([give("tech", "a", [1, 5]), give("sales", "b", [1, 2])], { depts, repo: "mkan" });
  assert.equal(s.kind, "split");
  assert.deepEqual(s.parts.map((p) => p.depends_on), [[], [1]]);
  assert.equal(s.parts[1].repo, "mkan");
  assert.equal(checkOrder([call("reply", { text: "hi" }), give("tech", "a")], { depts }).kind, "delegate");
  assert.equal(checkOrder([call("not_sure", { question: "what?" })], { depts }).kind, "unsure");
  assert.equal(checkOrder([call("ask_arabic", { text: "x" })], { depts }).kind, "arabic");
});

test("tool mode: an unknown tool or department, broken arguments or no call at all is a failure", async () => {
  for (const bad of [[call("shell", { cmd: "ls" })], [give("legal", "a")], [give("tech", " ")], [{ function: { name: "delegate", arguments: "{" } }], [], undefined]) assert.equal(checkOrder(bad, { depts }), null);
  const r = await localOrder({ text: "x", depts }, { fetch: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "I will do it" } }] }) }) });
  assert.equal(r.ok, false);
});

test("a brief that states a number the person never wrote is refused", async () => {
  assert.deepEqual(inventedNumbers("٣٠٠ طالب", "300 students, 4 payments"), ["4"]);
  const run = (v) => localBrief({ text: "quote for 300 students" }, { fetch: reply(v) });
  assert.equal((await run({ task: "Quote for 300 students", details: ["6000 SAR"], missing: [] })).ok, false);
  assert.equal((await run({ task: "Quote for 300 students", details: [], missing: ["start date"] })).ok, true);
});
