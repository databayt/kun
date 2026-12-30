#!/usr/bin/env node
// sub-tick.mjs — the morning cron of the sub-department sprints (databayt/kun#376).
//
//   node .claude/scripts/sub-tick.mjs tick [--dry-run] [--json] [--now [--sub <dept.sub>] [--day <YYYY-MM-DD>]]
//       --now is the start by hand: no gate, one sub, and a sprint that has not begun yet when --day names a day in it.
//       For every enrolled sub (engine.json -> jobs.sub-tick.subs; default sales.outreach, marketing.social):
//       find its sub-sprint for today (departments/sprint.json), pick the next open task issue, compile its
//       prompt onto the issue (prompt.mjs compile --post) and add the labels `queue` + `auto` if missing.
//       gabriel.mjs then runs it on its own queue tick (the launchd plist runs `gabriel.mjs queue tick` right
//       after this). The job is a 15-minute heartbeat: before picking, the gate (job-schedule.mjs decide) reads the
//       merged schedule (engine.json jobs.sub-tick.schedule <- ~/.claude/state/sub-tick/config.json), gathers facts
//       and decides auto | time | interval. Not now -> prints why, writes ~/.claude/state/sub-tick/status.json and
//       exits 75 (job-run.sh records `defer`, not a failure). One issue per sub per go (state: ~/.claude/state/sub-tick.json).
//       Exit 0 when there is nothing to do; exit 1 only when a step failed.
//
// The pick: tasks that have an issue and are still open, whose `after` tasks are all closed; highest priority
// first (P0..P3), then the order in the sprint file. An issue that already carries a terminal queue label
// (queue:done / failed / refused / running / asked), is in review or in progress, or was ticked before is skipped.
// The prompt is compiled BEFORE the labels, so gabriel never sees a `queue` + `auto` issue without one.
// --dry-run reads GitHub and the sprint file and writes nothing. Node built-ins only.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { askPrompt, backText, readAnswer, rulesMiss } from "./lib/ready.mjs"
import { fileURLToPath } from "node:url"
import { loadSprints, currentSubSprints, today as todayStr } from "./sprint.mjs"
import { compileIssue, loadFormula, makeGh, parseMarker } from "./prompt.mjs"
import { tooOld } from "./gabriel.mjs"
import { decide, gatherFacts, loadSchedule, mergeSchedule, parseDf, parseIdle, parsePower, statusFile } from "./job-schedule.mjs"

export { decide }

const SELF = fileURLToPath(import.meta.url)
const ROOT = path.resolve(path.dirname(SELF), "../..")
export const DEFAULT_SUBS = ["sales.outreach", "marketing.social"]
const PRIORITIES = ["P0", "P1", "P2", "P3"]
// `needs:human` is a durable human gate (a QR scan, a delete, a deploy): the cron never picks it and never re-adds `auto`.
const TERMINAL = ["queue:done", "queue:failed", "queue:refused", "queue:running", "queue:asked", "status:review", "in-progress", "needs:human", "not-ready"]
const WANT = ["queue", "auto"]

const readJson = (p, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"))
  } catch {
    return d
  }
}
export const enrolledSubs = (root = ROOT) => {
  const s = readJson(path.join(root, ".claude", "engine.json"), {})?.jobs?.["sub-tick"]?.subs
  return Array.isArray(s) && s.length ? s.filter((x) => typeof x === "string") : DEFAULT_SUBS
}
// The interval of the `interval` mode (engine.json -> jobs.sub-tick.schedule.every_hours; default 4).
export const everyHours = (root = ROOT) => {
  const h = Number(loadSchedule("sub-tick", root).every_hours)
  return Number.isFinite(h) && h > 0 ? h : 4
}
export const stateFile = () => process.env.SUB_TICK_STATE || path.join(os.homedir(), ".claude", "state", "sub-tick.json")
const prioRank = (p) => (PRIORITIES.includes(p) ? PRIORITIES.indexOf(p) : 9)
const refOf = (t) => {
  const m = /^([a-z0-9][a-z0-9-]*)#(\d+)$/.exec(t?.issue ?? "")
  return m ? { owner: "databayt", repo: m[1], n: Number(m[2]) } : null
}
const refStr = (r) => r.repo + "#" + r.n

