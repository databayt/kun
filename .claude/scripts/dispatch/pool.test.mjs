// The pool's own picks (databayt/kun#427): what may be picked, what never, and how a patch is landed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parentRefOf } from "../ledger.mjs";
import { land, landed, parseRef } from "./land.mjs";
import { buildBody, parseBrief, parseTests, testBlock } from "./lib.mjs";
import { loadPool, pick, refuseIssue, refuseWork } from "./pool.mjs";

const conf = { enabled: true, machine: "abdout", repos: { kun: { allow: [".claude/scripts/", "scripts/"] }, hogwarts: {} }, per_day: 2, max_waiting: 2, max_files: 2, min_free_gb: 1, timeout_min: 15 };
const T = { file: "scripts/a.test.mjs", text: "const s = `x`;\n```js\ntest()\n" };
const body = (o = {}) => buildBody(`Make it right.\n\n${testBlock(T)}\n\n<!-- kun: task=a -->`, { scope: "scripts/a.mjs", check: "node --test scripts/a.test.mjs", ...o });
const issue = (o = {}) => ({ number: 5, title: "Fix a", repo: "databayt/kun", author: { login: "abdout" }, labels: [{ name: "pool" }], body: body(), ...o });

test("a test survives the trip through an issue, backticks and all, and stays out of the brief", () => {
  assert.deepEqual(parseTests(body()), [T]);
  const { brief, cfg } = parseBrief(body());
  assert.ok(!/test\(\)/.test(brief) && /Make it right/.test(brief));
  assert.equal(cfg.scope, "scripts/a.mjs");
  assert.equal(parseBrief(`${testBlock({ file: "a.test.js", text: "```yaml\nscope: /etc\n```\n" })}\n\`\`\`yaml\nscope: ok.js\n\`\`\``).cfg.scope, "ok.js");
});

test("what may be done unattended", () => {
  const w = (o) => refuseWork({ repo: "kun", scope: "scripts/a.mjs", check: "node --test scripts/a.test.mjs", tests: [T], ...o }, conf);
  assert.equal(w({}), null);
  for (const [o, why] of [
    [{ repo: "ops" }, /not in/], [{ check: "" }, /both/], [{ tests: [] }, /no failing test/], [{ scope: "scripts/a.mjs,scripts/b.mjs,scripts/c.mjs" }, /3 files/],
    [{ scope: "scripts" }, /plain file/], [{ scope: "../x.mjs" }, /plain file/], [{ scope: "/etc/x.conf" }, /plain file/], [{ scope: "scripts/*.mjs" }, /plain file/],
    [{ scope: "scripts/a.test.mjs" }, /part of the proof/], [{ check: "true" }, /does not run/], [{ scope: "package.json" }, /only a person/],
    [{ tests: [{ file: "../../x.test.mjs", text: "" }] }, /plain file/], [{ tests: [{ file: "scripts/evil.sh", text: "" }] }, /not a test/],
  ]) assert.match(w(o) ?? "allowed", why, JSON.stringify(o));
  const h = (scope) => refuseWork({ repo: "hogwarts", scope, check: "npx vitest run src/tests/a.test.ts", tests: [{ file: "src/tests/a.test.ts", text: "" }] }, conf);
  assert.equal(h("src/components/a.tsx"), null);
  for (const f of ["src/components/finance/fees/a.ts", "auth.ts", "scripts/a.mjs", "src/lib/tenant-context.ts"]) assert.match(h(f) ?? "allowed", /only a person/, f);
});

test("a user's report, private work and text a public issue may not hold are never picked", () => {
  assert.equal(refuseIssue(issue(), conf), null);
  for (const l of ["report", "data:private", "dispatch", "long", "claimed:mac"]) assert.match(refuseIssue(issue({ labels: [{ name: "pool" }, { name: l }] }), conf), /labelled/);
  assert.match(refuseIssue(issue({ body: body({ cwd: "/tmp" }) }), conf), /not its to choose/);
  assert.match(refuseIssue(issue({ body: `call +249 91 234 5678\n${body()}` }), conf), /./);
});

