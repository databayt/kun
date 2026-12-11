#!/usr/bin/env node
// autopilot.mjs — a thin scheduled runner: each department's lead agent runs its department on
// autopilot, OFF for all eight until a decision file turns one on (databayt/kun#230). No deps.
//
//   node .claude/scripts/autopilot.mjs status [--json]
//   node .claude/scripts/autopilot.mjs run [--dept d] [--dry-run]
//   node .claude/scripts/autopilot.mjs on <dept> --decision .claude/memory/decisions/<file>.md
//   node .claude/scripts/autopilot.mjs off <dept>
//
// The switch lives in departments/<dept>/pack.json → autopilot {enabled, decision, allow, max_runs_per_day}.
// A tick (launchd com.databayt.autopilot, every 2 h through job-run.sh) asks the station for the
// department's board, takes the highest option that is ELIGIBLE, opens one ledger issue and runs the
// lead agent headless through kun-claude.sh (job autopilot:<dept>: the one door — ledger, caps, parks).
//   eligible = formula gate null · route not "plan" · every asked slot fillable (fill returns no
//   `missing`) · private data only on a claude lane · named in pack.autopilot.allow (empty = nothing runs) ·
//   passes the exam (`exam.mjs gate <id>`: no wrong fire on its near-misses, every held-out prompt right, enough of them).
//   The allow-list is a person's yes and the exam is the evidence: a formula needs both.
// When the TOP option is gated the department is waiting on a person: one issue for the head, nothing runs.
// The agent never approves, publishes, sends, spends or deploys (the prompt says so; gates stay human).
// Every side effect goes through ctx so the tests stub it. `run --dry-run` executes nothing.
//
// State (per department): ~/.claude/state/autopilot/<dept>.json {date, count, last, waiting}.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const SELF = fileURLToPath(import.meta.url)
const ROOT = path.resolve(path.dirname(SELF), "../..")
const HOME = os.homedir()
export const DEPARTMENTS = ["tech", "business", "sales", "marketing", "video", "image", "support", "rnd"]
export const DEFAULT_AUTOPILOT = { enabled: false, decision: null, allow: [], max_runs_per_day: 2 }
const NOT_CLAUDE_LANES = new Set(["free", "hermes", "script"])
const RULES = "Refs #{N}; leave evidence as issue comments; move to status:review; never approve/publish/send/spend/deploy."

// ---- pure helpers ------------------------------------------------------------------------------
const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"))
  } catch {
    return fallback
  }
}
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
const labelOf = (f) => f?.header?.label?.en ?? f?.id ?? "?"

export function autopilotOf(pack) {
  return { ...DEFAULT_AUTOPILOT, ...(pack?.autopilot ?? {}) }
}

// A job's lane, the way kun-claude.sh resolves it: the job's own entry, else the longest $lanes prefix.
export function laneOfJob(engine, job) {
  const jobs = engine?.jobs ?? {}
  const own = jobs[job] ?? jobs[job.replace(/:/g, "-")]
  if (own?.lane) return own.lane
  const pref = jobs.$lanes ?? {}
  const hits = Object.keys(pref).filter((p) => job.startsWith(p))
  return hits.length ? pref[hits.sort((a, b) => b.length - a.length)[0]] : (jobs.$lane_default ?? "build")
}
export const laneIsClaude = (lane) => !NOT_CLAUDE_LANES.has(lane)

// Heads of a department: people whose lead_of names it or one of its sub-departments.
export function headsOf(team, dept, subs = {}) {
  const mine = new Set([dept, ...Object.entries(subs).filter(([, s]) => s.parent === dept).map(([n]) => n)])
  return (team?.people ?? []).filter((p) => (p.lead_of ?? []).some((d) => mine.has(d)))
}

// The static half of eligibility: needs no fill. Used by `status` and as the first filter in `run`.
export function staticReason(formula, ap) {
  const h = formula?.header ?? {}
  if (h.gate !== null && h.gate !== undefined) return `gated (${h.gate})`
  if (h.route === "plan") return "plan route"
  // Opt-in only: the /decide that switches a department on names the formulas it may run.
  // An empty list runs nothing — a gate-free formula can still be one a person should own.
  if (!ap.allow?.length) return "allow-list empty"
  if (!ap.allow.includes(formula.id)) return "not in allow-list"
  return null
}
// A slot that asks the person and has no default (nor a context or value that settles it): a person is needed.
export const asksPerson = (slot) => slot && typeof slot === "object" && slot.ask && !("default" in slot) && !("value" in slot) && !slot.context

