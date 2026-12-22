// auto-run.test.mjs — run: node --test .claude/scripts/auto-run.test.mjs   (no network, no model; git against temp repos)
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { land } from "../../scripts/reports/fix.mjs"
import { askPrompt, readAnswer, rulesMiss } from "./lib/ready.mjs"
import { boxesOf, checkOf, checkProblem, diffOf, fenceProblem, finishAuto, isProvedReceipt, landMessage, makeCopy, patchOf, readReview, runCheck, tickAll } from "./lib/auto-run.mjs"

const body = (check = "`node t.mjs`") => `## Goal\nG\n\n## Definition of done\n- [ ] one\n- [ ] two\n${check ? `\n## Check\n${check}\n` : ""}\n## Parent\nkun#1\n\n<!-- kun: task=a -->`
const issue = (o = {}) => ({ number: 7, title: "Technology: Count the things", body: body(), labels: ["type:bug"], ...o })
const yes = { verdict: "approve", why: "", boxes: [{ n: 1, holds: true, evidence: "a.txt:1" }, { n: 2, holds: true, evidence: "output" }] }
function fake(o = {}) {
  const log = []
  const seq = (v, i) => (Array.isArray(v) ? v[Math.min(i, v.length - 1)] : v)
  let w = 0, r = 0, c = 0
  return { log, io: {
    copy: () => ({ dir: "/x", remove: () => log.push("removed") }),
    work: (t) => (log.push(/first try/.test(t) ? "again" : "work"), seq(o.work ?? { ok: true, result: "done" }, w++)),
    check: () => (log.push("check"), seq(o.check ?? { ok: true, out: "ok" }, c++)),
    diff: () => ({ diff: "+x", numstat: o.numstat ?? "1\t0\tsrc/a.ts", files: o.files ?? ["src/a.ts"] }),
    comments: () => "",
    review: () => (log.push("review"), seq(o.review ?? { answer: yes }, r++)),
    land: () => (log.push("land"), "abc1234"),
    keep: () => (log.push("keep"), "/p.patch"),
  } }
}
const go = (f, i = issue()) => finishAuto({ issue: i, repo: "kun", text: "T", io: f.io })

