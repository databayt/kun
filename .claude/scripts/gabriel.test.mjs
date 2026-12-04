// gabriel.test.mjs — run: node --test .claude/scripts/gabriel.test.mjs
// Covers `gabriel plan`: the pure validation, ordering and next-pick, and the CLI against a
// GABRIEL_FIXTURE (no network, nothing opened).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { validateSteps, topoOrder, pickNext, childMeta, parseSteps, parseRef, policy } from "./gabriel.mjs";

const GABRIEL = join(dirname(fileURLToPath(import.meta.url)), "gabriel.mjs");
const ctx = { depts: ["tech", "marketing"], subs: { copywriting: { parent: "marketing" } }, formulas: ["tech.lane.plan"], patterns: policy().ask_patterns, repo: "kun" };
const step = (o = {}) => ({ title: "Do a thing", dept: "tech", lane: "build", acceptance: "tests pass", depends_on: [], ...o });

test("a good plan validates and orders", () => {
  const v = validateSteps([step(), step({ title: "Then", depends_on: [1], dept: "copywriting", formula: "tech.lane.plan" })], ctx);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.order, [0, 1]);
  assert.equal(v.steps[1].dept, "marketing");
  assert.equal(v.steps[1].sub, "copywriting");
});
test("unknown dept, formula and lane are refused; judge needs the owner", () => {
  const e = validateSteps([step({ dept: "nope" }), step({ formula: "x.y" }), step({ lane: "fable" }), step({ lane: "judge" })], ctx).errors.join("|");
  assert.match(e, /unknown department "nope"/);
  assert.match(e, /unknown formula "x.y"/);
  assert.match(e, /lane "fable"/);
  assert.match(e, /judge needs the owner/);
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
  assert.equal(pickNext([a, c, r1]).pick.ref, "kun#3");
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
