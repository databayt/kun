// autopilot.test.mjs — run: node --test .claude/scripts/autopilot.test.mjs
// Every side effect is a stub on ctx; nothing here touches GitHub, claude or the real packs.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { choose, planDept, execute, runAll, turnOn, turnOff, statusRows, laneOfJob, headsOf, DEPARTMENTS } from "./autopilot.mjs"

const F = (id, header = {}) => ({ id, header: { id, label: { en: id }, route: "do", gate: null, slots: {}, ...header } })
const opt = (id, score, data = "own") => ({ id, score, data, role: "next" })
const okFill = (extra = {}) => ({ prompt: "P", route: "do", data: "own", missing: [], ...extra })

function mkCtx({ options, formulas, fills = {}, ap = {}, state = {}, lanes = {}, exam = null } = {}) {
  const calls = { ensure: [], run: [], write: [] }
  const st = { ...state }
  return {
    calls,
    root: "/x", cwd: () => "/x", now: () => new Date("2026-12-02T10:00:00"),
    pack: () => ({ name: "t", autopilot: { enabled: true, decision: null, allow: formulas.map((f) => f.id), max_runs_per_day: 2, ...ap } }),
    team: () => ({ people: [{ login: "abdout", github: "abdout", lead_of: ["t"] }, { login: "aseel", github: null, lead_of: ["t"] }] }),
    engine: () => ({ jobs: { $lanes: { "autopilot:": "build", ...lanes }, $lane_default: "build" } }),
    subs: () => ({}),
    formulas: () => ({ formulas }),
    board: () => ({ options }),
    fill: (_d, id) => fills[id] ?? okFill(),
    readState: () => st,
    writeState: (_d, s) => { calls.write.push(s); Object.assign(st, s) },
    ensureIssue: (i) => { calls.ensure.push(i); return { number: 7, ref: "databayt/kun#7" } },
    runClaude: (...a) => { calls.run.push(a); return { status: 0 } },
    ...(exam ? { examGate: (id) => exam[id] ?? { ok: true, reasons: [] } } : {}),
  }
}

test("an empty allow-list runs nothing", () => {
  const c = mkCtx({ options: [opt("a", 1)], formulas: [F("a")], ap: { allow: [] } })
  assert.notEqual(planDept(c, "t").action, "pick")
})

test("picks the highest eligible option", () => {
  const c = mkCtx({ options: [opt("a", 1), opt("b", 2)], formulas: [F("a"), F("b")] })
  assert.equal(planDept(c, "t").formula, "b")
})

test("a formula on the allow-list still needs the exam: a failed grade is skipped, with its reason", () => {
  const exam = { b: { ok: false, reasons: ["1 held-out prompts, need at least 5"] } }
  const c = mkCtx({ options: [opt("a", 1), opt("b", 2)], formulas: [F("a"), F("b")], exam })
  const p = planDept(c, "t")
  assert.equal(p.formula, "a")
  assert.deepEqual(p.skipped, [["b", "exam: 1 held-out prompts, need at least 5"]])
  const none = planDept(mkCtx({ options: [opt("b", 2)], formulas: [F("b")], exam }), "t")
  assert.equal(none.action, "none")
  assert.equal(statusRows(mkCtx({ options: [], formulas: [F("a"), F("b")], exam })).find((r) => r.dept === "tech").eligible, 1)
})

test("gated top option is the waiting path: one issue, no run", () => {
  const c = mkCtx({ options: [opt("g", 5), opt("a", 1)], formulas: [F("g", { gate: "script", label: { en: "Review the script" } }), F("a")] })
  const p = planDept(c, "t")
  assert.equal(p.action, "waiting")
  assert.equal(p.issue.title, "t: waiting on you — Review the script")
  assert.equal(p.issue.for, "abdout")
  execute(c, p)
  assert.equal(c.calls.ensure.length, 1)
  assert.equal(c.calls.run.length, 0)
  execute(c, p) // a second tick the same day does not open a second issue
  assert.equal(c.calls.ensure.length, 1)
})

test("skips plan route, missing ask slot, private data off claude, allow-list", () => {
  const formulas = [F("plan", { route: "plan" }), F("miss"), F("priv"), F("notallowed"), F("good")]
  const fills = { miss: okFill({ missing: ["login"] }), priv: okFill({ data: "private" }) }
  const c = mkCtx({ options: [opt("plan", 9), opt("miss", 8), opt("priv", 7), opt("notallowed", 6), opt("good", 1)], formulas, fills, ap: { allow: ["plan", "miss", "priv", "good"] }, lanes: { "autopilot:": "free" } })
  const p = planDept(c, "t")
  assert.equal(p.formula, "good")
  const why = Object.fromEntries(p.skipped)
  assert.equal(why.plan, "plan route")
  assert.match(why.miss, /missing login/)
  assert.match(why.priv, /private data/)
  assert.equal(why.notallowed, "not in allow-list")
})

