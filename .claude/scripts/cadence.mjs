#!/usr/bin/env node
// cadence.mjs — every unit's rhythm becomes a review issue (departments/_shared/unit.md, "Jobs and issues").
//
//   node .claude/scripts/cadence.mjs list [--dept d]            every cadence entry of every unit, one line each
//   node .claude/scripts/cadence.mjs due [--date YYYY-MM-DD]    the entries due on that day (default today, local time)
//   node .claude/scripts/cadence.mjs tick [--date …] [--dry-run] [--json]
//   node .claude/scripts/cadence.mjs --test
//
// A unit is a department pack (departments/*/pack.json → card.cadence) or one of its subs (subs[].card.cadence);
// a pack with level "root" is the top unit (`ceo`). `tick` only OPENS review issues: it never runs a formula and
// never sends anything. One issue per department per week (daily + weekly entries, filed for the company week that
// starts on Sunday) and one per department per month (monthly entries). Each is created through
// scripts/issues/ensure.mjs with --standing (the `standing` label, no rate: label), so it never scores, and
// --key makes a second tick the same week or month a no-op. Zero tokens, node built-ins only.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const SELF = fileURLToPath(import.meta.url)
const ROOT = path.resolve(path.dirname(SELF), "../..")

// Departments whose reviews are private go to the private repo; everything else goes to kun.
const PRIVATE = { sales: "ops", support: "ops" }
const PUBLIC_REPO = "kun"
const ROOT_DEPT = "business" // the label taxonomy has no `ceo` yet: the root unit's issue carries dept:business
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]

// ── dates (plain y/m/d in UTC arithmetic: no time zone, no DST) ──────────────
export function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ""))
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = new Date(Date.UTC(y, mo - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? { y, m: mo, d } : null
}
const toUtc = ({ y, m, d }) => Date.UTC(y, m - 1, d)
const fromUtc = (t) => {
  const x = new Date(t)
  return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() }
}
const p2 = (n) => String(n).padStart(2, "0")
export const fmt = ({ y, m, d }) => `${y}-${p2(m)}-${p2(d)}`
export const dowOf = (date) => new Date(toUtc(date)).getUTCDay() // 0 = Sunday
export const daysInMonth = ({ y, m }) => new Date(Date.UTC(y, m, 0)).getUTCDate()
export const localToday = () => {
  const n = new Date()
  return fmt({ y: n.getFullYear(), m: n.getMonth() + 1, d: n.getDate() })
}
const asDate = (x) => (typeof x === "string" ? parseDate(x) : x)

// The company week starts on Sunday. weekOf(date) -> { sunday, year, week, key } where sunday is the Sunday on or
// before `date`, and year + week are the ISO-8601 year and week number OF THAT SUNDAY (the Mon-Sun week it ends).
export function weekOf(dateIn) {
  const date = asDate(dateIn)
  const sun = fromUtc(toUtc(date) - dowOf(date) * 86400000)
  const t = toUtc(sun)
  const thursday = t + (3 - ((dowOf(sun) + 6) % 7)) * 86400000 // the Thursday of the ISO week the Sunday sits in
  const th = fromUtc(thursday)
  const week = 1 + Math.floor((thursday - Date.UTC(th.y, 0, 1)) / 86400000 / 7)
  return { sunday: fmt(sun), year: th.y, week, key: `${th.y}-w${p2(week)}` }
}

// ── due ──────────────────────────────────────────────────────────────────────
// `when`: daily | weekly:<sun..sat> | monthly:<1..28> | monthly:<-1..-7> (n days before the month's last day).
export function parseWhen(when) {
  const s = String(when ?? "").trim()
  if (s === "daily") return { kind: "daily" }
  let m = /^weekly:(sun|mon|tue|wed|thu|fri|sat)$/.exec(s)
  if (m) return { kind: "weekly", dow: DAYS.indexOf(m[1]) }
  m = /^monthly:(-?\d{1,2})$/.exec(s)
  if (m) {
    const n = Number(m[1])
    if ((n >= 1 && n <= 28) || (n <= -1 && n >= -7)) return { kind: "monthly", n }
  }
  return null
}
// The day of month a monthly entry falls on, in the month of `date`.
export function monthlyDay(n, date) {
  return n > 0 ? n : daysInMonth(date) + n
}
export function isDue(when, dateIn) {
  const w = parseWhen(when)
  const date = asDate(dateIn)
  if (!w || !date) return false
  if (w.kind === "daily") return true
  if (w.kind === "weekly") return dowOf(date) === w.dow
  return date.d === monthlyDay(w.n, date)
}