// Walk the board, best first. Returns {action:"waiting"|"pick"|"none", ...}. `fillOf(id)` is the station fill.
export function choose({ options, formulas, ap, claude, fillOf, examOf = null }) {
  const byId = new Map(formulas.map((f) => [f.id, f]))
  const ordered = options.map((o, i) => [o, i]).sort((a, b) => (b[0].score ?? 0) - (a[0].score ?? 0) || a[1] - b[1]).map(([o]) => o)
  const skipped = []
  if (!ordered.length) return { action: "none", skipped }
  const topF = byId.get(ordered[0].id)
  if (topF && topF.header?.gate !== null && topF.header?.gate !== undefined) return { action: "waiting", option: ordered[0], formula: topF, skipped }
  for (const o of ordered) {
    const f = byId.get(o.id)
    if (!f) { skipped.push([o.id, "no formula"]); continue }
    const why = staticReason(f, ap)
    if (why) { skipped.push([o.id, why]); continue }
    // asked only for a formula the allow-list names, so the exam runs for a handful at most
    const grade = examOf ? examOf(o.id) : null
    if (grade && !grade.ok) { skipped.push([o.id, `exam: ${grade.reasons?.[0] ?? "no grade"}`]); continue }
    const fill = fillOf(o.id)
    if (fill.missing?.length) { skipped.push([o.id, `missing ${fill.missing.join(", ")}`]); continue }
    if (fill.route === "plan") { skipped.push([o.id, "plan route"]); continue }
    if ((fill.data ?? o.data) === "private" && !claude) { skipped.push([o.id, "private data off a claude lane"]); continue }
    return { action: "pick", option: o, formula: f, fill, skipped }
  }
  return { action: "none", skipped }
}

export function statusRows(ctx) {
  const subs = ctx.subs()
  return DEPARTMENTS.map((dept) => {
    const ap = autopilotOf(ctx.pack(dept))
    const heads = headsOf(ctx.team(), dept, subs).map((p) => p.login)
    const { formulas } = ctx.formulas(dept)
    const eligible = formulas.filter((f) => !staticReason(f, ap) && !Object.values(f.header?.slots ?? {}).some(asksPerson) && (ctx.examGate ? ctx.examGate(f.id).ok : true)).length
    const st = ctx.readState(dept)
    const today = ymd(ctx.now())
    return { dept, mode: ap.enabled ? "autopilot" : "toolkit", heads, eligible, total: formulas.length, last: st.last ?? null, today: st.date === today ? st.count ?? 0 : 0, cap: ap.max_runs_per_day }
  })
}

// ---- one department ----------------------------------------------------------------------------
export function planDept(ctx, dept, { dryRun = false } = {}) {
  const pack = ctx.pack(dept)
  const ap = autopilotOf(pack)
  if (!pack) return { dept, action: "error", reason: "no pack.json" }
  if (!ap.enabled && !dryRun) return { dept, action: "off" }
  const today = ymd(ctx.now())
  const st = ctx.readState(dept)
  const used = st.date === today ? st.count ?? 0 : 0
  const job = `autopilot:${dept}`
  const claude = laneIsClaude(laneOfJob(ctx.engine(), job))
  const board = ctx.board(dept)
  const { formulas } = ctx.formulas(dept)
  const picked = choose({ options: board?.options ?? [], formulas, ap, claude, fillOf: (id) => ctx.fill(dept, id), examOf: ctx.examGate ? (id) => ctx.examGate(id) : null })
  const heads = headsOf(ctx.team(), dept, ctx.subs())
  const forLogin = heads.find((p) => p.github)?.login ?? null
  if (picked.action === "none") return { dept, action: "none", skipped: picked.skipped, used, cap: ap.max_runs_per_day }
  if (picked.action === "waiting") {
    const label = labelOf(picked.formula)
    return { dept, action: "waiting", formula: picked.formula.id, label, issue: { title: `${dept}: waiting on you — ${label}`, key: `autopilot-${dept}-waiting-${picked.formula.id}`, dept, for: forLogin }, job }
  }
  if (used >= ap.max_runs_per_day) return { dept, action: "capped", formula: picked.formula.id, used, cap: ap.max_runs_per_day }
  const label = labelOf(picked.formula)
  const issue = { title: `autopilot ${dept}: ${label}`, key: `autopilot-${dept}-${picked.formula.id}-${today}`, dept, for: forLogin }
  return { dept, action: "run", formula: picked.formula.id, label, prompt: picked.fill.prompt, issue, job, skipped: picked.skipped, used, cap: ap.max_runs_per_day }
}