test("private data is fine on a claude lane", () => {
  const c = mkCtx({ options: [opt("priv", 1, "private")], formulas: [F("priv")], fills: { priv: okFill({ data: "private" }) } })
  assert.equal(planDept(c, "t").formula, "priv")
})

test("nothing eligible", () => {
  const c = mkCtx({ options: [opt("plan", 1)], formulas: [F("plan", { route: "plan" })] })
  assert.equal(planDept(c, "t").action, "none")
})

test("daily cap", () => {
  const c = mkCtx({ options: [opt("a", 1)], formulas: [F("a")], state: { date: "2026-12-02", count: 2 } })
  const p = planDept(c, "t")
  assert.equal(p.action, "capped")
  execute(c, p)
  assert.equal(c.calls.run.length, 0)
  const yesterday = mkCtx({ options: [opt("a", 1)], formulas: [F("a")], state: { date: "2026-12-01", count: 2 } })
  assert.equal(planDept(yesterday, "t").action, "run")
})

test("a real run opens the issue, runs the agent, records state", () => {
  const c = mkCtx({ options: [opt("a", 1)], formulas: [F("a")] })
  execute(c, planDept(c, "t"))
  assert.equal(c.calls.ensure[0].title, "autopilot t: a")
  const [dept, job, prompt] = c.calls.run[0]
  assert.equal(dept, "t"); assert.equal(job, "autopilot:t")
  assert.match(prompt, /Refs #7/); assert.match(prompt, /never approve\/publish\/send\/spend\/deploy/)
  assert.equal(c.calls.write.at(-1).count, 1)
})

test("dry-run executes nothing, even for a disabled department", () => {
  const c = mkCtx({ options: [opt("a", 1)], formulas: [F("a")], ap: { enabled: false } })
  const lines = runAll(c, { dept: "tech", dryRun: true })
  assert.match(lines.join("\n"), /WOULD RUN a/)
  assert.deepEqual(c.calls, { ensure: [], run: [], write: [] })
  assert.match(runAll(c, { dept: "tech" }).join("\n"), /off/) // not a dry run: a disabled dept stays off
  assert.equal(c.calls.run.length, 0)
})

test("lane + heads", () => {
  assert.equal(laneOfJob({ jobs: { $lanes: { "autopilot:": "build" } } }, "autopilot:tech"), "build")
  const team = { people: [{ login: "m", lead_of: ["content"] }, { login: "z", lead_of: ["video"] }] }
  assert.deepEqual(headsOf(team, "marketing", { content: { parent: "marketing" } }).map((p) => p.login), ["m"])
})

test("on refuses without a decision under .claude/memory/decisions/, off flips back", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-"))
  fs.mkdirSync(path.join(root, ".claude/memory/decisions"), { recursive: true })
  fs.mkdirSync(path.join(root, "departments/tech"), { recursive: true })
  const pack = path.join(root, "departments/tech/pack.json")
  fs.writeFileSync(pack, '{\n  "name": "tech",\n  "autopilot": {"enabled": false, "decision": null, "allow": [], "max_runs_per_day": 2},\n  "x": [1]\n}\n')
  fs.writeFileSync(path.join(root, "elsewhere.md"), "x")
  fs.writeFileSync(path.join(root, ".claude/memory/decisions/d.md"), "x")
  const ctx = { root, cwd: () => root, packFile: (d) => path.join(root, "departments", d, "pack.json") }
  assert.throws(() => turnOn(ctx, "tech", undefined), /needs --decision/)
  assert.throws(() => turnOn(ctx, "tech", "elsewhere.md"), /under \.claude\/memory\/decisions/)
  assert.throws(() => turnOn(ctx, "tech", ".claude/memory/decisions/missing.md"), /not found/)
  assert.equal(JSON.parse(fs.readFileSync(pack)).autopilot.enabled, false)
  turnOn(ctx, "tech", ".claude/memory/decisions/d.md")
  const on = JSON.parse(fs.readFileSync(pack))
  assert.equal(on.autopilot.enabled, true); assert.equal(on.autopilot.decision, ".claude/memory/decisions/d.md"); assert.deepEqual(on.x, [1])
  turnOff(ctx, "tech")
  assert.equal(JSON.parse(fs.readFileSync(pack)).autopilot.enabled, false)
})

test("the real packs: all eight carry a disabled autopilot block", () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..")
  for (const d of DEPARTMENTS) {
    const ap = JSON.parse(fs.readFileSync(path.join(root, "departments", d, "pack.json"), "utf8")).autopilot
    assert.equal(ap?.enabled, false, d)
    assert.equal(ap.max_runs_per_day, 2)
  }
})