// Pure: the next task to run in a sub-sprint. view(ref) -> { state, labels } | null (live issue); ticked = refs done before.
// Returns { pick: task|null, reason }.
export function pickNext(sprint, view, ticked = [], cutoff = null) {
  const byId = new Map((sprint.tasks ?? []).map((t) => [t.id, t]))
  const seen = new Map()
  const live = (t) => {
    const r = refOf(t)
    if (!r) return null
    const k = refStr(r)
    if (!seen.has(k)) seen.set(k, view(r))
    return seen.get(k)
  }
  const closed = (id) => {
    const d = byId.get(id)
    if (!d) return true // a task of another sprint that left this file counts as done
    if (d.state === "closed") return true
    return live(d)?.state === "closed"
  }
  const order = (sprint.tasks ?? []).map((t, i) => ({ t, i })).sort((a, b) => prioRank(a.t.priority) - prioRank(b.t.priority) || a.i - b.i)
  let open = 0
  let blocked = 0
  let old = 0
  for (const { t } of order) {
    const r = refOf(t)
    if (!r || t.state === "closed") continue
    if (ticked.includes(refStr(r))) continue
    const v = live(t)
    if (!v || v.state === "closed") continue
    if (tooOld(v, cutoff)) {
      old++
      continue
    }
    open++
    if (v.labels.some((l) => TERMINAL.includes(l))) continue
    if (!(t.after ?? []).every(closed)) {
      blocked++
      continue
    }
    return { pick: t, reason: "next open task (" + t.priority + ")" }
  }
  return { pick: null, reason: open ? (blocked ? blocked + " open tasks wait on their `after`" : "every open task is in flight or finished") : old ? "every open task is from before " + cutoff + ", the day the door starts" : "no open task issues" }
}

// One tick. io: { gh, compile, today, state: {read(), write(obj)} }. Returns { rows, errors }.
export function tick({ doc, subs, io, dry = false, every = 24, cutoff = null }) {
  const day = io.today()
  const now = io.now ? io.now() : Date.now()
  // launchd may fire a few minutes early or late: half an hour of slack under the interval
  const gapMs = Math.max(0, every - 0.5) * 3600000
  const st = io.state.read()
  const rows = []
  const errors = []
  for (const sub of subs) {
    const sp = currentSubSprints(doc, day, sub)[0]
    if (!sp) {
      rows.push({ sub, action: "skip", reason: "no sub-sprint for " + day })
      continue
    }
    const mine = st[sub] ?? { day: null, ticked: [] }
    const last = mine.at ? Date.parse(mine.at) : null
    const recent = every >= 24 ? mine.day === day && !!mine.issue : last != null && now - last < gapMs
    if (recent) {
      rows.push({ sub, action: "skip", reason: (every >= 24 ? "already ran today (" : "ran under " + every + " h ago (") + mine.issue + ")", issue: mine.issue })
      continue
    }
    try {
      // The ready check stands between the sprint and the queue: a task that is not ready goes back with the missing line named,
      // and the next one gets the turn. At most five go back in one tick.
      const back = []
      let pick, reason, ready
      for (let i = 0; i < 6; i++) {
        ;({ pick, reason } = pickNext(sp, (r) => io.gh.view(r), [...(mine.ticked ?? []), ...back], cutoff))
        if (!pick || !io.ready) break
        ready = io.ready(refOf(pick), pick)
        if (ready.later) { pick = null; reason = "the ready check had no answer, next pass tries again"; break }
        if (!ready.missing.length) break
        const k = refStr(refOf(pick))
        back.push(k)
        rows.push({ sub, action: "not-ready", issue: k, title: pick.title, reason: ready.missing.join("; ") })
        if (!dry) io.sendBack(refOf(pick), ready.missing)
        pick = null
        reason = "five tasks were not ready"
      }
      if (!pick) {
        rows.push({ sub, action: "skip", reason })
        continue
      }
      const ref = refOf(pick)
      const live = io.gh.view(ref)
      const missing = WANT.filter((l) => !live.labels.includes(l))
      const row = { sub, action: dry ? "would-pick" : "picked", issue: refStr(ref), task: pick.id, title: pick.title, priority: pick.priority, labels: missing, reason }
      if (!dry) {
        io.compile(ref, ready?.fits === false) // the prompt first, then the labels
        if (missing.length) io.gh.addLabels(ref, missing)
        st[sub] = { day, at: new Date(now).toISOString(), issue: refStr(ref), ticked: [...(mine.ticked ?? []), refStr(ref)] }
        io.state.write(st)
      }
      rows.push(row)
    } catch (e) {
      errors.push(sub + ": " + e.message)
      rows.push({ sub, action: "error", reason: e.message })
    }
  }
  return { rows, errors }
}
function render(rows, dry) {
  const L = [(dry ? "sub-tick (dry run)" : "sub-tick") + ": " + rows.length + " subs"]
  for (const r of rows) L.push("  " + r.sub.padEnd(20) + r.action.padEnd(11) + (r.issue ? r.issue + "  " : "") + (r.title ? r.title + "  " : "") + (r.labels?.length ? "[+" + r.labels.join(" +") + "]  " : "") + (r.action === "picked" || r.action === "would-pick" ? "" : r.reason ?? ""))
  return L.join("\n")
}