export const finalPrompt = (prompt, n) => `${prompt}\n\n---\nAutopilot run. ${RULES.replace("{N}", n)}`
export const ensureArgs = (i) => ["scripts/issues/ensure.mjs", "--repo", "databayt/kun", "--title", i.title, "--type", "chore", "--dept", i.dept, "--key", i.key, ...(i.for ? ["--for", i.for] : []), "--json"]
const shown = (args) => args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")
export const claudeArgs = (dept, prompt) => ["-p", prompt, "--agent", dept, "--max-turns", "40", "--permission-mode", "auto", "--permission-prompts", "none"]

export function execute(ctx, plan, { dryRun = false } = {}) {
  const out = []
  if (plan.action === "off") return [`${plan.dept}: autopilot is off (toolkit mode)`]
  if (plan.action === "error") return [`${plan.dept}: ${plan.reason}`]
  if (plan.action === "none") return [`${plan.dept}: nothing eligible${plan.skipped?.length ? ` (${plan.skipped.map(([i, w]) => `${i}: ${w}`).join("; ")})` : ""}`]
  if (plan.action === "capped") return [`${plan.dept}: daily cap reached (${plan.used}/${plan.cap}); next would be ${plan.formula}`]
  const today = ymd(ctx.now())
  if (plan.action === "waiting") {
    const st = ctx.readState(plan.dept)
    const fresh = st.waiting?.formula === plan.formula && ctx.now().getTime() - Date.parse(st.waiting.at) < 24 * 3600 * 1000
    if (dryRun) return [`${plan.dept}: WAITING on a person — ${plan.label}`, `  would ensure issue: ${plan.issue.title}`, `  command: node ${shown(ensureArgs(plan.issue))}`]
    if (fresh) return [`${plan.dept}: still waiting on ${plan.formula} (issue ${st.waiting.issue ?? "?"} already open)`]
    const r = ctx.ensureIssue(plan.issue)
    ctx.writeState(plan.dept, { ...st, waiting: { formula: plan.formula, issue: r?.ref ?? null, at: ctx.now().toISOString() } })
    return [`${plan.dept}: waiting on ${plan.label} — issue ${r?.ref ?? "(not created)"}`]
  }
  // action === "run"
  if (dryRun) {
    const cmd = ["KUN_JOB=" + plan.job, "bash", "~/.claude/bin/kun-claude.sh", ...claudeArgs(plan.dept, "<prompt above>")]
    return [`${plan.dept}: WOULD RUN ${plan.formula} (${plan.label}) — run ${plan.used + 1}/${plan.cap} today`, `  issue it would open: ${plan.issue.title}`, `  issue command: node ${shown(ensureArgs(plan.issue))}`, `  run command: ${cmd.join(" ")}`, "  prompt:", ...finalPrompt(plan.prompt, "<N>").split("\n").map((l) => "    " + l), "  (dry run — nothing executed)"]
  }
  const issue = ctx.ensureIssue(plan.issue)
  if (!issue?.number) return [`${plan.dept}: no issue, no run — ensure.mjs failed (${issue?.error ?? "unknown"})`]
  const r = ctx.runClaude(plan.dept, plan.job, finalPrompt(plan.prompt, issue.number))
  const st = ctx.readState(plan.dept)
  const count = (st.date === today ? st.count ?? 0 : 0) + 1
  ctx.writeState(plan.dept, { ...st, date: today, count, last: { at: ctx.now().toISOString(), formula: plan.formula, issue: issue.ref, ok: r.status === 0, exit: r.status } })
  out.push(`${plan.dept}: ran ${plan.formula} → ${issue.ref} (exit ${r.status}${r.status === 75 ? ", parked/capped by kun-claude" : ""})`)
  return out
}

