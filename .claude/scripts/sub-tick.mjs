#!/usr/bin/env node
// sub-tick.mjs — the morning cron of the sub-department sprints (databayt/kun#376).
//
//   node .claude/scripts/sub-tick.mjs tick [--dry-run] [--json]
//       For every enrolled sub (engine.json -> jobs.sub-tick.subs; default sales.outreach, marketing.social):
//       find its sub-sprint for today (departments/sprint.json), pick the next open task issue, compile its
//       prompt onto the issue (prompt.mjs compile --post) and add the labels `queue` + `auto` if missing.
//       gabriel.mjs then runs it on its own queue tick (the launchd plist runs `gabriel.mjs queue tick` right
//       after this). One issue per sub per interval (jobs.sub-tick.every_hours, default 24; state: ~/.claude/state/sub-tick.json). Exit 0 when there is
//       nothing to do; exit 1 only when a step failed.
//
// The pick: tasks that have an issue and are still open, whose `after` tasks are all closed; highest priority
// first (P0..P3), then the order in the sprint file. An issue that already carries a terminal queue label
// (queue:done / failed / refused / running / asked), is in review or in progress, or was ticked before is skipped.
// The prompt is compiled BEFORE the labels, so gabriel never sees a `queue` + `auto` issue without one.
// --dry-run reads GitHub and the sprint file and writes nothing. Node built-ins only.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { loadSprints, currentSubSprints, today as todayStr } from "./sprint.mjs"
import { compileIssue, makeGh } from "./prompt.mjs"

const SELF = fileURLToPath(import.meta.url)
const ROOT = path.resolve(path.dirname(SELF), "../..")
export const DEFAULT_SUBS = ["sales.outreach", "marketing.social"]
const PRIORITIES = ["P0", "P1", "P2", "P3"]
// `needs:human` is a durable human gate (a QR scan, a delete, a deploy): the cron never picks it and never re-adds `auto`.
const TERMINAL = ["queue:done", "queue:failed", "queue:refused", "queue:running", "queue:asked", "status:review", "in-progress", "needs:human"]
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
// How often a sub may take its next task (engine.json -> jobs.sub-tick.every_hours; default 24 = once a day).
export const everyHours = (root = ROOT) => {
  const h = Number(readJson(path.join(root, ".claude", "engine.json"), {})?.jobs?.["sub-tick"]?.every_hours)
  return Number.isFinite(h) && h > 0 ? h : 24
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
export function pickNext(sprint, view, ticked = []) {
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
  for (const { t } of order) {
    const r = refOf(t)
    if (!r || t.state === "closed") continue
    if (ticked.includes(refStr(r))) continue
    const v = live(t)
    if (!v || v.state === "closed") continue
    open++
    if (v.labels.some((l) => TERMINAL.includes(l))) continue
    if (!(t.after ?? []).every(closed)) {
      blocked++
      continue
    }
    return { pick: t, reason: "next open task (" + t.priority + ")" }
  }
  return { pick: null, reason: open ? (blocked ? blocked + " open tasks wait on their `after`" : "every open task is in flight or finished") : "no open task issues" }
}

// One tick. io: { gh, compile, today, state: {read(), write(obj)} }. Returns { rows, errors }.
export function tick({ doc, subs, io, dry = false, every = 24 }) {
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
      const { pick, reason } = pickNext(sp, (r) => io.gh.view(r), mine.ticked ?? [])
      if (!pick) {
        rows.push({ sub, action: "skip", reason })
        continue
      }
      const ref = refOf(pick)
      const live = io.gh.view(ref)
      const missing = WANT.filter((l) => !live.labels.includes(l))
      const row = { sub, action: dry ? "would-pick" : "picked", issue: refStr(ref), task: pick.id, title: pick.title, priority: pick.priority, labels: missing, reason }
      if (!dry) {
        io.compile(ref) // the prompt first, then the labels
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
  t("enrolledSubs defaults, and reads engine.json", () => {
    ok(enrolledSubs("/nonexistent").join() === DEFAULT_SUBS.join(), "default")
  })
  console.log("sub-tick: " + pass + " passed, " + fails.length + " failed")
  return fails.length === 0
}
function main() {
  const argv = process.argv.slice(2)
  if (argv.includes("--test")) process.exit(runTests() ? 0 : 1)
  if (argv[0] !== "tick") {
    console.error("usage: sub-tick.mjs tick [--dry-run] [--json]  |  --test")
    process.exit(2)
  }
  const dry = argv.includes("--dry-run")
  const doc = loadSprints()
  if (!doc) {
    console.error("sub-tick: departments/sprint.json is missing or not valid JSON")
    process.exit(1)
  }
  const gh = makeGh()
  const file = stateFile()
  const io = {
    today: todayStr,
    gh: {
      view: (r) => {
        const i = gh.issue(r)
        return { state: String(i.state).toLowerCase() === "closed" ? "closed" : "open", labels: (i.labels ?? []).map((l) => l.name ?? l) }
      },
      addLabels: (r, l) => gh.addLabels(r, l),
    },
    compile: (r) => compileIssue(r, { gh, post: true }),
    state: {
      read: () => readJson(file, {}) ?? {},
      write: (o) => {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, JSON.stringify(o, null, 2) + "\n")
      },
    },
  }
  const { rows, errors } = tick({ doc, subs: enrolledSubs(), io, dry, every: everyHours() })
  console.log(argv.includes("--json") ? JSON.stringify({ rows, errors }, null, 2) : render(rows, dry))
  for (const e of errors) console.error("sub-tick: " + e)
  process.exit(errors.length ? 1 : 0)
}
if (process.argv[1] && path.resolve(process.argv[1]) === SELF) main()