// ── units ────────────────────────────────────────────────────────────────────
export function loadPacks(root = ROOT) {
  const dir = path.join(root, "departments")
  let names = []
  try {
    names = fs.readdirSync(dir).sort()
  } catch {
    return []
  }
  const out = []
  for (const d of names) {
    if (d.startsWith("_")) continue
    try {
      out.push(JSON.parse(fs.readFileSync(path.join(dir, d, "pack.json"), "utf8")))
    } catch {
      /* a folder without a pack is not a department */
    }
  }
  return out
}
export function loadTeam(root = ROOT) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, "departments", "team.json"), "utf8"))
  } catch {
    return { people: [] }
  }
}

// [{ dept, title, root, unit, sub, cadence: [{ id, when, what, formula?, job? }] }] — units with at least one entry.
// `dept` is the group key: the department name, or the pack name of a root pack.
export function unitsOf(packs) {
  const out = []
  const entriesOf = (card) =>
    (Array.isArray(card?.cadence) ? card.cadence : []).filter((e) => e && typeof e === "object" && e.when).map((e) => ({ id: e.id ?? null, when: e.when, what: e.what ?? "", formula: e.formula ?? null, job: e.job ?? null }))
  for (const pack of packs ?? []) {
    if (!pack?.name) continue
    const root = pack.level === "root"
    const base = { dept: pack.name, title: pack.title ?? pack.name, root }
    const own = entriesOf(pack.card)
    if (own.length) out.push({ ...base, unit: pack.name, sub: null, cadence: own })
    for (const s of pack.subs ?? []) {
      const c = entriesOf(s?.card)
      if (s?.name && c.length) out.push({ ...base, unit: s.name, sub: s.name, cadence: c })
    }
  }
  return out
}
const flat = (units) => units.flatMap((u) => u.cadence.map((e) => ({ ...e, dept: u.dept, unit: u.unit, title: u.title, root: u.root })))