export function runAll(ctx, { dept = null, dryRun = false } = {}) {
  const depts = dept ? [dept] : DEPARTMENTS.filter((d) => autopilotOf(ctx.pack(d)).enabled)
  const lines = []
  if (!depts.length) return ["autopilot: no department is on (all toolkit)"]
  for (const d of depts) {
    if (!DEPARTMENTS.includes(d)) { lines.push(`${d}: not one of the eight departments`); continue }
    try {
      lines.push(...execute(ctx, planDept(ctx, d, { dryRun }), { dryRun }))
    } catch (e) {
      lines.push(`${d}: error — ${e?.message ?? e}`)
    }
  }
  return lines
}

// ---- on / off ----------------------------------------------------------------------------------
const AP_LINE = /^(\s*)"autopilot":\s*\{[^\n]*\},?[ \t]*$/m
export function setAutopilot(ctx, dept, patch) {
  if (!DEPARTMENTS.includes(dept)) throw new Error(`${dept} is not one of the eight departments`)
  const file = ctx.packFile(dept)
  const text = fs.readFileSync(file, "utf8")
  const m = AP_LINE.exec(text)
  if (!m) throw new Error(`${file} has no autopilot block`)
  const cur = autopilotOf(JSON.parse(text))
  const next = { ...cur, ...patch }
  const body = `{"enabled": ${next.enabled}, "decision": ${JSON.stringify(next.decision)}, "allow": ${JSON.stringify(next.allow).replace(/,/g, ", ")}, "max_runs_per_day": ${next.max_runs_per_day}}`
  const comma = m[0].trimEnd().endsWith(",") ? "," : ""
  fs.writeFileSync(file, text.replace(AP_LINE, `${m[1]}"autopilot": ${body}${comma}`))
  JSON.parse(fs.readFileSync(file, "utf8")) // never leave an unparsable pack
  return next
}
export function turnOn(ctx, dept, decision) {
  if (!decision) throw new Error("on needs --decision <path> (a file under .claude/memory/decisions/)")
  const abs = path.resolve(ctx.cwd(), decision)
  const dir = path.join(ctx.root, ".claude", "memory", "decisions") + path.sep
  if (!abs.startsWith(dir)) throw new Error(`the decision must live under .claude/memory/decisions/ (got ${decision})`)
  if (!fs.existsSync(abs)) throw new Error(`decision file not found: ${decision}`)
  return setAutopilot(ctx, dept, { enabled: true, decision: path.relative(ctx.root, abs) })
}
export const turnOff = (ctx, dept) => setAutopilot(ctx, dept, { enabled: false })

