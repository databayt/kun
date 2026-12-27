#!/usr/bin/env node
// scorecard.mjs — the company scorecard: every unit's two numbers, exam grade, jobs and open issues, and which are red.
//
//   node .claude/scripts/scorecard.mjs [--dept d] [--baseline name] [--issues] [--json] [--save] [--compare]
//   node .claude/scripts/scorecard.mjs --test
//
// State: red = a job of the unit is red or stale-red in aware.json, or its exam holdout on a layer has fewer passes than the previous baseline on the same number of questions.
//        green = not red, and the unit's result number is measured and fresh. Everything else is unknown: a unit nobody
//        measures is never green (D-20261215-unmeasured-is-not-green). Green says "measured and nothing is broken", not "good":
//        the cards hold no targets. A department is red when any sub is red; ceo when any department is.
//        aware.json older than 3 hours counts as no job health.
// Numbers: lib/readers.mjs names the source of each one. A ratio prints k/n with its Wilson 95% interval (lib/stats.mjs);
//        data older than the reader allows prints `stale` with its age; the rest prints `unmeasured`, and --json says why.
// Read only, and no network unless --issues (one `gh issue list` per repo). --save appends this run to
// ~/.claude/state/scorecard-history.jsonl (never the repo: it can hold sales figures); --compare shows what changed since
// the last saved run. SCORECARD_ROOT / SCORECARD_HOME / SCORECARD_AWARE move the inputs (tests).
// Zero tokens, node built-ins only.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { LAYERS, paths } from "./exam.mjs"
import { READERS, WHY, runLocal } from "./lib/readers.mjs"
import { wilson } from "./lib/stats.mjs"
import { QA_FILE, reduceQa } from "./qa-snapshot.mjs"

const SELF = fileURLToPath(import.meta.url)
const REPO = path.resolve(path.dirname(SELF), "../..")
const AWARE_MAX_AGE_H = 3
const REPO_OWNER = "databayt"