// ── cli ────────────────────────────────────────────────────────────────────
function runTests() {
  let pass = 0
  const fails = []
  const t = (name, fn) => {
    try {
      fn()
      pass++
      console.log("  ok  " + name)
    } catch (e) {
      fails.push(name)
      console.log("  FAIL " + name + ": " + e.message)
    }
  }
  const ok = (c, m) => {
    if (!c) throw new Error(m)
  }
  const task = (id, o = {}) => ({ id, dept: "sales", repo: "hogwarts", title: id, priority: "P2", after: [], issue: "hogwarts#" + (100 + Number(id.replace(/\D/g, "") || 0)), state: "open", ...o })
  const sp = (tasks) => ({ number: 3, sub: "sales.outreach", start: "2026-12-06", end: "2026-12-19", tasks })
  const doc = (tasks) => ({ sprints: [sp(tasks)] })
  const mkIo = (live, st = {}) => {
    const calls = { compile: [], labels: [], writes: 0 }
    const io = {
      today: () => "2026-12-12",
      gh: { view: (r) => live[refStr(r)] ?? null, addLabels: (r, l) => calls.labels.push([refStr(r), l]) },
      compile: (r) => calls.compile.push(refStr(r)),
      state: { read: () => st, write: (o) => (calls.writes++, Object.assign(st, o)) },
    }
    return { io, calls, st }
  }
  const open = (labels = []) => ({ state: "open", labels })
  t("ready check: a task that is not ready goes back and the next one gets the turn", () => {
    const d = doc([task("t1", { priority: "P0" }), task("t2")])
    const live = Object.fromEntries(d.sprints[0].tasks.map((x) => [x.issue, open()]))
    const run = (ready, dry = false) => {
      const { io, calls } = mkIo(live)
      const sent = []
      const plain = []
      io.ready = ready
      io.sendBack = (r, m) => sent.push([refStr(r), m[0]])
      io.compile = (r, p) => (calls.compile.push(refStr(r)), plain.push(p))
      return { ...tick({ doc: d, subs: ["sales.outreach"], io, dry, every: 0 }), calls, sent, plain }
    }
    const a = run((r) => (r.n === 101 ? { missing: ["a Scope"] } : { missing: [], fits: false }))
    ok(JSON.stringify(a.sent) === '[["hogwarts#101","a Scope"]]' && a.calls.compile.join() === "hogwarts#102" && a.plain[0] === true, JSON.stringify(a))
    const b = run(() => ({ missing: ["a Check"] }))
    ok(b.sent.length === 2 && b.calls.compile.length === 0, "both back, none run")
    ok(run(() => ({ missing: ["a Check"] }), true).sent.length === 0, "a dry run sends nothing back")
    const c = run(() => ({ later: true, missing: [] }))
    ok(!c.sent.length && !c.calls.compile.length && /next pass/.test(c.rows[0].reason), "no answer: nothing moves")
  })
  t("pickNext: priority first, then file order; an unmet `after` blocks", () => {
    const d = sp([task("t1", { priority: "P2" }), task("t2", { priority: "P0", after: ["t3"] }), task("t3", { priority: "P1" }), task("t4", { priority: "P0" })])
    const live = Object.fromEntries(d.tasks.map((x) => [x.issue, open()]))
    ok(pickNext(d, (r) => live[refStr(r)]).pick.id === "t4", "t4 is the P0 whose deps are met")
    const live2 = { ...live, [d.tasks[3].issue]: { state: "closed", labels: [] } }
    ok(pickNext(d, (r) => live2[refStr(r)]).pick.id === "t3", "t2 waits on t3, so t3 (P1) goes")
    const live3 = { ...live2, [d.tasks[2].issue]: { state: "closed", labels: [] } }
    ok(pickNext(d, (r) => live3[refStr(r)]).pick.id === "t2", "t3 closed releases t2")
  })
  t("pickNext: terminal labels and ticked issues are skipped; nothing open says why", () => {
    const d = sp([task("t1"), task("t2"), task("t3")])
    const live = { "hogwarts#101": open(["queue:running"]), "hogwarts#102": open(["queue", "auto"]), "hogwarts#103": open(["status:review"]) }
    ok(pickNext(d, (r) => live[refStr(r)]).pick.id === "t2", "t2")
    ok(pickNext(d, (r) => live[refStr(r)], ["hogwarts#102"]).pick === null, "ticked skipped")
    ok(/in flight/.test(pickNext(d, (r) => live[refStr(r)], ["hogwarts#102"]).reason), "reason")
    const aged = (d) => ({ "hogwarts#101": { ...open(), createdAt: "2026-12-14T20:00:00Z" }, "hogwarts#102": { ...open(), createdAt: d }, "hogwarts#103": { state: "closed", labels: [] } })
    ok(pickNext(d, (r) => aged("2026-12-15T09:00:00Z")[refStr(r)], [], "2026-12-15").pick.id === "t2", "a task from before the door's start date is passed over")
    ok(/from before 2026-12-15/.test(pickNext(d, (r) => aged("2026-12-13T09:00:00Z")[refStr(r)], [], "2026-12-15").reason), "and says so when nothing else is left")
    ok(/no open task issues/.test(pickNext(sp([task("t1", { issue: null })]), () => null).reason), "no issues")
  })
  t("tick: compiles the prompt, then adds queue + auto, once per sub per day", () => {
    const d = doc([task("t1"), task("t2")])
    const { io, calls, st } = mkIo({ "hogwarts#101": open(), "hogwarts#102": open() })
    const r = tick({ doc: d, subs: ["sales.outreach", "marketing.social"], io })
    ok(r.errors.length === 0, "no errors")
    ok(r.rows[0].action === "picked" && r.rows[0].issue === "hogwarts#101", JSON.stringify(r.rows[0]))
    ok(r.rows[1].action === "skip" && /no sub-sprint/.test(r.rows[1].reason), "marketing.social has none")
    ok(calls.compile[0] === "hogwarts#101" && JSON.stringify(calls.labels[0]) === JSON.stringify(["hogwarts#101", ["queue", "auto"]]), "compile then labels")
    ok(st["sales.outreach"].day === "2026-12-12", "state written")
    const again = tick({ doc: d, subs: ["sales.outreach"], io })
    ok(again.rows[0].action === "skip" && /already ran today/.test(again.rows[0].reason) && calls.compile.length === 1, "second tick the same day does nothing")
    io.today = () => "2026-12-13"
    const next = tick({ doc: d, subs: ["sales.outreach"], io })
    ok(next.rows[0].issue === "hogwarts#102", "next day, next task (the first is ticked)")
  })
  t("tick: every 4 h, the same sub takes its next task after the interval, not before", () => {
    const d = doc([task("t1"), task("t2")])
    const { io } = mkIo({ "hogwarts#101": open(), "hogwarts#102": open() })
    let clock = Date.parse("2026-12-12T08:00:00Z")
    io.now = () => clock
    ok(tick({ doc: d, subs: ["sales.outreach"], io, every: 4 }).rows[0].issue === "hogwarts#101", "first pick")
    clock += 2 * 3600000
    ok(tick({ doc: d, subs: ["sales.outreach"], io, every: 4 }).rows[0].action === "skip", "two hours later: skip")
    clock += 2 * 3600000 - 10 * 60000
    ok(tick({ doc: d, subs: ["sales.outreach"], io, every: 4 }).rows[0].issue === "hogwarts#102", "launchd ten minutes early still counts")
  })
  t("tick: only the missing labels are added; a dry run writes nothing", () => {
    const d = doc([task("t1")])
    const { io, calls } = mkIo({ "hogwarts#101": open(["queue"]) })
    const dry = tick({ doc: d, subs: ["sales.outreach"], io, dry: true })
    ok(dry.rows[0].action === "would-pick" && dry.rows[0].labels.join() === "auto", JSON.stringify(dry.rows[0]))
    ok(calls.compile.length === 0 && calls.labels.length === 0 && calls.writes === 0, "nothing written")
    tick({ doc: d, subs: ["sales.outreach"], io })
    ok(JSON.stringify(calls.labels[0][1]) === JSON.stringify(["auto"]), "only auto added")
  })
  t("tick: a failing compile is an error row, labels untouched, state untouched", () => {
    const d = doc([task("t1")])
    const { io, calls, st } = mkIo({ "hogwarts#101": open() })
    io.compile = () => {
      throw new Error("gh: boom")
    }
    const r = tick({ doc: d, subs: ["sales.outreach"], io })
    ok(r.errors.length === 1 && calls.labels.length === 0 && !st["sales.outreach"], "nothing half-done")
  })
  const D = (...a) => new Date(2026, 11, 12, ...a)
  const okF = { idleSec: 1800, onAC: true, network: true, loadPerCore: 0.2, freeGb: 100, harness: true, running: false }
  const auto = (over = {}) => ({ mode: "auto", auto: over })
  t("decide time: once per local day, after `at`", () => {
    const s = { mode: "time", at: "08:00" }
    ok(!decide({ schedule: s, now: D(7, 59), last: null, facts: {} }).go, "before at")
    ok(decide({ schedule: s, now: D(8, 0), last: null, facts: {} }).go, "at")
    ok(!decide({ schedule: s, now: D(15, 0), last: D(8, 1), facts: {} }).go, "already today")
    ok(decide({ schedule: s, now: D(9, 0), last: new Date(2026, 11, 11, 8, 1), facts: {} }).go, "yesterday's run does not count")
  })
  t("decide interval: every_hours minus half an hour of slack", () => {
    const s = { mode: "interval", every_hours: 4 }
    ok(decide({ schedule: s, now: D(12), last: null, facts: {} }).go, "never ran")
    ok(!decide({ schedule: s, now: D(12), last: D(9), facts: {} }).go, "3 h: no")
    ok(decide({ schedule: s, now: D(12, 40), last: D(9), facts: {} }).go, "3.67 h: yes")
    ok(/every 4 h/.test(decide({ schedule: s, now: D(10), last: D(9), facts: {} }).why), "why")
  })
  t("decide auto: all conditions met -> go, with a plain why", () => {
    const r = decide({ schedule: auto(), now: D(14), last: null, facts: okF })
    ok(r.go && r.why === "go: you have been idle 30 min, on power", r.why)
    ok(decide({ schedule: auto(), now: D(2), last: null, facts: { ...okF, idleSec: 5 } }).why === "go: night shift, on power", "night overrides active")
  })
  t("decide auto: night window wraps midnight", () => {
    const a = { ...okF, idleSec: 0 }
    for (const h of [23, 0, 3, 6]) ok(decide({ schedule: auto(), now: D(h, 30), last: null, facts: a }).go, h + ":30 is night")
    for (const h of [7, 12, 22]) ok(!decide({ schedule: auto(), now: D(h, 0), last: null, facts: a }).go, h + ":00 is not")
    ok(decide({ schedule: auto({ night: "01:00-05:00" }), now: D(2), last: null, facts: a }).go, "plain window")
  })
  t("decide auto: each condition failing says why and waits", () => {
    const bad = (facts, now, last, re, over) => {
      const r = decide({ schedule: auto(over), now: now ?? D(14), last: last ?? null, facts: { ...okF, ...facts } })
      ok(!r.go && re.test(r.why), re + " vs " + JSON.stringify(r))
    }
    bad({ idleSec: 180 }, null, null, /^waiting: you are active \(idle 3 min\)$/)
    bad({ onAC: false }, null, null, /on battery/)
    ok(decide({ schedule: auto({ need_power: false }), now: D(14), last: null, facts: { ...okF, onAC: false } }).go, "need_power false ignores the battery")
    bad({ network: false }, null, null, /no network/)
    bad({ loadPerCore: 0.9 }, null, null, /busy/)
    bad({ freeGb: 5 }, null, null, /low disk \(5 GB/)
    bad({ harness: false }, null, null, /harness/)
    bad({}, D(14), D(13, 30), /minimum gap/)
    ok(decide({ schedule: auto(), now: D(14), last: D(12, 50), facts: okF }).go, "gap passed")
    const many = decide({ schedule: auto(), now: D(14), last: null, facts: { ...okF, onAC: false, freeGb: 3 } })
    ok(many.why === "waiting: on battery" && many.blockers.join("|") === "on battery|low disk (3 GB free)", "every blocker is named: " + JSON.stringify(many))
    bad({ running: true }, null, null, /still running/)
    bad({ idleSec: undefined }, null, null, /cannot tell/)
    bad({ network: undefined }, null, null, /no network/)
  })
  t("mergeSchedule: defaults <- engine <- machine override; auto merges key by key", () => {
    const m = mergeSchedule({ mode: "time", at: "09:00" }, { mode: "interval", every_hours: 6, auto: { idle_minutes: 5 } })
    ok(m.mode === "interval" && m.at === "09:00" && m.every_hours === 6 && m.auto.idle_minutes === 5 && m.auto.min_disk_gb === 15, JSON.stringify(m))
    ok(mergeSchedule({ mode: "nonsense" }).mode === "auto", "unknown mode -> auto")
    ok(mergeSchedule().auto.night === "23:00-07:00", "defaults")
  })
  t("probe parsers: idle, power, df", () => {
    ok(parseIdle('| |   "HIDIdleTime" = 3000000000\n') === 3, "idle ns -> s")
    ok(parsePower("Now drawing from 'AC Power'") === true && parsePower("Now drawing from 'Battery Power'") === false && parsePower("") === null, "power")
    ok(Math.round(parseDf("Filesystem 1024-blocks Used Available Capacity\n/dev/disk3s1 1000 1 2097152 1% /")) === 2, "df")
  })
  t("everyHours and loadSchedule read engine.json", () => {
    ok(everyHours("/nonexistent") === 4 && loadSchedule("sub-tick", "/nonexistent").mode === "auto", "defaults")
    ok(loadSchedule("sub-tick", ROOT).auto.min_gap_hours === 1, "engine.json schedule present")
  })
  t("enrolledSubs defaults, and reads engine.json", () => {
    ok(enrolledSubs("/nonexistent").join() === DEFAULT_SUBS.join(), "default")
  })
  console.log("sub-tick: " + pass + " passed, " + fails.length + " failed")
  return fails.length === 0
}
async function main() {
  const argv = process.argv.slice(2)
  if (argv.includes("--test")) process.exit(runTests() ? 0 : 1)
  if (argv[0] !== "tick") {
    console.error("usage: sub-tick.mjs tick [--dry-run] [--json] [--now [--sub <dept.sub>] [--day <YYYY-MM-DD>]]  |  --test")
    process.exit(2)
  }
  const dry = argv.includes("--dry-run")
  // By hand: --now skips the gate (somebody is here to watch), --sub takes one sub, --day looks at a sprint that has not begun.
  const arg = (n) => (argv.includes("--" + n) ? argv[argv.indexOf("--" + n) + 1] : null)
  const byHand = argv.includes("--now")
  const doc = loadSprints()
  if (!doc) {
    console.error("sub-tick: departments/sprint.json is missing or not valid JSON")
    process.exit(1)
  }
  // Judge what the last runs finished, whatever the gate says: a closed task is what lets the next one start. One search when
  // there is nothing to judge; a failure here is printed and never stops the pick.
  if (!dry) {
    const c = spawnSync(process.execPath, [path.join(path.dirname(SELF), "gabriel.mjs"), "queue", "clear"], { encoding: "utf8", timeout: 60000 })
    if (c.stdout?.trim()) console.log(c.stdout.trim())
    const a = spawnSync(process.execPath, [path.join(path.dirname(SELF), "accept.mjs"), "--auto"], { encoding: "utf8", timeout: 300000 })
    if (a.status !== 0 || !/ 0 candidate/.test(a.stdout ?? "")) console.log(String(a.stdout || a.stderr || "accept did not run").trim())
  }
  // The gate: is now the moment? Not now -> say why, record it, exit 75 (deferred, not failed).
  const schedule = loadSchedule("sub-tick", ROOT)
  const sf = statusFile("sub-tick")
  const prev = readJson(sf, {}) ?? {}
  const now = Date.now()
  const facts = schedule.mode === "auto" && !byHand ? await gatherFacts() : {}
  const gate = byHand ? { go: true, why: "started by hand" } : decide({ schedule, now, last: prev.lastRun ?? null, facts })
  const save = (extra) => {
    if (dry) return
    fs.mkdirSync(path.dirname(sf), { recursive: true })
    fs.writeFileSync(sf, JSON.stringify({ ...prev, checkedAt: new Date(now).toISOString(), why: gate.why, blockers: gate.blockers ?? [], mode: schedule.mode, go: gate.go, ...extra }, null, 2) + "\n")
  }
  console.log("sub-tick gate (" + schedule.mode + "): " + gate.why)
  if (gate.blockers?.length > 1) console.log("  also: " + gate.blockers.slice(1).join(", "))
  if (argv.includes("--json") && schedule.mode === "auto") console.log(JSON.stringify(facts))
  if (!gate.go) {
    save({})
    process.exit(75)
  }
  const gh = makeGh()
  const file = stateFile()
  const blocked = (readJson(path.join(ROOT, ".claude", "engine.json"), {})?.mandate?.blocked_commands ?? []).map((p) => ({ rule: p.rule, re: new RegExp(p.pattern, "i") }))
  const io = {
    today: () => (byHand && arg("day")) || todayStr(),
    gh: {
      view: (r) => {
        const i = gh.issue(r)
        return { state: String(i.state).toLowerCase() === "closed" ? "closed" : "open", labels: (i.labels ?? []).map((l) => l.name ?? l), createdAt: i.createdAt }
      },
      addLabels: (r, l) => gh.addLabels(r, l),
    },
    ready: (r, t) => {
      const issue = gh.issue(r)
      const missing = rulesMiss(issue.body, { blocked, points: t.points })
      if (missing.length || dry) return { missing }
      const id = parseMarker(issue.body).formula
      const f = id ? loadFormula(id) : null
      const p = spawnSync(path.join(os.homedir(), ".claude/bin/kun-claude.sh"), ["-p", askPrompt(issue, f ? Object.values(f.sections ?? {}).join("\n\n") : ""), "--model", "haiku", "--tools", "", "--strict-mcp-config", "--max-turns", "1"], { cwd: os.tmpdir(), encoding: "utf8", timeout: 120000, env: { ...process.env, KUN_JOB: "ready:" + refStr(r), KUN_LANE: "mechanical", KUN_MANDATE: "1" } })
      const m = /\{[\s\S]*\}/.exec(p.stdout ?? "")
      let a = null
      try { a = readAnswer(JSON.parse(m?.[0])) } catch {}
      return a ? { missing: a.ready ? [] : [a.missing], fits: a.fits } : { later: true, missing: [] }
    },
    sendBack: (r, lines) => {
      spawnSync("gh", ["label", "create", "not-ready", "--repo", "databayt/" + r.repo, "--force", "--color", "fbca04"], { timeout: 30000 })
      gh.addLabels(r, ["not-ready"])
      gh.comment(r, backText(lines))
    },
    compile: (r, plain) => compileIssue(r, { gh, post: true, plain }),
    state: {
      read: () => readJson(file, {}) ?? {},
      write: (o) => {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, JSON.stringify(o, null, 2) + "\n")
      },
    },
  }
  const { rows, errors } = tick({ doc, subs: byHand && arg("sub") ? [arg("sub")] : enrolledSubs(), io, dry, every: 0, cutoff: readJson(path.join(ROOT, ".claude", "engine.json"), {})?.issues?.cutoff ?? null }) // the gate owns the pacing
  save({ lastRun: new Date(now).toISOString() })
  console.log(argv.includes("--json") ? JSON.stringify({ rows, errors }, null, 2) : render(rows, dry))
  for (const e of errors) console.error("sub-tick: " + e)
  process.exit(errors.length ? 1 : 0)
}
if (process.argv[1] && path.resolve(process.argv[1]) === SELF) main()