// ---- the real context (side effects live here) -------------------------------------------------
export function realCtx(root = ROOT) {
  const stateDir = process.env.AUTOPILOT_STATE_DIR || path.join(HOME, ".claude", "state", "autopilot")
  const station = (args) => {
    const r = spawnSync(process.execPath, [path.join(root, ".claude", "scripts", "station.mjs"), ...args], { encoding: "utf8", timeout: 120_000 })
    try { return JSON.parse(r.stdout) } catch { return null }
  }
  let stationMod = null
  let grades // undefined: not asked yet · null: the exam could not be read · else { <formula id>: gate }
  return {
    root,
    cwd: () => process.cwd(),
    now: () => new Date(),
    packFile: (d) => path.join(root, "departments", d, "pack.json"),
    pack: (d) => readJson(path.join(root, "departments", d, "pack.json"), null),
    team: () => readJson(path.join(root, "departments", "team.json"), { people: [] }),
    engine: () => readJson(path.join(root, ".claude", "engine.json"), {}),
    subs: () => {
      const subs = {}
      for (const d of DEPARTMENTS) for (const s of readJson(path.join(root, "departments", d, "pack.json"), {}).subs ?? []) if (s?.name) subs[s.name] = { parent: d }
      return subs
    },
    formulas: (d) => {
      const dir = path.join(root, "departments", d, "formulas")
      const formulas = []
      let files = []
      try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort() } catch {}
      for (const file of files) {
        const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(path.join(dir, file), "utf8"))
        try { const header = JSON.parse(m[1].replace(/,(\s*[}\]])/g, "$1")); formulas.push({ id: header.id, header, file }) } catch {}
      }
      return { formulas }
    },
    board: (d) => station(["board", "--dept", d, "--json"]),
    // May this formula run unattended? The exam answers for all of them in one run per process; an exam that cannot be read is a no.
    examGate: (id) => {
      if (grades === undefined) {
        // One run of the exam answers for every formula (about 17 s); asking per formula cost that much each.
        const r = spawnSync(process.execPath, [path.join(root, ".claude", "scripts", "exam.mjs"), "gate", "--all", "--json"], { encoding: "utf8", timeout: 180_000, maxBuffer: 32 * 1024 * 1024 })
        try { const g = JSON.parse(r.stdout).gates; grades = g && typeof g === "object" ? g : null } catch { grades = null }
      }
      if (!grades) return { ok: false, reasons: ["the exam could not be read"] }
      const g = grades[id]
      if (!g || typeof g.ok !== "boolean") return { ok: false, reasons: ["the exam has no questions for this formula"] }
      return { ok: g.ok, reasons: g.reasons ?? [] }
    },
    fill: (d, id) => station(["fill", id, "--dept", d, "--json"]) ?? { missing: ["station"] },
    readState: (d) => readJson(path.join(stateDir, `${d}.json`), {}),
    writeState: (d, s) => {
      fs.mkdirSync(stateDir, { recursive: true })
      fs.writeFileSync(path.join(stateDir, `${d}.json`), JSON.stringify(s, null, 2) + "\n")
    },
    ensureIssue: (i) => {
      const r = spawnSync(process.execPath, ensureArgs(i), { cwd: root, encoding: "utf8", timeout: 120_000 })
      if (r.status !== 0) return { error: (r.stderr || r.stdout || "").trim().slice(0, 200) }
      let j = null
      try { j = JSON.parse(r.stdout) } catch {}
      const url = j?.url ?? /https:\/\/github\.com\/\S+\/issues\/\d+/.exec(r.stdout)?.[0]
      const number = j?.number ?? Number(/issues\/(\d+)/.exec(url ?? "")?.[1]) ?? null
      return { number: number || null, url, ref: number ? `databayt/kun#${number}` : url ?? null }
    },
    runClaude: (d, job, prompt) => {
      const bin = path.join(HOME, ".claude", "bin", "kun-claude.sh")
      const r = spawnSync("bash", [bin, ...claudeArgs(d, prompt)], { cwd: root, env: { ...process.env, KUN_JOB: job }, encoding: "utf8", timeout: 55 * 60_000 })
      return { status: r.status ?? 1 }
    },
  }
}

// ---- CLI ---------------------------------------------------------------------------------------
const age = (iso) => {
  if (!iso) return "-"
  const h = (Date.now() - Date.parse(iso)) / 3600_000
  return h < 1 ? `${Math.max(1, Math.round(h * 60))}m ago` : h < 48 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago`
}
export function renderStatus(rows) {
  const head = ["dept", "mode", "heads", "eligible", "last run", "today"]
  const body = rows.map((r) => [r.dept, r.mode, r.heads.join(",") || "-", `${r.eligible}/${r.total}`, r.last ? `${r.last.formula} ${age(r.last.at)}` : "-", `${r.today}/${r.cap}`])
  const w = head.map((h, i) => Math.max(h.length, ...body.map((b) => String(b[i]).length)))
  return [head, ...body].map((r) => r.map((c, i) => String(c).padEnd(w[i])).join("  ").trimEnd()).join("\n")
}

export function main(argv, ctx = realCtx()) {
  const flag = (n) => argv.includes(n)
  const val = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined)
  const [cmd, a1] = argv
  try {
    if (cmd === "status") {
      const rows = statusRows(ctx)
      console.log(flag("--json") ? JSON.stringify(rows, null, 2) : renderStatus(rows))
    } else if (cmd === "run") {
      console.log(runAll(ctx, { dept: val("--dept") ?? null, dryRun: flag("--dry-run") }).join("\n"))
    } else if (cmd === "on") {
      turnOn(ctx, a1, val("--decision"))
      console.log(`${a1}: autopilot ON (decision ${val("--decision")})`)
    } else if (cmd === "off") {
      turnOff(ctx, a1)
      console.log(`${a1}: autopilot OFF (toolkit)`)
    } else {
      console.error("usage: autopilot.mjs status [--json] | run [--dept d] [--dry-run] | on <dept> --decision <path> | off <dept>")
      return 2
    }
    return 0
  } catch (e) {
    console.error(`autopilot: ${e?.message ?? e}`)
    return 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) process.exit(main(process.argv.slice(2)))