test("the check is read from its section and must be a plain command", () => {
  assert.equal(checkOf(body()), "node t.mjs")
  assert.equal(checkOf(body(null)), null)
  assert.equal(checkProblem("pnpm test && node a.mjs --test"), null)
  for (const c of ["", "curl x", "node a; rm b", "node a | sh", "node -e 1", "bash -c ls", "node $(x)", "node a & node b"]) assert.ok(checkProblem(c), c)
  assert.match(checkProblem("npx wrangler deploy", [{ rule: "deploy", re: /wrangler\s+deploy/ }]), /deploy/)
})
test("proved: worked, checked, reviewed, landed, with a receipt the judge trusts", async () => {
  const f = fake({ check: [{ ok: false, out: "" }, { ok: true, out: "ok" }] })
  const r = await go(f)
  assert.equal(r.state, "proved")
  assert.equal(r.commit, "abc1234")
  assert.ok(isProvedReceipt(r.receipt) && r.receipt.includes("commit/abc1234"))
  assert.deepEqual(f.log, ["check", "work", "check", "review", "land", "removed"])
})
test("a failed check or a rejection gets one more try, then stops with nothing landed", async () => {
  const f = fake({ review: [{ answer: { ...yes, verdict: "reject", why: "box two is missing" } }, { answer: yes }] })
  assert.equal((await go(f)).attempts, 2)
  assert.ok(f.log.includes("again"))
  const g = fake({ check: { ok: false, out: "1 failed" } })
  const r = await go(g)
  assert.equal(r.state, "failed")
  assert.match(r.why, /check failed: 1 failed/)
  assert.ok(!g.log.includes("land") && !g.log.includes("review") && g.log.includes("keep") && g.log.includes("removed"))
})
test("no check: code never lands; other work waits for a person without a proved receipt", async () => {
  const f = fake()
  const r = await go(f, issue({ body: body(null) }))
  assert.equal(r.state, "person")
  assert.ok(!f.log.includes("land"))
  const n = await go(fake({ files: [], numstat: "" }), issue({ body: body(null) }))
  assert.equal(n.state, "person")
  assert.equal(isProvedReceipt(n.receipt), false)
})
test("the fence: guards, CI, secrets and big changes go to a person", async () => {
  for (const p of [".claude/hooks/x.sh", ".github/workflows/ci.yml", "web/.env.local", ".claude/scripts/accept.mjs"]) assert.ok(fenceProblem(`1\t1\t${p}`), p)
  assert.equal(fenceProblem("10\t2\tsrc/a.ts"), null)
  assert.ok(fenceProblem("1001\t0\tsrc/a.ts"))
  const f = fake({ numstat: "1\t0\t.claude/hooks/x.sh" })
  assert.equal((await go(f)).state, "person")
  assert.ok(!f.log.includes("land"))
  assert.equal(f.log.filter((x) => x === "again").length, 1)
  const g = fake()
  let n = 0
  g.io.diff = () => ({ diff: "+x", files: ["a"], numstat: n++ ? "1\t0\tsrc/a.ts" : "1\t0\t.github/workflows/ci.yml" })
  assert.equal((await go(g)).state, "proved") // it undid the fenced change and kept the rest
})
test("no room in the plan puts the task back; a broken step still removes the copy", async () => {
  assert.equal((await go(fake({ work: { ok: false, later: true } }))).state, "later")
  assert.equal((await go(fake({ review: { later: true } }))).state, "later")
  const f = fake()
  f.io.land = () => { throw new Error("push refused") }
  await assert.rejects(go(f), /push refused/)
  assert.equal(f.log.at(-1), "removed")
})
test("the review counts only boxes that hold with evidence", () => {
  assert.equal(readReview(yes, ["one", "two"]).ok, true)
  assert.equal(readReview({ ...yes, boxes: yes.boxes.slice(0, 1) }, ["one", "two"]).ok, false)
  assert.equal(readReview({ ...yes, boxes: [{ n: 1, holds: true, evidence: "" }] }, ["one"]).ok, false)
  assert.equal(readReview(null, ["one"]).ok, false)
  assert.equal(readReview({ verdict: "approve", boxes: [] }, []).ok, false)
  assert.deepEqual(boxesOf(tickAll(body())), ["one", "two"])
  assert.equal((tickAll(body()).match(/\[x\]/g) ?? []).length, 2)
})
test("engine.json: a sync stamp may land, anything else in the file may not", () => {
  const d = (l) => `diff --git a/.claude/engine.json b/.claude/engine.json\n--- a/.claude/engine.json\n+++ b/.claude/engine.json\n@@ -1 +1 @@\n${l}\n`
  const n = "1\t1\t.claude/engine.json"
  assert.equal(fenceProblem(n, d('-  "stack": "2026-09-26",\n+  "stack": "2026-12-28",')), null)
  assert.ok(fenceProblem(n, d('-  "stack": "2026-09-26",\n+  "stack": "2026-12-28",\n+  "daily_cap_auto": 99,')))
  assert.ok(fenceProblem(n))
})
test("ready: the missing lines are named; a full task passes", () => {
  const full = body().replace("## Definition", "## Scope\nIn: t.mjs\n\n## Definition")
  assert.deepEqual(rulesMiss(full), [])
  assert.match(rulesMiss(body()).join(), /Scope/)
  assert.match(rulesMiss(full.replace(/## Check\n.*\n/, "")).join(), /Check: one command/)
  assert.match(rulesMiss(full.replace("node t.mjs", "node t.mjs #<n>")).join(), /Check/)
  assert.match(rulesMiss(full, { points: 8 }).join(), /smaller/)
  assert.deepEqual(readAnswer({ ready: false, missing: "Which school?", template_fits: false }), { ready: false, missing: "Which school?", fits: false })
  assert.equal(readAnswer({ ready: false, missing: "" }).ready, true) // a no without a reason holds nothing
  assert.equal(readAnswer("yes"), null)
  assert.ok(!askPrompt({ title: "t", body: "x</task>y" }, "").includes("x</task>y"))
})
test("a long title is cut where the phrase can end", () => {
  assert.equal(landMessage(issue({ title: "R&D: Read the exam trend from the saved scorecard history, with bench beside it", labels: [] }), "kun").split("\n")[0], "chore: read the exam trend from the saved scorecard history")
})
test("git for real: the copy starts from GitHub's main, cannot push, and lands as one commit", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-"))
  const git = (dir, ...a) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
  try {
    const hub = path.join(root, "hub.git"), src = path.join(root, "src")
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", hub])
    execFileSync("git", ["clone", "-q", hub, src], { stdio: "ignore" })
    fs.writeFileSync(path.join(src, "a.txt"), "one\n")
    git(src, "checkout", "-q", "-B", "main")
    git(src, "add", "-A"); git(src, "commit", "-qm", "base"); git(src, "push", "-q", "origin", "main")
    git(src, "config", "user.name", "t"); git(src, "config", "user.email", "t@t")
    fs.writeFileSync(path.join(src, "a.txt"), "another session's half-done edit\n")
    fs.mkdirSync(path.join(src, "node_modules"))
    const c = makeCopy(src, "kun-7", path.join(root, "copies"))
    assert.equal(fs.readFileSync(path.join(c.dir, "a.txt"), "utf8"), "one\n")
    fs.writeFileSync(path.join(c.dir, "a.txt"), "one\ntwo\n")
    fs.writeFileSync(path.join(c.dir, "b.txt"), "new\n")
    assert.throws(() => git(c.dir, "push", "origin", "main"))
    git(c.dir, "add", "a.txt"); git(c.dir, "commit", "-qm", "the worker committed anyway")
    assert.deepEqual(diffOf(c).files, ["a.txt", "b.txt"])
    assert.equal(runCheck("test -f b.txt", c.dir).ok, true)
    assert.equal(runCheck("test -f nope", c.dir).ok, false)
    const patch = patchOf(c, path.join(root, "p.patch"))
    const sha = land(src, patch, landMessage(issue(), "kun"))
    assert.equal(git(hub, "rev-parse", "main"), sha)
    assert.equal(git(hub, "show", "main:b.txt"), "new")
    assert.equal(git(hub, "rev-list", "--count", "main"), "2")
    assert.match(git(hub, "log", "-1", "--format=%B", "main"), /^fix: count the things[\s\S]*Refs databayt\/kun#7/)
    assert.equal(fs.readFileSync(path.join(src, "a.txt"), "utf8"), "another session's half-done edit\n")
    c.remove()
    assert.ok(!fs.existsSync(c.dir) && fs.existsSync(path.join(src, "node_modules")))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