// ── plan: the issues a tick files ───────────────────────────────────────────
export const repoOf = (dept) => PRIVATE[dept] ?? PUBLIC_REPO
export function leadOf(team, dept) {
  const key = dept === "ceo" ? ROOT_DEPT : dept
  return (team?.people ?? []).find((p) => (p.lead_of ?? []).includes(key))?.login ?? null
}
const line = (e) => `- [ ] **${e.unit}** — ${e.what} (${e.when}${e.formula ? `, formula \`${e.formula}\`` : ""}${e.job ? `, job \`${e.job}\`` : ""})`
const bodyOf = (dept, entries, kind) =>
  `This is the ${kind} rhythm of the units below: tick each line when it is done. The two numbers for each unit are on its card (\`departments/${dept}/pack.json\`).\n\n` +
  entries.map(line).join("\n") +
  "\n"

// plan(packs, team, date) -> [{ repo, dept, issueDept, title, key, lead, entries, body, kind }]
export function plan(packs, team, dateIn) {
  const date = asDate(dateIn)
  const byDept = new Map()
  for (const e of flat(unitsOf(packs))) {
    if (!byDept.has(e.dept)) byDept.set(e.dept, { title: e.title, root: e.root, entries: [] })
    byDept.get(e.dept).entries.push(e)
  }
  const out = []
  const wk = weekOf(date)
  for (const [dept, g] of byDept) {
    const base = { repo: repoOf(dept), dept, issueDept: g.root ? ROOT_DEPT : dept, lead: leadOf(team, dept) }
    const weekly = g.entries.filter((e) => /^(daily|weekly:)/.test(e.when) && parseWhen(e.when))
    if (weekly.length)
      out.push({ ...base, kind: "weekly", title: `${g.title} review, week of ${wk.sunday}`, key: `cadence-${dept}-${wk.key}`, entries: weekly, body: bodyOf(dept, weekly, "weekly") })
    const monthly = g.entries.filter((e) => /^monthly:/.test(e.when) && parseWhen(e.when))
    if (monthly.length) {
      // filed from the day the earliest monthly entry is due; a tick later in the month still files it (the key keeps it once)
      const first = Math.min(...monthly.map((e) => monthlyDay(parseWhen(e.when).n, date)))
      if (date.d >= first) {
        const ym = `${date.y}-${p2(date.m)}`
        out.push({ ...base, kind: "monthly", title: `${g.title} month review, ${ym}`, key: `cadence-${dept}-${date.y}-m${p2(date.m)}`, entries: monthly, body: bodyOf(dept, monthly, "monthly") })
      }
    }
  }
  return out
}

// The ensure.mjs arguments for one planned issue. `--standing`, never `--rate`; the body goes on stdin.
export function ensureArgs(i) {
  return ["scripts/issues/ensure.mjs", "--repo", i.repo, "--title", i.title, "--type", "ops", "--dept", i.issueDept, "--standing", "--key", i.key, "--priority", "P3", ...(i.lead ? ["--for", i.lead] : []), "--body-file", "-"]
}

// ── CLI ──────────────────────────────────────────────────────────────────────
const quote = (a) => (/^[\w./:@=,-]+$/.test(a) ? a : JSON.stringify(a))

function tick({ date, dryRun, json, root = ROOT }) {
  const issues = plan(loadPacks(root), loadTeam(root), date)
  const results = []
  for (const i of issues) {
    const args = ensureArgs(i)
    const r = { repo: i.repo, key: i.key, title: i.title, command: "node " + args.map(quote).join(" ") }
    if (dryRun) {
      r.action = "would-file"
      if (!json) console.log(`${r.command}\n--- body (stdin) ---\n${i.body}`)
    } else {
      const p = spawnSync("node", args, { cwd: root, input: i.body, encoding: "utf8", timeout: 120000 })
      r.action = p.status === 0 ? "filed-or-found" : "failed"
      r.output = String(p.status === 0 ? p.stdout : p.stderr || p.error?.message || "").trim()
      if (!json) console.log(`${r.action} ${i.repo} ${i.key} ${r.output}`)
    }
    results.push(r)
  }
  if (json) console.log(JSON.stringify({ date: fmt(date), dryRun: !!dryRun, issues: results }, null, 1))
  else if (!results.length) console.log(`cadence: nothing to file for ${fmt(date)}`)
  return results.every((r) => r.action !== "failed")
}

const row = (e) => `${e.dept}${e.unit !== e.dept ? "/" + e.unit : ""}\t${e.when}\t${e.id ?? "-"}\t${e.what}${e.formula ? "  [" + e.formula + "]" : ""}${e.job ? "  {" + e.job + "}" : ""}`

function main() {
  const argv = process.argv.slice(2)
  if (argv.includes("--test")) process.exit(test() ? 0 : 1)
  const flag = (n) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : null)
  const cmd = argv[0]
  const date = flag("date") ? parseDate(flag("date")) : parseDate(localToday())
  if (!date) {
    console.error("cadence: --date must be YYYY-MM-DD")
    process.exit(1)
  }
  if (cmd === "list") {
    const only = flag("dept")
    const rows = flat(unitsOf(loadPacks())).filter((e) => !only || e.dept === only)
    console.log(rows.length ? rows.map(row).join("\n") : "no cadence entries yet")
  } else if (cmd === "due") {
    const rows = flat(unitsOf(loadPacks())).filter((e) => isDue(e.when, date))
    console.log(rows.length ? rows.map(row).join("\n") : `nothing due on ${fmt(date)}`)
  } else if (cmd === "tick") {
    process.exit(tick({ date, dryRun: argv.includes("--dry-run"), json: argv.includes("--json") }) ? 0 : 1)
  } else {
    console.error("usage: cadence.mjs list [--dept d] | due [--date D] | tick [--date D] [--dry-run] [--json] | --test")
    process.exit(1)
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
  const D = parseDate

  t("daily is due every day", () => ok(isDue("daily", D("2026-12-09")) && isDue("daily", "2027-02-28")))
  t("weekly:<day> is due on that weekday only", () => {
    ok(isDue("weekly:sun", D("2026-12-13")) && !isDue("weekly:sun", D("2026-12-14")))
    ok(isDue("weekly:thu", D("2026-12-10")) && isDue("weekly:sat", D("2026-12-12")))
  })
  t("monthly:<n> is due on day n", () => ok(isDue("monthly:1", D("2026-12-01")) && isDue("monthly:15", D("2026-12-15")) && !isDue("monthly:15", D("2026-12-14"))))
  t("monthly:-1 is the day before the last day: 28-, 30- and 31-day months", () => {
    ok(isDue("monthly:-1", D("2027-02-27")) && !isDue("monthly:-1", D("2027-02-28"))) // 28 days
    ok(isDue("monthly:-1", D("2026-11-29")) && !isDue("monthly:-1", D("2026-11-30"))) // 30 days
    ok(isDue("monthly:-1", D("2026-12-30")) && !isDue("monthly:-1", D("2026-12-31"))) // 31 days
    ok(isDue("monthly:-1", D("2028-02-28")), "leap February has 29 days") // 29 days
  })
  t("monthly:-7 counts seven days before the last day", () => ok(isDue("monthly:-7", D("2027-02-21")) && isDue("monthly:-7", D("2026-11-23")) && isDue("monthly:-7", D("2026-12-24"))))
  t("a malformed when is never due", () => ok(!isDue("weekly:funday", D("2026-12-13")) && !isDue("monthly:0", D("2026-12-13")) && !isDue("monthly:29", D("2026-12-29")) && !isDue("monthly:-8", D("2026-12-23")) && !isDue("", D("2026-12-13"))))
  t("weekOf: the Sunday on or before the date; Sunday is its own week", () => {
    eq(weekOf(D("2026-12-13")).sunday, "2026-12-13")
    eq(weekOf(D("2026-12-19")).sunday, "2026-12-13")
    eq(weekOf(D("2026-12-12")).sunday, "2026-12-06")
    eq(weekOf(D("2026-12-13")).key, "2026-w50")
  })
  t("weekOf: the week key across a year boundary", () => {
    eq(weekOf(D("2025-01-01")).key, "2024-w52") // Wed 2025-01-01 -> Sunday 2024-12-29
    eq(weekOf(D("2025-01-05")).key, "2025-w01") // the first Sunday of 2025 ends ISO week 1
    eq(weekOf(D("2026-12-31")).sunday, "2026-12-27")
    eq(weekOf(D("2026-12-31")).key, "2026-w52")
    eq(weekOf(D("2027-01-03")).key, "2026-w53") // 2026 has 53 ISO weeks
    eq(weekOf(D("2027-01-02")).sunday, "2026-12-27")
    eq(weekOf(D("2027-01-10")).key, "2027-w01")
  })

  const card = (cadence) => ({ purpose: "x", cadence })
  const packs = [
    {
      name: "sales",
      title: "Sales",
      card: card([{ id: "week", when: "weekly:sun", what: "The department's two numbers", formula: "sales.funnel.why" }, { id: "money", when: "monthly:-1", what: "Month's collected revenue", job: "sales-month" }]),
      subs: [
        { name: "leads", card: card([{ id: "lr", when: "weekly:thu", what: "Leads scored this week", formula: "sales.lead.score", job: "sales-weekly" }]) },
        { name: "chat", card: card([{ id: "cd", when: "daily", what: "Open chats answered" }, { id: "cm", when: "monthly:1", what: "Chat quality sample" }]) },
        { name: "jobs" }, // no card: skipped
        { name: "payments", card: { purpose: "no cadence" } },
      ],
    },
    { name: "tech", title: "Technology", card: card([{ id: "t", when: "weekly:mon", what: "Deploys and CI" }]), subs: [] },
    { name: "video", title: "Video" }, // no card at all
    { name: "ceo", level: "root", title: "CEO", card: card([{ id: "c", when: "weekly:sun", what: "The calls across departments" }]) },
  ]
  const team = { people: [{ login: "ibrahim", lead_of: [] }, { login: "aseel", lead_of: ["sales", "support"] }, { login: "abdout", lead_of: ["tech"] }, { login: "abobaker", lead_of: ["business"] }, { login: "moutaz", lead_of: ["business"] }] }

  t("unitsOf: packs and subs with a card; none without; a root pack is named by its pack name", () => {
    const u = unitsOf(packs)
    eq(u.map((x) => x.unit), ["sales", "leads", "chat", "tech", "ceo"])
    ok(u.find((x) => x.unit === "ceo").root && u.find((x) => x.unit === "leads").dept === "sales")
    eq(unitsOf([{ name: "x" }, { name: "y", subs: [{ name: "z" }] }, null]), [])
  })
  const wkPlan = plan(packs, team, D("2026-12-13"))
  t("plan: one weekly issue per department, a line per entry, titled with the Sunday", () => {
    const s = wkPlan.find((i) => i.dept === "sales" && i.kind === "weekly")
    eq(s.title, "Sales review, week of 2026-12-13")
    eq(s.key, "cadence-sales-2026-w50")
    eq(s.entries.map((e) => e.unit), ["sales", "leads", "chat"])
    eq(s.body.split("\n").filter((l) => l.startsWith("- [ ]")).length, 3)
    ok(s.body.includes("- [ ] **leads** — Leads scored this week (weekly:thu, formula `sales.lead.score`, job `sales-weekly`)"), s.body)
    ok(s.body.includes("- [ ] **chat** — Open chats answered (daily)"), s.body)
    ok(/^This is the weekly rhythm/.test(s.body) && s.body.includes("two numbers"), s.body)
    eq(wkPlan.filter((i) => i.dept === "sales" && i.kind === "weekly").length, 1)
  })
  t("plan: every day of the week files the same issue (a missed tick is caught up, the key keeps it once)", () => {
    for (const d of ["2026-12-13", "2026-12-15", "2026-12-19"]) eq(plan(packs, team, D(d)).find((i) => i.dept === "tech").key, "cadence-tech-2026-w50")
    eq(plan(packs, team, D("2026-12-20")).find((i) => i.dept === "tech").key, "cadence-tech-2026-w51")
  })
  t("plan: monthly entries file from the earliest due day of the department", () => {
    // sales has monthly:1 (chat) and monthly:-1 (sales): the earliest is day 1, so every day of the month files it
    const m = plan(packs, team, D("2026-12-13")).find((i) => i.dept === "sales" && i.kind === "monthly")
    ok(m, "a monthly issue")
    eq(m.title, "Sales month review, 2026-12")
    eq(m.key, "cadence-sales-2026-m12")
    eq(m.entries.map((e) => e.id), ["money", "cm"])
    ok(!m.body.includes("Leads scored"), "monthly lines only")
    const only = [{ name: "tech", title: "Technology", card: card([{ id: "x", when: "monthly:-1", what: "Month close" }]) }]
    eq(plan(only, team, D("2026-12-29")).length, 0) // 31-day month: due on the 30th
    eq(plan(only, team, D("2026-12-30"))[0].key, "cadence-tech-2026-m12")
    eq(plan(only, team, D("2027-02-26")).length, 0)
    eq(plan(only, team, D("2027-02-27"))[0].title, "Technology month review, 2027-02") // 28-day month
    eq(plan(only, team, D("2027-02-27")).filter((i) => i.kind === "weekly").length, 0)
  })
  t("plan: sales and support go to the private repo, everything else and the root unit to kun", () => {
    eq(wkPlan.map((i) => i.dept + ":" + i.repo + ":" + i.kind), ["sales:ops:weekly", "sales:ops:monthly", "tech:kun:weekly", "ceo:kun:weekly"])
    eq(repoOf("support"), "ops")
    eq(repoOf("marketing"), "kun")
  })
  t("plan: the root unit files under the business department with the business lead", () => {
    const c = wkPlan.find((i) => i.dept === "ceo")
    eq(c.issueDept, "business")
    eq(c.lead, "abobaker")
    eq(c.title, "CEO review, week of 2026-12-13")
    eq(c.key, "cadence-ceo-2026-w50")
  })
  t("plan: --for is the department's first lead, absent when it has none", () => {
    eq(wkPlan.find((i) => i.dept === "sales").lead, "aseel")
    eq(wkPlan.find((i) => i.dept === "tech").lead, "abdout")
    eq(plan([{ name: "rnd", title: "R&D", card: card([{ id: "r", when: "daily", what: "x" }]) }], team, D("2026-12-13"))[0].lead, null)
    ok(!ensureArgs(plan([{ name: "rnd", title: "R&D", card: card([{ id: "r", when: "daily", what: "x" }]) }], team, D("2026-12-13"))[0]).includes("--for"))
  })
  t("plan: a department with no cards files nothing; nothing at all gives an empty plan", () => {
    eq(plan([{ name: "video", title: "Video", subs: [{ name: "edit" }] }], team, D("2026-12-13")), [])
    eq(plan([], team, D("2026-12-13")), [])
  })
  t("ensureArgs: --standing is present and --rate is not; the body is read from stdin", () => {
    const a = ensureArgs(wkPlan[0])
    ok(a.includes("--standing") && !a.includes("--rate"), a.join(" "))
    eq(a.slice(0, 5), ["scripts/issues/ensure.mjs", "--repo", "ops", "--title", "Sales review, week of 2026-12-13"])
    ok(a.includes("--type") && a[a.indexOf("--type") + 1] === "ops" && a[a.indexOf("--dept") + 1] === "sales" && a[a.indexOf("--priority") + 1] === "P3" && a[a.indexOf("--for") + 1] === "aseel")
    eq(a.slice(-2), ["--body-file", "-"])
    eq(a[a.indexOf("--dept", 0) + 1], "sales")
    eq(ensureArgs(wkPlan.find((i) => i.dept === "ceo"))[ensureArgs(wkPlan.find((i) => i.dept === "ceo")).indexOf("--dept") + 1], "business")
  })
  t("flat entries for list/due keep their unit and department", () => {
    const e = flat(unitsOf(packs)).filter((x) => isDue(x.when, D("2026-12-13")))
    eq(e.map((x) => x.unit), ["sales", "chat", "ceo"])
  })

  console.log(fails.length ? `cadence: ${fails.length} failed` : "cadence: all passed")
  return fails.length === 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) main()