const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"))
  } catch {
    return null
  }
}
const list = (v) => (Array.isArray(v) ? v : [])
const today = () => {
  const n = new Date()
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`
}

// ── one number: measured, stale or unmeasured ────────────────────────────────
const round = (x) => Math.round(x * 1000) / 1000
export function metricOf(card, which, unit, ctx, readers = READERS) {
  const beside = readers[`${unit}.${which}`]?.beside?.(ctx)
  const metric = readingOf(card, which, unit, ctx, readers)
  return beside ? { ...metric, beside } : metric
}
function readingOf(card, which, unit, ctx, readers) {
  const name = typeof card?.metric?.[which] === "string" ? card.metric[which] : null
  if (!name) return { name: null, value: null, status: "unmeasured", source: null, why: "the card names no such metric" }
  const key = `${unit}.${which}`
  const reader = readers[key]
  const source = reader?.source ?? card.metric.source ?? null
  const none = (why) => ({ name, value: null, status: "unmeasured", source, why })
  if (!reader) return none(WHY[key] ?? (source ? "no local reader for this source" : "the card names no source"))
  const got = reader.read(ctx)
  if (got.why) return none(got.why)
  const age_h = (Date.parse(ctx.now) - Date.parse(got.asOf)) / 3600000
  if (!Number.isFinite(age_h)) return none("the source does not say when it was measured")
  const ratio = got.n !== undefined
  const empty = ratio && got.n === 0
  const w = ratio && !empty ? wilson(got.k, got.n) : null
  const reading = empty ? null : { value: ratio ? round(w.p) : got.value, ...(ratio ? { k: got.k, n: got.n, lo: round(w.lo), hi: round(w.hi) } : {}), as_of: got.asOf, ...(got.brands && Object.keys(got.brands).length ? { brands: got.brands } : {}) }
  if (age_h > reader.max_h) return { name, value: null, status: "stale", source, why: `last measured ${Math.round(age_h / 24)} days ago, the limit is ${round(reader.max_h / 24)}`, last: reading }
  if (empty) return none("nothing to divide by yet: the source counts 0 cases")
  return { name, status: "measured", source, ...reading }
}
export function coverageOf(units) {
  const c = { measured: 0, stale: 0, unmeasured: 0, total: 0 }
  for (const u of units) for (const m of [u.metric.result, u.metric.leading]) (c[m.status]++, c.total++)
  return c
}

// ── inputs ───────────────────────────────────────────────────────────────────
export function loadWorld(root) {
  const dir = path.join(root, "departments")
  const packs = []
  for (const d of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) {
    const pack = readJson(path.join(dir, d, "pack.json"))
    if (!pack || typeof pack.name !== "string") continue
    packs.push({ pack, jobs: list(readJson(path.join(dir, d, "settings.json"))?.jobs) })
  }
  packs.sort((a, b) => (a.pack.level === "root" ? -1 : b.pack.level === "root" ? 1 : 0))
  return { packs, team: readJson(path.join(dir, "team.json")) ?? { people: [] } }
}

export function readAware(file, now = Date.now()) {
  const a = readJson(file)
  if (!a || !a.jobs || !Array.isArray(a.jobs.red) || !Array.isArray(a.jobs.stale)) return { ok: false, why: a ? "aware.json has no job section" : "aware.json is missing" }
  const age = (now - Date.parse(a.ts)) / 3600000
  if (!(age >= 0) || age > AWARE_MAX_AGE_H) return { ok: false, why: `aware.json is older than ${AWARE_MAX_AGE_H} hours` }
  return { ok: true, red: new Set(a.jobs.red.map((j) => j.job)), stale: new Set(a.jobs.stale.map((j) => j.job)) }
}

// baselines in time order (date, then the order they are stored); the chosen one and the one before it.
export function pickBaselines(scores, name) {
  const entries = Object.entries(scores?.baselines ?? {}).map(([k, v], i) => ({ name: k, i, date: v?.date ?? "" }))
  entries.sort((a, b) => (a.date === b.date ? a.i - b.i : a.date < b.date ? -1 : 1))
  const names = entries.map((e) => e.name)
  const cur = name ?? names[names.length - 1] ?? null
  if (cur && !names.includes(cur)) throw new Error(`no baseline named ${cur} (have: ${names.join(", ") || "none"})`)
  const at = names.indexOf(cur)
  return { cur, prev: at > 0 ? names[at - 1] : null, all: scores?.baselines ?? {} }
}

const holdout = (b, key, layer) => b?.units?.[key]?.layers?.[layer]?.split?.holdout ?? null
export function examOf(b, key) {
  const out = {}
  for (const layer of LAYERS) {
    const h = holdout(b, key, layer)
    if (h) out[layer] = { pass: h.pass, total: h.total }
  }
  return out
}
// a layer is lower when its holdout rate fell; totals differ between baselines, so the rate is compared, not the count
export function examDrops(cur, prev) {
  const drops = []
  for (const [layer, c] of Object.entries(cur)) {
    const p = prev?.[layer]
    // like with like only: the same number of held-out questions in both baselines. When the bank grew between them
    // the two grades are not comparable, and a unit is never red on a comparison that means nothing.
    if (p && p.total > 0 && c.total === p.total && c.pass < p.pass) drops.push({ layer, now: c, before: p })
  }
  return drops
}

const ownState = (u) => {
  const why = []
  for (const k of u.jobs.red_keys) why.push(`job red: ${k}`)
  for (const k of u.jobs.stale_keys) why.push(`job stale: ${k}`)
  for (const d of u.drops) why.push(`exam holdout ${d.layer} ${d.now.pass}/${d.now.total} below ${d.prevName} ${d.before.pass}/${d.before.total}`)
  if (why.length) return { state: "red", why }
  return u.metric.result.status === "measured" ? { state: "green", why: [] } : { state: "unknown", why: [`result ${u.metric.result.status}`] }
}

// ── build ────────────────────────────────────────────────────────────────────
export function build(root, { dept, baseline, aware, date = today(), issues = null, now = new Date().toISOString(), home = os.homedir(), awareFile = null, run = runLocal, readers = READERS } = {}) {
  const { packs, team } = loadWorld(root)
  const { cur, prev, all } = pickBaselines(readJson(paths(root).scores), baseline)
  const B = all[cur] ?? null
  const P = prev ? all[prev] : null
  const memo = new Map() // two cards can name one command: run it once
  const once = (cmd, args, opts) => {
    const k = JSON.stringify([cmd, args])
    if (!memo.has(k)) memo.set(k, run(cmd, args, opts))
    return memo.get(k)
  }
  const ctx = { root, home, awareFile, date, now, run: once }
  const headsOf = (name) => list(team.people).filter((p) => list(p.lead_of).includes(name)).map((p) => p.login)
  const mk = (id, level, dname, sub, card, jobsList, examKey) => {
    const keys = [...new Set(jobsList.map((j) => j.key))]
    const red_keys = aware.ok ? keys.filter((k) => aware.red.has(k)) : []
    const stale_keys = aware.ok ? keys.filter((k) => aware.stale.has(k) && !aware.red.has(k)) : []
    const exam = B ? examOf(B, examKey) : {}
    const drops = examDrops(exam, P ? examOf(P, examKey) : null).map((d) => ({ ...d, prevName: prev }))
    const u = {
      id, level, dept: dname, sub, head: headsOf(sub ?? dname),
      metric: { result: metricOf(card, "result", id, ctx, readers), leading: metricOf(card, "leading", id, ctx, readers) },
      exam,
      jobs: { total: keys.length, red: aware.ok ? red_keys.length : null, stale: aware.ok ? stale_keys.length : null, keys, health: aware.ok ? "known" : "unknown", red_keys, stale_keys },
      issues: issues ? { open: issues(dname, sub) } : null,
      drops,
    }
    const s = ownState(u)
    return Object.assign(u, { state: s.state, why: s.why })
  }
  const units = []
  const sorted = packs.filter((x) => !dept || x.pack.name === dept)
  for (const { pack, jobs } of sorted) {
    const isRoot = pack.level === "root"
    const dname = pack.name
    const subs = list(pack.subs).filter((s) => typeof s?.name === "string")
    const subUnits = subs.map((s) => {
      const mine = jobs.filter((j) => list(j.subs).includes(s.name))
      return mk(`${dname}/${s.name}`, "sub", dname, s.name, s.card, mine, `company/${dname}/${s.name}`)
    })
    const d = mk(dname, isRoot ? "ceo" : "department", dname, null, pack.card, jobs, `company/${dname}`)
    if (isRoot) d.issues = null
    // roll up: red when any sub is red. Green never travels up: a department is green on its own result number
    const redSub = subUnits.filter((s) => s.state === "red")
    if (redSub.length) {
      d.why = [...(d.state === "red" ? d.why : []), ...redSub.map((s) => `sub ${s.sub} is red`)]
      d.state = "red"
    }
    units.push(d, ...subUnits)
  }
  // ceo: red when any department is red; its leading number is the count of green units
  const ceo = units.find((u) => u.level === "ceo")
  if (ceo && !dept) {
    const depts = units.filter((u) => u.level === "department")
    const redDepts = depts.filter((u) => u.state === "red")
    if (redDepts.length) {
      ceo.why = [...(ceo.state === "red" ? ceo.why : []), ...redDepts.map((u) => `department ${u.dept} is red`)]
      ceo.state = "red"
    }
  }
  const totals = { green: 0, red: 0, unknown: 0, units: units.length }
  const count = () => {
    totals.green = totals.red = totals.unknown = 0
    for (const u of units) totals[u.state]++
  }
  count()
  if (ceo && !dept && ceo.metric.leading.name && /units green/.test(ceo.metric.leading.name)) {
    ceo.metric.leading = { name: ceo.metric.leading.name, status: "measured", value: totals.green, as_of: now, source: "scorecard.mjs (this table)" }
  }
  const out = units.map(({ drops, jobs, ...u }) => ({ ...u, jobs: { total: jobs.total, red: jobs.red, stale: jobs.stale, keys: jobs.keys, ...(jobs.health === "unknown" ? { health: "unknown" } : {}) } }))
  // the whole exam tree's holdout, kept apart by layer, so --save records what the trend is later read from
  const exam = { baseline: cur, layers: B ? examOf(B, "company") : {} }
  return { date, baseline: cur, previous: prev, exam, aware: aware.ok ? "read" : aware.why, coverage: coverageOf(out), units: out, totals }
}

// ── issues: one gh call per repo, counted locally ────────────────────────────
export function issueCounter(repos, run = ghList) {
  const per = new Map()
  for (const r of repos) per.set(r, run(r))
  return (dept, sub) => {
    let n = 0
    for (const rows of per.values()) {
      if (!rows) continue
      for (const i of rows) {
        const names = list(i.labels).map((l) => l.name)
        if (names.includes(`dept:${dept}`) && (!sub || names.includes(`sub:${sub}`))) n++
      }
    }
    return n
  }
}
function ghList(repo) {
  const r = spawnSync("gh", ["issue", "list", "--repo", `${REPO_OWNER}/${repo}`, "--state", "open", "--limit", "1000", "--json", "number,labels"], { encoding: "utf8" })
  if (r.status !== 0) return null
  try {
    return JSON.parse(r.stdout)
  } catch {
    return null
  }
}

// ── print ────────────────────────────────────────────────────────────────────
const short = (s) => String(s).replace(/\s*\(.*$/, "")
const pc = (x) => `${Math.round(100 * x)}%`
const valueText = (m) => (m.n === undefined ? String(m.value) : `${m.k}/${m.n} (${pc(m.lo)}-${pc(m.hi)})`)
const brandText = (m) => (m.brands ? ` [${Object.entries(m.brands).map(([b, v]) => `${b} ${v}`).join(", ")}]` : "")
const metricText = (m) => `${short(m.name ?? "-")} = ${m.status === "measured" ? valueText(m) + brandText(m) : m.status === "stale" ? `stale (${m.why.split(",")[0]})` : "unmeasured"}${m.beside ? `, beside it: ${m.beside}` : ""}`
const coverageText = (c) => `numbers: ${c.measured} of ${c.total} measured, ${c.stale} stale, ${c.unmeasured} unmeasured`
const examText = (e) => {
  const keys = Object.keys(e)
  return keys.length ? keys.map((l) => `${l} ${e[l].pass}/${e[l].total}`).join(" ") : "none"
}
export function render(r) {
  const lines = []
  for (const u of r.units) {
    const pad = u.level === "sub" ? "    " : u.level === "department" ? "  " : ""
    const label = u.level === "sub" ? u.sub : u.dept
    const jobs = u.jobs.health === "unknown" ? `${u.jobs.total} (health unknown)` : `${u.jobs.total} (${u.jobs.red} red, ${u.jobs.stale} stale)`
    const parts = [`${pad}${label}`, `head ${u.head.length ? u.head.join(",") : "-"}`, `result ${metricText(u.metric.result)}`, `leading ${metricText(u.metric.leading)}`, `exam holdout ${examText(u.exam)}`, `jobs ${jobs}`]
    if (u.issues) parts.push(`issues ${u.issues.open}`)
    parts.push(u.state.toUpperCase() + (u.state === "red" ? ` (${u.why.join("; ")})` : ""))
    lines.push(parts.join(" | "))
  }
  lines.push(`units: ${r.totals.green} green, ${r.totals.red} red, ${r.totals.unknown} unknown`, coverageText(r.coverage))
  return lines.join("\n")
}

// ── history: one line per saved run, on this machine only ────────────────────
export function snapshot(r, at) {
  const numbers = {}
  for (const u of r.units) for (const w of ["result", "leading"]) if (u.metric[w].status === "measured") numbers[`${u.id}.${w}`] = valueText(u.metric[w])
  return { at, coverage: r.coverage, totals: r.totals, numbers, exam: r.exam }
}
export function compare(now, before) {
  if (!before) return "compare: no saved run yet (--save keeps one)"
  const lines = [`since ${before.at.slice(0, 16)}: measured ${before.coverage.measured} -> ${now.coverage.measured} of ${now.coverage.total}, green ${before.totals.green} -> ${now.totals.green}, red ${before.totals.red} -> ${now.totals.red}`]
  for (const k of [...new Set([...Object.keys(before.numbers), ...Object.keys(now.numbers)])].sort()) {
    const [a, b] = [before.numbers[k] ?? "not measured", now.numbers[k] ?? "not measured"]
    if (a !== b) lines.push(`  ${k}: ${a} -> ${b}`)
  }
  return lines.join("\n")
}
export function lastSaved(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").trim().split("\n").at(-1))
  } catch {
    return null
  }
}

function main() {
  const argv = process.argv.slice(2)
  if (argv.includes("--test")) process.exit(test() ? 0 : 1)
  const flag = (n) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : null)
  const root = process.env.SCORECARD_ROOT ? path.resolve(process.env.SCORECARD_ROOT) : REPO
  const home = process.env.SCORECARD_HOME ? path.resolve(process.env.SCORECARD_HOME) : os.homedir()
  const awareFile = process.env.SCORECARD_AWARE ?? path.join(home, ".claude", "state", "aware.json")
  const historyFile = path.join(home, ".claude", "state", "scorecard-history.jsonl")
  try {
    const dept = flag("dept")
    let issues = null
    if (argv.includes("--issues")) {
      const repos = new Set()
      for (const { pack } of loadWorld(root).packs) if (!dept || pack.name === dept) for (const r of list(pack.repos)) repos.add(r)
      issues = issueCounter([...repos])
    }
    const r = build(root, { dept, baseline: flag("baseline"), aware: readAware(awareFile), issues, home, awareFile })
    if (dept && !r.units.length) throw new Error(`no department named ${dept}`)
    console.log(argv.includes("--json") ? JSON.stringify(r, null, 2) : render(r))
    if (dept && (argv.includes("--save") || argv.includes("--compare"))) throw new Error("--save and --compare take the whole company: drop --dept")
    const snap = snapshot(r, new Date().toISOString())
    if (argv.includes("--compare")) console.error(compare(snap, lastSaved(historyFile)))
    if (argv.includes("--save")) fs.appendFileSync(historyFile, `${JSON.stringify(snap)}\n`)
  } catch (e) {
    console.error(`scorecard: ${e.message}`)
    process.exit(2)
  }
}

// ── self-test ────────────────────────────────────────────────────────────────
function test() {
  const fails = []
  const t = (name, fn) => {
    try {
      fn()
      console.log("ok   " + name)
    } catch (e) {
      fails.push(name)
      console.log("FAIL " + name + ": " + e.message)
    }
  }
  const ok = (c, m = "") => {
    if (!c) throw new Error(m || "assertion failed")
  }
  const eq = (a, b) => ok(JSON.stringify(a) === JSON.stringify(b), `expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`)

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "scorecard-"))
  const put = (rel, obj) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), JSON.stringify(obj))
  }
  const lay = (h) => ({ department: { split: { holdout: h } } })
  const card = (extra = {}) => ({ metric: { result: "things done", leading: "things waiting", ...extra } })
  put("departments/ceo/pack.json", { name: "ceo", level: "root", card: { metric: { result: "paying", leading: "units green on the scorecard" } } })
  put("departments/alpha/pack.json", { name: "alpha", repos: ["r1"], card: card(), subs: [{ name: "one", card: card() }, { name: "two", card: card() }] })
  put("departments/beta/pack.json", { name: "beta", repos: ["r1", "r2"], card: card(), subs: [{ name: "three", card: card({ source: "somewhere/else.json" }) }] })
  put("departments/gamma/pack.json", { name: "gamma", card: card(), subs: [{ name: "four", card: card() }] })
  put("departments/alpha/settings.json", { jobs: [{ key: "j-red", subs: ["one"] }, { key: "j-ok", subs: null }] })
  put("departments/beta/settings.json", { jobs: [{ key: "j-stale", subs: ["three"] }] })
  put("departments/team.json", { people: [{ login: "ann", lead_of: ["alpha", "one"] }, { login: "bob", lead_of: [] }] })
  put(".claude/engine.json", { sync: { tiers: ["a", "b", "c"], a: "2026-12-10", b: "2026-12-01", c: null, cadence_days: { a: 7, b: 7, c: 7 } } })
  const base = (hp, ht) => ({ date: "2026-12-01", units: { "company/alpha/one": { layers: lay({ pass: hp, total: ht }) }, "company/alpha/two": { layers: lay({ pass: 5, total: 10 }) }, "company/beta/three": { layers: lay({ pass: 5, total: 10 }) } } })
  put(".claude/memory/unit-scores.json", { baselines: { A: base(5, 10), B: { ...base(4, 10), date: "2026-12-02" } } })
  const awareFile = path.join(root, "aware.json")
  const writeAware = (ts, red, stale) => fs.writeFileSync(awareFile, JSON.stringify({ ts, jobs: { red: red.map((job) => ({ job })), stale: stale.map((job) => ({ job })) } }))
  const now = Date.now()
  const get = (r, id) => r.units.find((u) => u.id === id)
  const aw = () => readAware(awareFile, now)
  const NOW = "2026-12-11T12:00:00.000Z"
  const fixture = (value, asOf = NOW) => ({ source: "a fixture", max_h: 24, read: () => ({ value, asOf }) })
  const FIX = { "alpha.result": fixture(1), "alpha/two.result": fixture(3), "beta.leading": READERS["rnd.leading"], "beta/three.result": fixture(9, "2026-12-01") }
  const run = (o = {}) => build(root, { aware: aw(), date: "2026-12-11", now: NOW, home: root, awareFile, run: () => null, readers: FIX, ...o })

  t("counts units: ceo + 3 departments + 4 subs, totals add up", () => {
    writeAware(new Date(now).toISOString(), [], [])
    const r = run()
    eq(r.units.length, 8)
    eq(r.totals.green + r.totals.red + r.totals.unknown, 8)
  })
  t("a red job makes the sub red, then its department, then ceo, with the reason", () => {
    writeAware(new Date(now).toISOString(), ["j-red"], [])
    const r = run()
    eq(get(r, "alpha/one").state, "red")
    ok(get(r, "alpha/one").why.some((w) => w.includes("job red: j-red")))
    eq(get(r, "alpha").state, "red")
    ok(get(r, "alpha").why.includes("sub one is red"))
    eq(get(r, "ceo").state, "red")
    eq(get(r, "alpha/two").state !== "red", true)
  })
  t("exam holdout below the previous baseline is red; equal or higher is not", () => {
    writeAware(new Date(now).toISOString(), [], [])
    const r = run()
    eq(get(r, "alpha/one").state, "red")
    ok(get(r, "alpha/one").why[0].includes("below A 5/10"), get(r, "alpha/one").why[0])
    eq(get(r, "alpha/two").state, "green")
    eq(run({ baseline: "A" }).totals.red, 0)
  })
  t("grades are compared like with like: same total, fewer passes; a grown bank is no comparison", () => {
    eq(examDrops({ department: { pass: 4, total: 20 } }, { department: { pass: 3, total: 10 } }).length, 0)
    eq(examDrops({ department: { pass: 4, total: 20 } }, { department: { pass: 6, total: 20 } }).length, 1)
    eq(examDrops({ department: { pass: 6, total: 20 } }, { department: { pass: 6, total: 20 } }).length, 0)
  })
  t("a stale job is red with its own reason", () => {
    writeAware(new Date(now).toISOString(), [], ["j-stale"])
    const r = run({ baseline: "A" })
    eq(get(r, "beta/three").state, "red")
    ok(get(r, "beta/three").why[0].startsWith("job stale"))
    eq(get(r, "beta/three").jobs.stale, 1)
  })
  t("green needs a fresh result number of its own: jobs, an exam, a stale number or a green sub are not enough", () => {
    writeAware(new Date(now).toISOString(), [], [])
    const r = run()
    eq(get(r, "gamma/four").state, "unknown")
    eq(get(r, "gamma").state, "unknown")
    eq(get(r, "ceo").state, "red")
    eq(get(r, "alpha/two").state, "green")
    const a = run({ baseline: "A", readers: { "alpha/two.result": fixture(3), "beta/three.result": fixture(9, "2026-12-01") } })
    eq(get(a, "alpha/two").state, "green")
    eq(get(a, "alpha").state, "unknown")
    eq(get(a, "alpha/one").state, "unknown")
    eq(get(a, "beta/three").why, ["result stale"])
    eq(get(a, "ceo").state, "unknown")
  })
  t("aware.json missing, without job section or too old: jobs unknown, never guessed", () => {
    fs.rmSync(awareFile, { force: true })
    eq(readAware(awareFile, now).ok, false)
    writeAware(new Date(now - 4 * 3600000).toISOString(), ["j-red"], [])
    const r = run()
    eq(r.aware.includes("older"), true)
    eq(get(r, "alpha/one").jobs.red, null)
    eq(get(r, "alpha/one").jobs.health, "unknown")
    ok(render(r).includes("health unknown"))
    fs.writeFileSync(awareFile, JSON.stringify({ ts: new Date(now).toISOString() }))
    eq(readAware(awareFile, now).ok, false)
  })
  t("a job with subs null counts for its department only", () => {
    writeAware(new Date(now).toISOString(), [], [])
    const r = run()
    eq(get(r, "alpha").jobs.total, 2)
    eq(get(r, "alpha/one").jobs.total, 1)
    eq(get(r, "alpha/two").jobs.total, 0)
  })
  t("metrics: a value only from a registered source, the rest unmeasured with a reason", () => {
    writeAware(new Date(now).toISOString(), [], [])
    const r = run()
    eq(get(r, "beta").metric.leading.value, 2) // b is 10 days old (cadence 7), c never synced; a is fresh
    eq(get(r, "beta").metric.leading.source, READERS["rnd.leading"].source)
    eq(get(r, "beta").metric.result.value, null)
    eq(get(r, "beta/three").metric.leading.value, null)
    eq(get(r, "alpha").metric.leading.value, null)
    ok(render(r).includes("unmeasured"))
  })
  t("ceo's leading number is the count of green units", () => {
    writeAware(new Date(now).toISOString(), [], [])
    const r = run({ baseline: "A" })
    eq(get(r, "ceo").metric.leading.value, r.totals.green)
  })
  t("heads come from team.json lead_of; none prints a dash", () => {
    const r = run()
    eq(get(r, "alpha").head, ["ann"])
    eq(get(r, "alpha/one").head, ["ann"])
    eq(get(r, "alpha/two").head, [])
    ok(render(r).includes("head -"))
  })
  t("--dept limits the units and leaves ceo out", () => {
    const r = run({ dept: "alpha" })
    eq(r.units.map((u) => u.id), ["alpha", "alpha/one", "alpha/two"])
  })
  t("an unknown baseline name throws; one baseline has no previous", () => {
    let threw = false
    try {
      run({ baseline: "Z" })
    } catch {
      threw = true
    }
    ok(threw)
    eq(pickBaselines({ baselines: { A: { date: "2026-12-01" } } }).prev, null)
    eq(pickBaselines({ baselines: { B: { date: "2026-12-02" }, A: { date: "2026-12-01" } } }).cur, "B")
  })
  t("issues: one list per repo, counted locally by dept and sub label; ceo carries none", () => {
    const calls = []
    const rows = { r1: [{ labels: [{ name: "dept:alpha" }, { name: "sub:one" }] }, { labels: [{ name: "dept:alpha" }] }], r2: [{ labels: [{ name: "dept:beta" }] }] }
    const count = issueCounter(["r1", "r2"], (r) => (calls.push(r), rows[r]))
    eq(calls, ["r1", "r2"])
    eq(count("alpha", null), 2)
    eq(count("alpha", "one"), 1)
    eq(count("beta", "three"), 0)
    const r = run({ issues: count })
    eq(get(r, "alpha").issues, { open: 2 })
    eq(get(r, "ceo").issues, null)
    eq(run().units.every((u) => u.issues === null), true)
  })
  const history = (...runs) => {
    fs.mkdirSync(path.join(root, ".claude/state"), { recursive: true })
    fs.writeFileSync(path.join(root, ".claude/state/scorecard-history.jsonl"), runs.map((x) => `${JSON.stringify(x)}\n`).join(""))
  }
  const saved = (baseline, layers) => ({ at: NOW, exam: { baseline, layers } })
  const trend = () => metricOf({ metric: { result: "exam and bench score trend" } }, "result", "rnd/benchmark", { root, home: root, now: NOW })
  t("exam trend: 3/10 then 5/10 reads +2, layers stay apart, the bench sits beside it and is never added", () => {
    put(".claude/memory/textbook-scores.json", { benchmark: { current: { label: "v1", date: "2026-10-25", assertRate: 0.95 } } })
    history(saved("A", { match: { pass: 3, total: 10 }, board: { pass: 6, total: 10 } }), saved("B", { match: { pass: 5, total: 10 }, board: { pass: 5, total: 10 } }))
    const m = trend()
    eq(m.value, "match +2 (3/10 -> 5/10), board -1 (6/10 -> 5/10), baseline A -> B")
    eq(m.beside, "textbook bench v1 assertRate 95.0% on 2026-10-25")
  })
  t("exam trend: a run saved without an exam or a grown bank gives no number, and the bench still shows", () => {
    history({ at: NOW }, saved("B", { match: { pass: 5, total: 10 } }))
    eq([trend().status, trend().value], ["unmeasured", null])
    ok(trend().beside.includes("95.0%"))
    history(saved("A", { match: { pass: 3, total: 10 } }), saved("B", { match: { pass: 5, total: 20 } }))
    eq(trend().status, "unmeasured")
    ok(trend().why.includes("not comparable"))
  })
  t("exam trend: what --save keeps is what the trend reads", () => {
    const r = run()
    history(snapshot(run({ baseline: "A" }), NOW), snapshot(r, NOW))
    eq(snapshot(r, NOW).exam, { baseline: "B", layers: {} })
    put(".claude/memory/unit-scores.json", { baselines: { A: { date: "2026-12-01", units: { company: { layers: lay({ pass: 3, total: 10 }) } } }, B: { date: "2026-12-02", units: { company: { layers: lay({ pass: 5, total: 10 }) } } } } })
    history(snapshot(run({ baseline: "A" }), NOW), snapshot(run(), NOW))
    ok(trend().value.startsWith("department +2 "), trend().value)
  })
  t("signed QA: 2 signed and 1 blocked prints 2; no file prints unmeasured", () => {
    const home = path.join(root, "qa-world")
    put("qa-world/departments/tech/pack.json", { name: "tech", card: card(), subs: [{ name: "quality", card: card({ leading: "blocks with a signed QA" }) }] })
    const line = () => render(build(home, { aware: aw(), date: "2026-12-11", now: NOW, home, awareFile, run: () => null })).split("\n").find((l) => l.trim().startsWith("quality |"))
    ok(line().includes("blocks with a signed QA = unmeasured"), line())
    const issue = (number, label, block, stateReason = "COMPLETED") => ({ number, state: stateReason ? "CLOSED" : "OPEN", stateReason: stateReason ?? "", labels: [{ name: label }, { name: `block:${block}` }] })
    const three = [issue(1, "qa-signoff", "admission"), issue(2, "qa-signoff", "fees"), issue(3, "qa-blocked", "exams", null)]
    put(`qa-world/${QA_FILE}`, reduceQa({ hogwarts: three }, NOW))
    ok(line().includes("blocks with a signed QA = 2 [hogwarts 2]"), line())
    // only the newest issue of a block counts, a rejected signoff is none, and the same name in another repo is another block
    const later = [...three, issue(4, "qa-blocked", "fees", null), issue(5, "qa-signoff", "exams", "NOT_PLANNED")]
    const out = reduceQa({ hogwarts: [...later, later[0]], mkan: [issue(1, "qa-signoff", "fees")] }, NOW)
    eq(out.blocks.map((b) => `${b.repo}/${b.block} ${b.latest}`), ["hogwarts/admission signed", "hogwarts/fees blocked", "hogwarts/exams rejected", "mkan/fees signed"])
    eq(out.blocks[0].counts.signed, 1)
    put(`qa-world/${QA_FILE}`, out)
    ok(line().includes("= 2 [hogwarts 1, mkan 1]"), line())
    put(`qa-world/${QA_FILE}`, reduceQa({ hogwarts: [], mkan: [] }, NOW))
    ok(line().includes("signed QA = 0"), line())
    put(`qa-world/${QA_FILE}`, reduceQa({ hogwarts: three }, "2026-12-01T00:00:00Z"))
    ok(line().includes("signed QA = stale"), line())
  })
  t("read only: the fixture tree is unchanged after a run", () => {
    const snap = () => JSON.stringify(fs.readdirSync(root, { recursive: true }).sort())
    const before = snap()
    run()
    eq(snap(), before)
  })

  fs.rmSync(root, { recursive: true, force: true })
  console.log(fails.length ? `scorecard: ${fails.length} failed` : "scorecard: all passed")
  return fails.length === 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) main()