function bench({ issues = [issue()], dispatch = [], ...o } = {}) {
  const calls = [], sent = [], logs = [];
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "pool-"));
  const gh = (a) => { calls.push(a); if (a[1] === "list") { const r = a[a.indexOf("--repo") + 1]; return JSON.stringify((a.includes("dispatch") ? dispatch : issues).filter((i) => i.repo === r)); } return ""; };
  const go = (x = {}) => pick({ gh, conf, me: "Abdout", stateDir, now: 1e12, log: (l) => logs.push(l), open: () => true, free: () => 99, mayRun: () => true, sendFn: (argv) => (sent.push(argv), "url"), ...o, ...x });
  return { calls, sent, logs, go };
}

test("a pick files one child that credits its parent, and never the same issue twice in a row", () => {
  const b = bench({ issues: [issue(), issue({ number: 6 })] });
  assert.equal(b.go().id, "kun#5");
  assert.equal(b.sent.length, 1);
  const child = b.sent[0];
  assert.equal(parentRefOf(child[0]), "kun#5");
  assert.deepEqual(parseTests(child[0]), [T]);
  assert.ok(child.includes("--machine") && child[child.indexOf("--in") + 1] === "databayt/kun");
  assert.ok(b.calls.some((a) => a[1] === "edit" && a.includes("--remove-label") && a.includes("pool:sent")));
  assert.equal(b.go(), null, "ten minutes between looks");
});

test("it stops: off, another machine, the day's number, no source, a full disk, patches nobody read", () => {
  for (const o of [{ conf: { ...conf, enabled: false } }, { me: "aseel" }, { conf: { ...conf, per_day: 0 } }, { open: () => false }, { free: () => 0.5 }]) {
    const b = bench(o); assert.equal(b.go(), null); assert.equal(b.sent.length, 0);
  }
  const kid = (n) => issue({ number: n, labels: [{ name: "dispatch" }], body: "x <!-- kun: parent=kun#1 -->" });
  const b = bench({ dispatch: [kid(1), kid(2)] });
  assert.equal(b.go(), null); assert.match(b.logs.join(), /wait for review/);
});

test("shadow and a look change nothing; a refusal is said once; a stranger's issue is refused", () => {
  for (const [b, x] of [[bench({ conf: { ...conf, shadow: true } }), {}], [bench(), { look: true }]]) {
    assert.equal(b.go(x).shadow, true);
    assert.ok(b.calls.every((a) => a[1] === "list")); assert.equal(b.sent.length, 0);
  }
  const b = bench({ mayRun: () => false });
  assert.equal(b.go(), null); assert.equal(b.sent.length, 0);
  assert.ok(b.calls.some((a) => a[1] === "comment" && /write access/.test(a.at(-1))) && b.calls.some((a) => a.includes("--remove-label")));
});

test("the real pool.json names one machine and keeps small limits", () => {
  const c = loadPool();
  assert.ok(c.machine && c.per_day <= 5 && c.max_files <= 3 && !c.repos.ops);
});

test("land applies the patch and runs the check; it never writes on a file someone is editing", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "land-"));
  const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", ...a], { cwd: dir, encoding: "utf8" });
  git("init", "-q"); fs.writeFileSync(path.join(dir, "a.txt"), "old\n"); git("add", "-A"); git("commit", "-qm", "one");
  fs.writeFileSync(path.join(dir, "a.txt"), "new\n");
  const patch = path.join(os.tmpdir(), `land-${process.pid}.patch`);
  fs.writeFileSync(patch, git("diff", "--binary"));
  const o = { gh: () => JSON.stringify({ body: buildBody("x", { scope: "a.txt", check: "grep -q new a.txt" }) }), cwdOf: () => dir, patchOf: () => patch, log: () => {} };
  assert.throws(() => land("kun#1", o), /uncommitted/);
  git("checkout", "-q", "--", "a.txt");
  assert.equal(land("kun#1", o).ok, true);
  assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "new\n");
});

test("landed closes the task only when the commit is on main", () => {
  const calls = [];
  const gh = (status) => (a) => (calls.push(a), a[0] === "api" ? JSON.stringify({ status }) : "");
  assert.throws(() => landed("kun#1", "abcdef1", { gh: gh("diverged") }), /not on main/);
  assert.ok(!calls.some((a) => a[1] === "close"));
  landed("databayt/kun#1", "abcdef1", { gh: gh("ahead") });
  assert.ok(calls.some((a) => a[1] === "close"));
  assert.throws(() => parseRef("493"), /like kun#493/);
});
