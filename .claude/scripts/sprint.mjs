#!/usr/bin/env node
// sprint.mjs — the one sprint file (departments/sprint.json): read it, lint it, mirror it to GitHub, render it for the docs.
//
//   node .claude/scripts/sprint.mjs current [--date YYYY-MM-DD] [--json]
//       the company sprint whose start..end holds the date (today by default), and the next one; --json adds
//       the sub-sprints (entries with `sub: "<dept>.<sub>"`, dod, metrics, epics, stories) running that day
//   node .claude/scripts/sprint.mjs lint
//       exit 1, one line per error
//   node .claude/scripts/sprint.mjs mirror [--sprint N | --next] [--sub <dept.sub>] [--create] [--dry-run] [--json]
//       without --create: print the draft (milestones, issues to create or change). With --create: do it,
//       then write "issue" and "state" back into departments/sprint.json (the only file it edits).
//       --sub sales.outreach mirrors that sub-sprint instead: epic -> story -> task issues through
//       scripts/issues/ensure.mjs (labels sprint:<n>, auto, queue on tasks; fp=<hex12> in each kun marker)
//   node .claude/scripts/sprint.mjs render [--sprint N] [--file <path>]... [--stdout]
//       the Markdown block for the docs page; rewrites only the text between the sprint:begin / sprint:end markers
//   node .claude/scripts/sprint.mjs carry --from N --to M (--ids a,b,c | --open) [--write]
//       move unfinished tasks to a later sprint (id, issue kept; carried_from recorded); dry run without --write
//   node .claude/scripts/sprint.mjs --test
//       golden cases against a fake gh and temp files, no network
//
// Why one file: the board, the machine tasks API and the company brief all read the same sprint, and the
// GitHub issues are a mirror of it, never the other way round. An existing issue gets its title, labels and
// milestone updated; its body is never rewritten (people and long mode write steps there).
// A client is named by CRM id only. Public issues pass lib/public-guard.mjs; a private task goes to the
// private repo (engine.json -> dispatch.private_repo) and skips the guard. Node built-ins only.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { spawnSync } from "node:child_process"
import { refusePublic, CRM_ID } from "./lib/public-guard.mjs"
import { bodyFp, fpOf } from "./lib/fingerprint.mjs"
import { buildBody, titleFor, loadCatalog, resolveToolkit, parseToolkit, KINDS, URL_KINDS } from "../../scripts/issues/body.mjs"

const SELF = fileURLToPath(import.meta.url)
const ROOT = path.resolve(path.dirname(SELF), "../..")
const ORG = "databayt"
const REPO_RE = /^[a-z0-9][a-z0-9-]*$/
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/
const PRIORITIES = ["P0", "P1", "P2", "P3"]
const BEGIN = "{/* sprint:begin */}"
const END = "{/* sprint:end */}"

// ── reading ────────────────────────────────────────────────────────────────
const readJson = (p, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"))
  } catch {
    return d
  }
}
export const sprintFile = (root = ROOT) => path.join(root, "departments", "sprint.json")
// null when the file is missing or broken; callers fall back.
export const loadSprints = (root = ROOT) => readJson(sprintFile(root), null)
// 2-space JSON with a trailing newline, so a second run leaves no diff.
export const saveSprints = (root, doc) => fs.writeFileSync(sprintFile(root), JSON.stringify(doc, null, 2) + "\n")

const isoOk = (s) => {
  if (typeof s !== "string" || !ISO_RE.test(s)) return false
  const d = new Date(s + "T00:00:00Z")
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}
export const today = () => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, "0")
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate())
}
const sprintsOf = (doc) => (Array.isArray(doc?.sprints) ? doc.sprints : [])

// A sub-sprint (databayt/kun#376) is an entry with `sub: "<dept>.<sub>"`; it shares the company sprint's
// dates and number. Every company-level lookup below ignores it.
export const isSub = (s) => typeof s?.sub === "string" && s.sub !== ""
const companyOf = (doc) => sprintsOf(doc).filter((s) => !isSub(s))
// The sprint holding the date, start and end both inclusive. Always the company sprint.
export const currentSprint = (doc, date = today()) => companyOf(doc).find((s) => s.start <= date && date <= s.end) ?? null
// The earliest company sprint that starts after the date.
export const nextSprint = (doc, date = today()) =>
  companyOf(doc)
    .filter((s) => s.start > date)
    .sort((a, b) => (a.start < b.start ? -1 : 1))[0] ?? null
// Every sub-sprint holding the date (all of them, one per enrolled sub), optionally one sub only.
export const currentSubSprints = (doc, date = today(), sub = null) => sprintsOf(doc).filter((s) => isSub(s) && s.start <= date && date <= s.end && (!sub || s.sub === sub))
// The sub-sprint of one sub holding the date, else the earliest one that starts after it.
export const subSprintFor = (doc, sub, date = today()) =>
  currentSubSprints(doc, date, sub)[0] ??
  sprintsOf(doc)
    .filter((s) => isSub(s) && s.sub === sub && s.start > date)
    .sort((a, b) => (a.start < b.start ? -1 : 1))[0] ??
  null

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const ymd = (s) => s.split("-").map(Number)
// "8–21 November 2026", "22 November – 5 December 2026", "29 December 2026 – 11 January 2027"
export function rangeEn(start, end) {
  const [y1, m1, d1] = ymd(start)
  const [y2, m2, d2] = ymd(end)
  if (y1 === y2 && m1 === m2) return d1 + "–" + d2 + " " + MONTHS[m1 - 1] + " " + y1
  if (y1 === y2) return d1 + " " + MONTHS[m1 - 1] + " – " + d2 + " " + MONTHS[m2 - 1] + " " + y1
  return d1 + " " + MONTHS[m1 - 1] + " " + y1 + " – " + d2 + " " + MONTHS[m2 - 1] + " " + y2
}
function rangeAr(start, end) {
  const f = (s) => new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(s + "T00:00:00Z"))
  return "من " + f(start) + " إلى " + f(end)
}
// "Sprint 2, 22 November – 5 December 2026: <goal>" — the line the company brief carries.
export const goalLine = (s) => "Sprint " + s.number + ", " + rangeEn(s.start, s.end) + ": " + (s.goal?.en ?? "")

// ── the kun block ──────────────────────────────────────────────────────────
// The hidden last line of every issue body; the Machine app reads it (src/lib/machine/tasks.ts parseKunBlock).
// parentRef (<repo>#<n>) is added only for a sub-task whose parent issue already exists.
// extra: more key=value pairs for a sub-sprint task (sub, story, fp); empty values are left out.
export function kunBlock(t, parentRef = null, extra = {}) {
  const j = (a) => (Array.isArray(a) ? a.join(",") : "")
  const more = Object.entries(extra).filter(([, v]) => v).map(([k, v]) => "; " + k + "=" + v).join("")
  return "<!-- kun: task=" + t.id + "; repos=" + j(t.needs) + "; items=" + j(t.items) + "; after=" + j(t.after) + "; formula=" + (t.formula || "") + "; weight=" + t.points + "; due=" + (t.due || "") + "; crm=" + (t.crm || "") + (parentRef ? "; parent=" + parentRef : "") + more + " -->"
}
export function parseBlock(body) {
  const m = /<!--\s*kun:([\s\S]*?)-->/i.exec(body ?? "")
  if (!m) return null
  const out = {}
  for (const part of m[1].split(";")) {
    const i = part.indexOf("=")
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim()
  }
  return out
}
// A search hit counts only when its body really carries this task inside a kun block.
export const hasTaskBlock = (body, id) => parseBlock(body)?.task === id

// ── lint ───────────────────────────────────────────────────────────────────
export function makeCtx(root = ROOT) {
  const team = readJson(path.join(root, "departments", "team.json"), {})
  const priv = readJson(path.join(root, ".claude", "engine.json"), {})?.dispatch?.private_repo ?? null
  return {
    departments: Array.isArray(team.departments) ? team.departments : [],
    logins: (team.people ?? []).map((p) => p.login),
    // kun login -> GitHub login, for the issue's assignee (null = no account; the for: label carries it)
    githubOf: Object.fromEntries((team.people ?? []).filter((p) => p.github).map((p) => [p.login, p.github])),
    privateRepo: typeof priv === "string" ? priv.replace(/^[^/]*\//, "") : null,
    formulaExists: (id) => fs.existsSync(path.join(root, "departments", String(id).split(".")[0], "formulas", id + ".md")),
    // departments/*/toolkit.json by id (empty while the catalogs are missing)
    catalog: loadCatalog(root),
  }
}

// A task is "rich" when it carries the issue-standard fields (outcome + acceptance); its body and title then
// come from scripts/issues/body.mjs. Any other task keeps the old one-sentence body.
export const isRich = (t) => typeof t?.outcome === "string" && t.outcome.trim() !== "" && Array.isArray(t.acceptance) && t.acceptance.length > 0
const TOOLKIT_MAX = 7
// toolkit entries: a catalog id, or one inline "x.<slug>" object {kind, title, why, url?}
function lintToolkit(t, ctx, tt, e) {
  if (t.toolkit == null) return
  if (!Array.isArray(t.toolkit)) return e(tt + ": toolkit must be an array")
  if (t.toolkit.length > TOOLKIT_MAX) e(tt + ": toolkit has " + t.toolkit.length + " items, at most " + TOOLKIT_MAX)
  const seen = new Set()
  for (const x of t.toolkit) {
    let item = null
    if (typeof x === "string") {
      if (seen.has(x)) e(tt + ": toolkit repeats " + x)
      seen.add(x)
      if (ctx.catalog && !ctx.catalog.has(x)) e(tt + ": toolkit id " + x + " is not in any departments/*/toolkit.json")
      item = ctx.catalog?.get(x) ?? null
    } else if (x && typeof x === "object") {
      item = x
      if (typeof x.id !== "string" || !/^x\.[a-z0-9][a-z0-9-]*$/.test(x.id)) e(tt + ": an inline toolkit item needs an id of the form x.<slug>")
      if (!KINDS.includes(x.kind)) e(tt + ": toolkit item " + x.id + " needs a kind (" + KINDS.join("|") + ")")
      if (typeof x.title !== "string" || !x.title.trim()) e(tt + ": toolkit item " + x.id + " needs a title")
      if (typeof x.why !== "string" || !x.why.trim()) e(tt + ": toolkit item " + x.id + " needs a why")
      if (URL_KINDS.includes(x.kind) && !/^https:\/\/\S+$/.test(x.url ?? "")) e(tt + ": toolkit item " + x.id + " (" + x.kind + ") needs an https url")
      if (x.url != null && !/^https:\/\/\S+$/.test(x.url)) e(tt + ": toolkit item " + x.id + " url must be https")
    } else e(tt + ": a toolkit entry must be a catalog id or an inline object")
    if (item?.kind === "formula" && !(typeof item.formula === "string" && ctx.formulaExists(item.formula))) e(tt + ": toolkit formula " + item.formula + " has no file under departments/<dept>/formulas")
  }
}
function lintRich(t, tt, e) {
  if (t.outcome == null && t.acceptance == null && t.why == null && t.scope == null && t.evidence == null) return
  if (typeof t.outcome !== "string" || !t.outcome.trim()) e(tt + ": outcome must be a non-empty string")
  if (!Array.isArray(t.acceptance) || t.acceptance.length < 2 || t.acceptance.length > 5 || !t.acceptance.every((a) => typeof a === "string" && a.trim())) e(tt + ": acceptance must be 2 to 5 non-empty strings")
  for (const k of ["why", "scope", "evidence", "check"]) if (t[k] != null && typeof t[k] !== "string") e(tt + ": " + k + " must be a string")
  if (t.line != null && typeof t.line !== "string") e(tt + ": line must be a string")
}

export function lintSprints(doc, ctx) {
  const errs = []
  const e = (m) => errs.push(m)
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.sprints)) return ["sprint.json: expected an object with a sprints array"]
  const numbers = new Set()
  const subKeys = new Set()
  const taskIds = new Set()
  for (const s of doc.sprints) {
    const at = "sprint " + s?.number + (isSub(s) ? " " + s.sub : "")
    if (!Number.isInteger(s?.number) || s.number < 1) {
      e("sprint: number must be a positive integer")
      continue
    }
    if (isSub(s)) {
      const key = s.number + "|" + s.sub
      if (subKeys.has(key)) e(at + ": duplicate sub-sprint")
      subKeys.add(key)
      lintSubLevels(s, ctx, at, e)
    } else {
      if (s.sub != null) e(at + ": sub must be a non-empty string or absent")
      if (numbers.has(s.number)) e(at + ": duplicate sprint number")
      numbers.add(s.number)
    }
    if (typeof s.title !== "string" || !s.title) e(at + ": title must be a non-empty string")
    if (!isoOk(s.start)) e(at + ": start must be an ISO date")
    if (!isoOk(s.end)) e(at + ": end must be an ISO date")
    if (isoOk(s.start) && isoOk(s.end) && s.start > s.end) e(at + ": start is after end")
    if (!s.goal || typeof s.goal.en !== "string" || typeof s.goal.ar !== "string") e(at + ": goal needs en and ar strings")
    if (!Array.isArray(s.goals) || !Array.isArray(s.tasks)) {
      e(at + ": goals and tasks must be arrays")
      continue
    }
    const goalIds = new Set()
    for (const g of s.goals) {
      if (!g?.id || typeof g.en !== "string" || typeof g.ar !== "string") e(at + ": a goal needs id, en and ar")
      else if (goalIds.has(g.id)) e(at + ": duplicate goal id " + g.id)
      goalIds.add(g?.id)
    }
    for (const t of s.tasks) {
      const id = t?.id
      const tt = at + " task " + id
      if (typeof id !== "string" || !id) {
        e(at + ": a task has no id")
        continue
      }
      if (taskIds.has(id)) e(tt + ": duplicate task id")
      taskIds.add(id)
      if (!ctx.departments.includes(t.dept)) e(tt + ": dept " + t.dept + " is not in departments/team.json")
      if (typeof t.repo !== "string" || !REPO_RE.test(t.repo)) e(tt + ": repo must match " + REPO_RE)
      if (!Array.isArray(t.needs) || !t.needs.every((n) => typeof n === "string" && REPO_RE.test(n))) e(tt + ": needs must be an array of repo names")
      if (typeof t.title !== "string" || !t.title.trim()) e(tt + ": title is empty")
      if (!(typeof t.points === "number" && t.points > 0 && t.points <= 13)) e(tt + ": points must be a number above 0 and at most 13")
      if (!PRIORITIES.includes(t.priority)) e(tt + ": priority must be P0..P3")
      if (t.due != null && !(isoOk(t.due) && t.due >= s.start && t.due <= s.end)) e(tt + ": due must be null or an ISO date inside the sprint")
      if (t.goal != null && !goalIds.has(t.goal)) e(tt + ": goal " + t.goal + " is not one of the sprint's goals")
      if (t.formula != null && !(typeof t.formula === "string" && ctx.formulaExists(t.formula))) e(tt + ": formula " + t.formula + " has no file under departments/<dept>/formulas")
      if (t.crm != null && !(typeof t.crm === "string" && CRM_ID.test(t.crm))) e(tt + ": crm must be null or twenty:<type>:<uuid>")
      if (t.owner != null && !ctx.logins.includes(t.owner)) e(tt + ": owner " + t.owner + " is not a login in departments/team.json")
      for (const k of ["items", "after"]) if (!Array.isArray(t[k])) e(tt + ": " + k + " must be an array")
      if (typeof t.private !== "boolean") e(tt + ": private must be true or false")
      if (t.issue != null && !/^[a-z0-9][a-z0-9-]*#\d+$/.test(t.issue)) e(tt + ": issue must be null or <repo>#<n>")
      if (t.dod != null && !(Array.isArray(t.dod) && t.dod.every((d) => typeof d === "string" && d.trim()))) e(tt + ": dod must be an array of non-empty strings")
      if (t.story != null) {
        if (!isSub(s)) e(tt + ": story is only for a sub-sprint's tasks")
        else if (!(s.stories ?? []).some((x) => x?.id === t.story)) e(tt + ": story " + t.story + " is not one of the sub-sprint's stories")
      }
      lintRich(t, tt, e)
      lintToolkit(t, ctx, tt, e)
      if (t.state != null && t.state !== "open" && t.state !== "closed") e(tt + ": state must be null, open or closed")
      if (t.carried_from != null && !(Number.isInteger(t.carried_from) && t.carried_from < s.number)) e(tt + ": carried_from must be an earlier sprint number")
      if (ctx.privateRepo) {
        if (t.private === true && t.repo !== ctx.privateRepo) e(tt + ": a private task's repo must be " + ctx.privateRepo)
        if (t.private === false && t.repo === ctx.privateRepo) e(tt + ": a public task cannot live in the private repo " + ctx.privateRepo)
      }
      if (t.private !== true && typeof t.title === "string") {
        const why = refusePublic({ title: t.title, body: "" })
        if (why) e(tt + ": title is not public-safe: " + why)
      }
    }
    // parent: the id of another task in the same sprint and repo; one level only (a parent has no parent)
    const byId = new Map(s.tasks.filter((t) => t?.id).map((t) => [t.id, t]))
    const home = (t) => (t.private && ctx.privateRepo ? ctx.privateRepo : t.repo)
    for (const t of s.tasks) {
      if (t?.parent == null) continue
      const tt = at + " task " + t.id
      const p = byId.get(t.parent)
      if (typeof t.parent !== "string" || !p) e(tt + ": parent " + t.parent + " is not a task in this sprint")
      else if (p === t) e(tt + ": a task cannot be its own parent")
      else if (p.parent != null) e(tt + ": parent " + p.id + " has a parent itself (one level only)")
      else if (home(p) !== home(t)) e(tt + ": parent " + p.id + " lives in " + home(p) + ", not " + home(t))
    }
  }
  const sorted = doc.sprints.filter((s) => !isSub(s) && isoOk(s?.start) && isoOk(s?.end)).sort((a, b) => (a.start < b.start ? -1 : 1))
  for (let i = 1; i < sorted.length; i++) if (sorted[i].start <= sorted[i - 1].end) errs.push("sprints " + sorted[i - 1].number + " and " + sorted[i].number + " overlap")
  // one sub never has two sub-sprints at once; different subs share dates freely
  const bySub = new Map()
  for (const s of doc.sprints.filter((x) => isSub(x) && isoOk(x?.start) && isoOk(x?.end))) bySub.set(s.sub, [...(bySub.get(s.sub) ?? []), s])
  for (const [sub, list] of bySub) {
    list.sort((a, b) => (a.start < b.start ? -1 : 1))
    for (let i = 1; i < list.length; i++) if (list[i].start <= list[i - 1].end) errs.push(sub + ": sub-sprints " + list[i - 1].number + " and " + list[i].number + " overlap")
  }
  return errs
}

// The levels above a task in a sub-sprint: sub, dod, metrics, epics, stories (databayt/kun#376).
const SUB_RE = /^([a-z][a-z0-9-]*)\.([a-z][a-z0-9-]*)$/
const ID_RE = /^[a-z0-9][a-z0-9-]*$/
function lintSubLevels(s, ctx, at, e) {
  const m = SUB_RE.exec(s.sub)
  if (!m) e(at + ": sub must look like <dept>.<sub>")
  else if (!ctx.departments.includes(m[1])) e(at + ": sub " + s.sub + " names a department that is not in departments/team.json")
  const strs = (k) => {
    if (s[k] == null) return
    if (!Array.isArray(s[k]) || !s[k].every((x) => typeof x === "string" && x.trim())) e(at + ": " + k + " must be an array of non-empty strings")
  }
  strs("dod")
  strs("metrics")
  const epicIds = new Set()
  if (s.epics != null && !Array.isArray(s.epics)) e(at + ": epics must be an array")
  for (const x of Array.isArray(s.epics) ? s.epics : []) {
    if (typeof x?.id !== "string" || !ID_RE.test(x.id)) e(at + ": an epic needs an id of lowercase letters, digits and dashes")
    else if (epicIds.has(x.id)) e(at + ": duplicate epic id " + x.id)
    else epicIds.add(x.id)
    if (typeof x?.title !== "string" || !x.title.trim()) e(at + " epic " + x?.id + ": title is empty")
    if (typeof x?.goal !== "string" || !x.goal.trim()) e(at + " epic " + x?.id + ": goal is empty")
    if (x?.issue != null && !/^[a-z0-9][a-z0-9-]*#\d+$/.test(x.issue)) e(at + " epic " + x.id + ": issue must be null or <repo>#<n>")
  }
  const storyIds = new Set()
  if (s.stories != null && !Array.isArray(s.stories)) e(at + ": stories must be an array")
  for (const x of Array.isArray(s.stories) ? s.stories : []) {
    const sid = at + " story " + x?.id
    if (typeof x?.id !== "string" || !ID_RE.test(x.id)) e(at + ": a story needs an id of lowercase letters, digits and dashes")
    else if (storyIds.has(x.id)) e(sid + ": duplicate story id")
    else storyIds.add(x.id)
    if (!epicIds.has(x?.epic)) e(sid + ": epic " + x?.epic + " is not one of the sub-sprint's epics")
    if (typeof x?.title !== "string" || !x.title.trim()) e(sid + ": title is empty")
    if (x?.dod != null && !(Array.isArray(x.dod) && x.dod.every((d) => typeof d === "string" && d.trim()))) e(sid + ": dod must be an array of non-empty strings")
    if (x?.issue != null && !/^[a-z0-9][a-z0-9-]*#\d+$/.test(x.issue)) e(sid + ": issue must be null or <repo>#<n>")
  }
  if (m) for (const t of s.tasks ?? []) if (t?.dept && t.dept !== m[1]) e(at + " task " + t.id + ": dept " + t.dept + " is not the sub-sprint's department " + m[1])
}

// ── mirror ─────────────────────────────────────────────────────────────────
// The one-sentence body every task had before the issue standard. Byte for byte; `restyle` compares live bodies to it.
export const legacyBodyFor = (t, s, parentRef = null) => {
  const sentence = /[.!?]$/.test(t.title.trim()) ? t.title.trim() : t.title.trim() + "."
  const g = t.goal ? (s.goals ?? []).find((x) => x.id === t.goal) : null
  return sentence + "\n\nSprint " + s.number + " · " + t.dept + (g ? " · " + g.en : "") + "\n\n" + kunBlock(t, parentRef)
}
export const bodyFor = (t, s, parentRef = null, catalog = undefined) => {
  if (!isRich(t)) return legacyBodyFor(t, s, parentRef)
  const g = t.goal ? (s.goals ?? []).find((x) => x.id === t.goal) : null
  const cat = catalog ?? (catalogCache ??= loadCatalog(ROOT))
  return buildBody({ dept: t.dept, sprint: s, goal: g?.en ?? "", outcome: t.outcome, why: t.why, scope: t.scope, acceptance: t.acceptance, evidence: t.evidence, toolkit: resolveToolkit(t.toolkit, cat).items, kunBlockLine: kunBlock(t, parentRef) })
}
let catalogCache = null
// A rich task's issue title starts with its department ("Sales: ..."); any other keeps its title as written.
export const issueTitle = (t) => (isRich(t) ? titleFor(t.dept, t.title) : t.title)
export const labelsFor = (t) => ["dept:" + t.dept, ...(t.sub ? ["sub:" + t.sub] : []), t.priority, "rate:" + t.points, ...(t.owner ? ["for:" + t.owner] : [])]
const ownedLabel = (l) => /^(dept:|rate:|for:)/.test(l) || PRIORITIES.includes(l)

// The one door to GitHub. Tests replace it with an in-memory fake.
const LABEL_COLORS = [[/^dept:/, "1d76db"], [/^rate:/, "fbca04"], [/^for:/, "0e8a16"], [/^P[0-3]$/, "d93f0b"]]
export function makeGh() {
  const labelsHave = new Map() // repo -> the label names it already has
  const run = (args, input) => {
    const r = spawnSync("gh", args, { input, encoding: "utf8", timeout: 60000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
    if (r.error || r.status !== 0) throw new Error("gh " + args.slice(0, 3).join(" ") + ": " + String(r.stderr || r.error?.message || "failed").trim().split("\n")[0])
    return r.stdout
  }
  const norm = (i) => ({ number: i.number, title: i.title, body: i.body ?? "", state: String(i.state).toLowerCase() === "closed" ? "closed" : "open", labels: (i.labels ?? []).map((l) => l.name ?? l), milestone: i.milestone?.title ?? null })
  const fields = "number,title,body,state,labels,milestone"
  return {
    milestones: (repo) => JSON.parse(run(["api", "repos/" + ORG + "/" + repo + "/milestones?state=all&per_page=100"]) || "[]"),
    createMilestone: (repo, m) => JSON.parse(run(["api", "-X", "POST", "repos/" + ORG + "/" + repo + "/milestones", "-f", "title=" + m.title, "-f", "due_on=" + m.due_on, "-f", "description=" + m.description])),
    // Create a label only when the repo lacks it: --force would recolour one that people already use.
    ensureLabel: (repo, name) => {
      if (!labelsHave.has(repo)) labelsHave.set(repo, new Set(JSON.parse(run(["label", "list", "--repo", ORG + "/" + repo, "--limit", "500", "--json", "name"]) || "[]").map((l) => l.name)))
      if (labelsHave.get(repo).has(name)) return
      const color = LABEL_COLORS.find(([re]) => re.test(name))?.[1] ?? "ededed"
      run(["label", "create", name, "--repo", ORG + "/" + repo, "--color", color])
      labelsHave.get(repo).add(name)
    },
    findTask: (repo, id) => {
      const list = JSON.parse(run(["issue", "list", "--repo", ORG + "/" + repo, "--state", "all", "--search", '"task=' + id + '" in:body', "--json", fields, "--limit", "30"]) || "[]")
      const hit = list.find((i) => hasTaskBlock(i.body, id))
      return hit ? norm(hit) : null
    },
    getIssue: (repo, n) => {
      try {
        return norm(JSON.parse(run(["issue", "view", String(n), "--repo", ORG + "/" + repo, "--json", fields])))
      } catch {
        return null
      }
    },
    createIssue: (repo, i) => {
      const args = ["issue", "create", "--repo", ORG + "/" + repo, "--title", i.title, "--body", i.body, "--milestone", i.milestone]
      for (const l of i.labels) args.push("--label", l)
      for (const a of i.assignees ?? []) args.push("--assignee", a)
      const url = run(args).trim().split("\n").pop()
      const n = Number(/\/issues\/(\d+)/.exec(url)?.[1])
      if (!n) throw new Error("gh issue create: no issue number in " + url)
      return { number: n, state: "open" }
    },
    updateIssue: (repo, n, p) => {
      const args = ["issue", "edit", String(n), "--repo", ORG + "/" + repo]
      if (p.title != null) args.push("--title", p.title)
      if (p.milestone != null) args.push("--milestone", p.milestone)
      for (const l of p.addLabels ?? []) args.push("--add-label", l)
      for (const l of p.removeLabels ?? []) args.push("--remove-label", l)
      run(args)
    },
    // Rewrites a body (and optionally the title). Only `restyle` (sprint-gen.mjs) calls it, and only on a body nobody edited.
    editIssue: (repo, n, p) => {
      const args = ["issue", "edit", String(n), "--repo", ORG + "/" + repo]
      if (p.title != null) args.push("--title", p.title)
      args.push("--body-file", "-")
      run(args, p.body)
    },
    // GitHub sub-issues: the child is named by its database id, not its number
    subIssues: (repo, n) => JSON.parse(run(["api", "repos/" + ORG + "/" + repo + "/issues/" + n + "/sub_issues?per_page=100"]) || "[]").map((i) => i.number),
    addSubIssue: (repo, parent, child) => {
      const id = run(["api", "repos/" + ORG + "/" + repo + "/issues/" + child, "--jq", ".id"]).trim()
      run(["api", "-X", "POST", "repos/" + ORG + "/" + repo + "/issues/" + parent + "/sub_issues", "-F", "sub_issue_id=" + id])
    },
  }
}

// Plans (and with create:true, does) the mirror of one sprint. Returns rows, counts, errors.
// onChange(task) fires after each task's issue pointer is set, so the caller can save the file as it goes.
export function runMirror({ doc, sprint, gh, ctx, create = false, onChange = () => {} }) {
  const rows = []
  const errors = []
  const counts = { create: 0, update: 0, same: 0, refused: 0 }
  let links = 0
  const milestones = new Map() // repo -> { title, number | null, would: bool }
  const labelsDone = new Set()
  const title = "Sprint " + sprint.number
  const priv = ctx.privateRepo

  const milestoneFor = (repo) => {
    if (milestones.has(repo)) return milestones.get(repo)
    const found = gh.milestones(repo).find((m) => m.title === title)
    let m = { repo, title, number: found?.number ?? null, would: !found }
    if (!found && create) {
      const made = gh.createMilestone(repo, { title, due_on: sprint.end + "T23:59:59Z", description: sprint.goal?.en ?? "" })
      m = { repo, title, number: made?.number ?? null, would: false, created: true }
    }
    milestones.set(repo, m)
    return m
  }

  // parents first, so a child's body can name its parent's issue
  const byId = new Map(sprint.tasks.map((t) => [t.id, t]))
  const ordered = [...sprint.tasks.filter((t) => t.parent == null), ...sprint.tasks.filter((t) => t.parent != null)]
  for (const t of ordered) {
    const repo = t.private ? priv ?? t.repo : t.repo
    const body = bodyFor(t, sprint, t.parent != null ? byId.get(t.parent)?.issue ?? null : null, ctx.catalog)
    const ititle = issueTitle(t)
    if (!t.private) {
      const why = refusePublic({ title: ititle, body })
      if (why) {
        counts.refused++
        errors.push(t.id + ": " + why)
        rows.push({ id: t.id, repo, action: "refused", note: why })
        continue
      }
    }
    try {
      const ms = milestoneFor(repo)
      let issue = null
      const ptr = /^[a-z0-9-]+#(\d+)$/.exec(t.issue ?? "")
      if (ptr) issue = gh.getIssue(repo, Number(ptr[1]))
      if (!issue) issue = gh.findTask(repo, t.id)
      const want = labelsFor(t)
      if (!issue) {
        counts.create++
        rows.push({ id: t.id, repo, action: "create", title: ititle, labels: want, milestone: title })
        if (create) {
          for (const l of want) if (!labelsDone.has(repo + "|" + l)) (gh.ensureLabel(repo, l), labelsDone.add(repo + "|" + l))
          const assignees = t.owner && ctx.githubOf?.[t.owner] ? [ctx.githubOf[t.owner]] : []
          const made = gh.createIssue(repo, { title: ititle, body, labels: want, milestone: title, assignees })
          t.issue = repo + "#" + made.number
          t.state = made.state ?? "open"
          onChange(t)
        }
        continue
      }
      // an existing issue: title, labels and milestone only
      const patch = {}
      const changes = []
      if (issue.title !== ititle) (patch.title = ititle, changes.push("title"))
      const addLabels = want.filter((l) => !issue.labels.includes(l))
      const removeLabels = issue.labels.filter((l) => ownedLabel(l) && !want.includes(l))
      if (addLabels.length) (patch.addLabels = addLabels, changes.push("+" + addLabels.join(" +")))
      if (removeLabels.length) (patch.removeLabels = removeLabels, changes.push("-" + removeLabels.join(" -")))
      if (issue.milestone !== title) (patch.milestone = title, changes.push("milestone"))
      const notes = []
      const blk = parseBlock(issue.body)
      if (blk) {
        const cmp = [["weight", String(t.points)], ["due", t.due || ""], ["formula", t.formula || ""]]
        for (const [k, v] of cmp) if ((blk[k] ?? "") !== v) notes.push("body says " + k + "=" + (blk[k] ?? "") + ", file says " + v)
      }
      if (changes.length) {
        counts.update++
        rows.push({ id: t.id, repo, action: "update", changes, notes, number: issue.number })
        if (create) {
          for (const l of addLabels) if (!labelsDone.has(repo + "|" + l)) (gh.ensureLabel(repo, l), labelsDone.add(repo + "|" + l))
          gh.updateIssue(repo, issue.number, patch)
        }
      } else {
        counts.same++
        rows.push({ id: t.id, repo, action: "same", notes, number: issue.number })
      }
      if (create) {
        const ref = repo + "#" + issue.number
        if (t.issue !== ref || t.state !== issue.state) {
          t.issue = ref
          t.state = issue.state
          onChange(t)
        }
      }
    } catch (err) {
      errors.push(t.id + ": " + err.message)
      rows.push({ id: t.id, repo, action: "error", note: err.message })
    }
  }
  // link each sub-task under its parent as a GitHub sub-issue (idempotent: skips a link that exists)
  const linked = new Map() // parent ref -> child numbers already under it
  for (const t of ordered) {
    if (t.parent == null) continue
    const p = byId.get(t.parent)
    const repo = t.private ? priv ?? t.repo : t.repo
    const pn = Number(/#(\d+)$/.exec(p?.issue ?? "")?.[1])
    const cn = Number(/#(\d+)$/.exec(t.issue ?? "")?.[1])
    if (!pn || !cn) {
      rows.push({ id: t.id, repo, action: "link", note: "under " + t.parent + " once both issues exist" })
      links++
      continue
    }
    try {
      const key = repo + "#" + pn
      if (!linked.has(key)) linked.set(key, gh.subIssues(repo, pn))
      if (linked.get(key).includes(cn)) continue
      links++
      rows.push({ id: t.id, repo, action: "link", note: repo + "#" + cn + " under #" + pn })
      if (create) (gh.addSubIssue(repo, pn, cn), linked.get(key).push(cn))
    } catch (err) {
      errors.push(t.id + ": link: " + err.message)
      rows.push({ id: t.id, repo, action: "error", note: "link: " + err.message })
    }
  }
  return { rows, counts, links, errors, milestones: [...milestones.values()] }
}

function printDraft(sprint, res, create) {
  const lines = ["Sprint " + sprint.number + " (" + sprint.start + " .. " + sprint.end + ") " + (create ? "mirror" : "draft, nothing written")]
  for (const m of res.milestones) lines.push("milestone " + m.repo + ': "' + m.title + '" ' + (m.created ? "created" : m.would ? "would be created (due " + sprint.end + ")" : "exists"))
  for (const r of res.rows) {
    if (r.action === "create") lines.push("  create  " + r.repo + "  " + r.id + "  " + r.title + "  [" + r.labels.join(", ") + "]")
    else if (r.action === "update") lines.push("  update  " + r.repo + "#" + r.number + "  " + r.id + "  " + r.changes.join(", "))
    else if (r.action === "same") lines.push("  same    " + r.repo + "#" + r.number + "  " + r.id)
    else lines.push("  " + r.action.padEnd(7) + " " + r.repo + "  " + r.id + "  " + r.note)
    for (const n of r.notes ?? []) lines.push("          note: " + n)
  }
  lines.push(res.counts.create + " to create, " + res.counts.update + " to update, " + res.counts.same + " unchanged" + (res.counts.refused ? ", " + res.counts.refused + " refused" : "") + (res.links ? ", " + res.links + " sub-issue links" : ""))
  return lines.join("\n")
}

// ── sub-sprint mirror ──────────────────────────────────────────────────────
// A sub-sprint (databayt/kun#376) files three levels of issue through scripts/issues/ensure.mjs: one epic
// issue per epic, a story issue per story (parent = its epic), a task issue per task (parent = its story, or
// the epic when the task has no story). Every issue carries `sprint:<number>` and `auto`; a task also `queue`.
// Epics and stories are `--standing` containers: they never score, only their tasks do. ensure.mjs is
// idempotent by --key, so a second run finds the same issues. Each issue's kun marker carries
// `fp=<hex12>` = sha256(title + body without the marker): gabriel.mjs runs the task unattended only while
// the live issue still matches it. The `issue` pointers are written back like the flat mirror does.
export const slugKey = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "task"
const subPrefix = (sp) => slugKey(sp.sub.replace(".", "-") + "-s" + sp.number)
export const epicKey = (sp, e) => slugKey(subPrefix(sp) + "-" + e.id)
export const storyKey = (sp, st) => slugKey(subPrefix(sp) + "-" + st.id)
const list = (a) => (Array.isArray(a) && a.length ? a : [])
// The standard body of every sub-sprint issue, marker not included: Goal, Definition of done, Metric, Formula, Parent.
// A task also carries its Scope, Evidence and Check when it has them: without the scope, "read 7 issues" never says which 7.
export function subIssueText({ goal, dod = [], metrics = [], formula = null, parent = null, title = "", scope = "", evidence = "", check = "" }) {
  const checks = list(dod).length ? dod : [title || "Done"]
  return [
    "## Goal",
    String(goal || title || "").trim(),
    "",
    ...(scope ? ["## Scope", String(scope).trim(), ""] : []),
    "## Definition of done",
    ...checks.map((d) => "- [ ] " + d),
    "",
    ...(evidence ? ["## Evidence", String(evidence).trim(), ""] : []),
    ...(check ? ["## Check", "`" + String(check).trim() + "`", ""] : []),
    "## Metric",
    list(metrics).length ? list(metrics).map((m) => "- " + m).join("\n") : "—",
    "",
    "## Formula",
    formula ? "`" + formula + "`" : "—",
    "",
    "## Parent",
    parent || "—",
  ].join("\n")
}
const subMarker = (head, fp) => "<!-- kun: " + head + "; fp=" + fp + " -->"
// The one command that proves a task: its own `check`, else an acceptance line that is only "<command> passes".
export function checkOfTask(t) {
  if (typeof t.check === "string" && t.check.trim()) return t.check.trim()
  for (const a of t.acceptance ?? []) {
    const m = /^`?((?:node|npx|pnpm|cargo) [^`<>;|]+?)`?\s+(?:passes|pass|exits 0|is green)\.?$/i.exec(String(a).trim())
    if (m) return m[1]
  }
  return null
}
// Epic, story or task -> { title, body, key, kind } for the sprint. parent is "<repo>#<n>" or null.
export function subIssue(sp, kind, item, parent = null) {
  const sub = sp.sub
  if (kind === "epic") {
    const title = item.title
    const text = subIssueText({ goal: item.goal, dod: item.dod ?? sp.dod, metrics: sp.metrics, parent, title })
    const fp = bodyFp(title, text)
    return { kind, key: epicKey(sp, item), title, body: text + "\n\n" + subMarker("task=" + epicKey(sp, item) + "; sub=" + sub + "; kind=epic" + (parent ? "; parent=" + parent : ""), fp) }
  }
  if (kind === "story") {
    const epic = (sp.epics ?? []).find((x) => x.id === item.epic)
    const title = item.title
    const text = subIssueText({ goal: epic?.goal ? item.title + " — " + epic.goal : item.title, dod: item.dod, metrics: sp.metrics, parent, title })
    const fp = bodyFp(title, text)
    return { kind, key: storyKey(sp, item), title, body: text + "\n\n" + subMarker("task=" + storyKey(sp, item) + "; sub=" + sub + "; kind=story; epic=" + item.epic + (parent ? "; parent=" + parent : ""), fp) }
  }
  const story = (sp.stories ?? []).find((x) => x.id === item.story)
  const title = isRich(item) ? issueTitle(item) : item.title
  const text = subIssueText({ goal: item.outcome || item.title, dod: item.dod?.length ? item.dod : isRich(item) ? item.acceptance : story?.dod?.length ? story.dod : [item.title], metrics: sp.metrics, formula: item.formula, parent, title, scope: item.scope, evidence: item.evidence, check: checkOfTask(item) })
  const fp = bodyFp(title, text)
  return { kind: "task", key: item.id, title, body: text + "\n\n" + kunBlock(item, parent, { sub, story: item.story, fp }) }
}
const rankP = (p) => PRIORITIES.indexOf(p)
// The args scripts/issues/ensure.mjs takes for one sub-sprint issue.
export function ensureArgs(sp, it, { repo, parent = null, who, priority = "P2", type = "feature", rate = null, human = false, dryRun = false }) {
  const [, sub] = /^[^.]+\.(.+)$/.exec(sp.sub) ?? []
  const a = ["--repo", repo, "--title", it.title, "--type", type, "--dept", sub, "--priority", priority, "--for", who, "--key", it.key, "--body-file", "-", "--label", "sprint:" + sp.number]
  // a task with gate "human" is a person's step: needs:human, and never queue or auto, so no door can run it
  if (it.kind === "task") a.push("--rate", String(rate ?? 1), ...(human ? ["--label", "needs:human"] : ["--label", "auto", "--label", "queue"]))
  else a.push("--label", "auto", "--standing")
  if (parent) a.push("--parent", "databayt/" + parent)
  a.push("--json")
  if (dryRun) a.push("--dry-run")
  return a
}
// The one door to ensure.mjs. Tests replace it. (args, body) -> { repo, number, created } or, on --dry-run, its plan.
export function makeEnsure() {
  return (args, body) => {
    const r = spawnSync("node", [path.join(ROOT, "scripts", "issues", "ensure.mjs"), ...args], { input: body, encoding: "utf8", timeout: 90000, maxBuffer: 16 * 1024 * 1024 })
    if (r.error || r.status !== 0) throw new Error("ensure: " + String(r.stderr || r.error?.message || "failed").trim().split("\n").filter(Boolean).slice(-1)[0])
    return JSON.parse(r.stdout)
  }
}
// Plans (create:false) or does (create:true) the mirror of one sub-sprint.
export function runSubMirror({ doc, sprint, ensure, ctx, create = false, onChange = () => {} }) {
  const rows = []
  const errors = []
  const counts = { create: 0, existing: 0, refused: 0 }
  const priv = ctx.privateRepo
  const who = sprint.owner && ctx.logins.includes(sprint.owner) ? sprint.owner : ctx.logins[0]
  const tasksOf = (pred) => sprint.tasks.filter(pred)
  const homeOf = (t) => (t.private ? priv ?? t.repo : t.repo)
  const modal = (arr, d) => {
    const n = {}
    for (const x of arr) n[x] = (n[x] ?? 0) + 1
    return Object.entries(n).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? d
  }
  const bestPriority = (ts) => ts.map((t) => t.priority).filter((p) => rankP(p) >= 0).sort((a, b) => rankP(a) - rankP(b))[0] ?? "P2"
  const ownerOf = (ts) => modal(ts.map((t) => t.owner).filter((o) => o && ctx.logins.includes(o)), who)
  const file = (kind, item, repo, parent, extra) => {
    const par = kind === "epic" ? null : parent ?? (create ? null : repo + "#1") // a dry run has no parent issue yet
    const it = subIssue(sprint, kind, item, par)
    const label = kind + " " + (item.id ?? "")
    if (kind !== "task" || !item.private) {
      const why = refusePublic({ title: it.title, body: it.body })
      if (why) {
        counts.refused++
        errors.push(label + ": " + why)
        rows.push({ id: item.id, kind, repo, action: "refused", note: why })
        return null
      }
    }
    const args = ensureArgs(sprint, it, { repo, parent: par, who: extra.who, priority: extra.priority, type: extra.type, rate: extra.rate, human: kind === "task" && item.gate === "human", dryRun: !create })
    try {
      const out = ensure(args, it.body)
      const ref = create ? out.repo + "#" + out.number : null
      if (out.created === false) counts.existing++
      else counts.create++
      rows.push({ id: item.id, kind, repo, action: create ? (out.created === false ? "existing" : "create") : "plan", title: it.title, labels: create ? null : out.labels, ref, fp: fpOf(it.body) })
      if (create) {
        item.issue = ref
        if (kind === "task") item.state = out.state ?? "open"
        onChange(item)
      }
      return create ? ref : repo + "#1"
    } catch (err) {
      errors.push(label + ": " + err.message)
      rows.push({ id: item.id, kind, repo, action: "error", note: err.message })
      return null
    }
  }
  // epics first, then their stories, then the tasks, each under its parent
  for (const e of sprint.epics ?? []) {
    const ts = tasksOf((t) => (sprint.stories ?? []).some((s) => s.id === t.story && s.epic === e.id))
    const repo = e.repo ?? modal(ts.filter((t) => !t.private).map((t) => t.repo), modal(tasksOf((t) => !t.private).map((t) => t.repo), "kun"))
    const eref = file("epic", e, repo, null, { who: ownerOf(ts), priority: bestPriority(ts) })
    for (const s of (sprint.stories ?? []).filter((x) => x.epic === e.id)) {
      const sts = tasksOf((t) => t.story === s.id)
      const srepo = s.repo ?? modal(sts.filter((t) => !t.private).map((t) => t.repo), repo)
      const sref = eref ? file("story", s, srepo, eref, { who: ownerOf(sts), priority: bestPriority(sts) }) : null
      for (const t of sts) if (sref || !create) file("task", t, homeOf(t), sref, { who: t.owner && ctx.logins.includes(t.owner) ? t.owner : ownerOf(sts), priority: t.priority, type: t.type ?? "chore", rate: t.points })
    }
  }
  for (const t of tasksOf((x) => !x.story || !(sprint.stories ?? []).some((s) => s.id === x.story))) file("task", t, homeOf(t), null, { who: t.owner && ctx.logins.includes(t.owner) ? t.owner : who, priority: t.priority, type: t.type ?? "chore", rate: t.points })
  return { rows, counts, errors }
}
function printSubDraft(sp, res, create) {
  const L = ["Sub-sprint " + sp.sub + " · Sprint " + sp.number + " (" + sp.start + " .. " + sp.end + ") " + (create ? "mirror" : "draft, nothing written")]
  for (const r of res.rows) L.push("  " + String(r.action).padEnd(8) + r.kind.padEnd(6) + (r.repo ?? "").padEnd(10) + String(r.id ?? "").padEnd(34) + (r.ref ?? r.title ?? r.note ?? "") + (r.fp ? "  fp=" + r.fp : ""))
  L.push(res.counts.create + " to create, " + res.counts.existing + " already filed" + (res.counts.refused ? ", " + res.counts.refused + " refused" : ""))
  return L.join("\n")
}

// ── carry ──────────────────────────────────────────────────────────────────
// Unfinished work moves to the next sprint instead of being re-planned: the task keeps its id and issue, and
// records carried_from. A due date outside the new sprint and a goal the new sprint lacks are cleared.
// A parent takes its children along; a child that moves alone loses its parent. Closed tasks never move.
// mirror then moves each issue to the new milestone (title, labels, milestone only; the body stays).
export function carryTasks(doc, from, to, pick) {
  const src = sprintsOf(doc).find((s) => s.number === Number(from))
  const dst = sprintsOf(doc).find((s) => s.number === Number(to))
  if (!src) return { error: "no sprint " + from }
  if (!dst) return { error: "no sprint " + to + " (add its header first)" }
  if (!(dst.number > src.number)) return { error: "carry goes forward only (" + from + " -> " + to + ")" }
  const byId = new Map(src.tasks.map((t) => [t.id, t]))
  const want = new Set()
  if (pick === "open") {
    for (const t of src.tasks) if (t.state !== "closed") want.add(t.id)
  } else for (const id of pick) {
    const t = byId.get(id)
    if (!t) return { error: "task " + id + " is not in sprint " + from }
    if (t.state === "closed") return { error: "task " + id + " is closed; closed work stays where it was done" }
    want.add(id)
  }
  for (const t of src.tasks) if (t.parent && want.has(t.parent) && t.state !== "closed") want.add(t.id)
  const goalIds = new Set((dst.goals ?? []).map((g) => g.id))
  const moved = []
  const notes = []
  for (const t of src.tasks.filter((x) => want.has(x.id))) {
    const c = { ...t, carried_from: t.carried_from ?? src.number }
    if (c.due != null && !(c.due >= dst.start && c.due <= dst.end)) (notes.push(t.id + ": due " + c.due + " cleared"), (c.due = null))
    if (c.goal != null && !goalIds.has(c.goal)) (notes.push(t.id + ": goal " + c.goal + " cleared"), (c.goal = null))
    if (c.parent != null && !want.has(c.parent)) (notes.push(t.id + ": parent " + c.parent + " stays behind, link cleared"), (c.parent = null))
    moved.push(c)
  }
  // a closed child whose parent moved keeps a dangling parent: drop the link in the old sprint
  for (const t of src.tasks) if (!want.has(t.id) && t.parent && want.has(t.parent)) (notes.push(t.id + ": closed, parent " + t.parent + " moved, link cleared"), (t.parent = null))
  src.tasks = src.tasks.filter((t) => !want.has(t.id))
  dst.tasks.push(...moved)
  return { moved: moved.map((t) => t.id), points: moved.reduce((n, t) => n + t.points, 0), notes }
}

// ── render ─────────────────────────────────────────────────────────────────
const esc = (s) => String(s).replace(/\|/g, "\\|").replace(/\{/g, "\\{").replace(/</g, "&lt;")
export function renderBlock(sprint, lang = "en", ctx = { privateRepo: null }) {
  const ar = lang === "ar"
  const nf = new Intl.NumberFormat(ar ? "ar-EG" : "en", { useGrouping: false })
  const goal = (ar ? sprint.goal?.ar : sprint.goal?.en) || sprint.goal?.en || ""
  const dates = ar ? rangeAr(sprint.start, sprint.end) : rangeEn(sprint.start, sprint.end)
  const L = []
  L.push("**" + (ar ? "السبرنت " + nf.format(sprint.number) : "Sprint " + sprint.number) + " · " + dates + ": " + goal + "**")
  if (sprint.goals?.length) {
    L.push("", "### " + (ar ? "الأهداف" : "Goals"), "")
    for (const g of sprint.goals) L.push("- " + esc((ar ? g.ar : g.en) || g.en) + (g.metric ? " (" + esc(g.metric) + ")" : ""))
  }
  const by = new Map()
  for (const t of sprint.tasks ?? []) by.set(t.dept, [...(by.get(t.dept) ?? []), t])
  if (by.size) {
    L.push("", "### " + (ar ? "المهام حسب القسم" : "Tasks by department"), "")
    L.push(ar ? "| القسم | المهام | النقاط |" : "| Department | Tasks | Points |", "| --- | --- | --- |")
    for (const [dept, list] of by) {
      const pub = list.filter((t) => !t.private)
      const hidden = list.length - pub.length
      const cells = pub.map((t) => {
        const m = /^([a-z0-9-]+)#(\d+)$/.exec(t.issue ?? "")
        return m ? "[" + esc(t.title) + "](https://github.com/" + ORG + "/" + m[1] + "/issues/" + m[2] + ")" : esc(t.title)
      })
      if (hidden) cells.push(ar ? "+ " + nf.format(hidden) + " خاصة" : "+ " + hidden + " private")
      L.push("| " + dept + " | " + cells.join("<br />") + " | " + list.reduce((a, t) => a + t.points, 0) + " |")
    }
  }
  return L.join("\n")
}
// Rewrites only what sits between the markers. Returns the new text, or null when a marker is missing.
export function replaceBetween(text, block) {
  const a = text.indexOf(BEGIN)
  const b = text.indexOf(END)
  if (a < 0 || b < 0 || b < a) return null
  return text.slice(0, a + BEGIN.length) + "\n\n" + block + "\n\n" + text.slice(b)
}
const defaultFiles = () => [path.join(os.homedir(), "hogwarts/content/docs-en/sprint.mdx"), path.join(os.homedir(), "hogwarts/content/docs-ar/sprint.mdx")]
const langOf = (f) => (/docs-ar|[./]ar[./]/.test(f) ? "ar" : "en")

// ── self-test ──────────────────────────────────────────────────────────────
export function fakeGh() {
  const st = { milestones: {}, issues: {}, labels: new Set(), writes: [], n: 0 }
  const list = (r) => (st.issues[r] ??= [])
  return {
    st,
    milestones: (r) => st.milestones[r] ?? [],
    createMilestone: (r, m) => {
      st.writes.push("milestone " + r)
      const x = { number: (st.milestones[r] ??= []).length + 1, ...m }
      st.milestones[r].push(x)
      return x
    },
    ensureLabel: (r, l) => void st.labels.add(r + "|" + l),
    findTask: (r, id) => list(r).find((i) => hasTaskBlock(i.body, id)) ?? null,
    getIssue: (r, n) => list(r).find((i) => i.number === n) ?? null,
    createIssue: (r, i) => {
      st.writes.push("create " + r)
      const x = { number: ++st.n, title: i.title, body: i.body, state: "open", labels: [...i.labels], milestone: i.milestone, assignees: i.assignees ?? [] }
      list(r).push(x)
      return { number: x.number, state: "open" }
    },
    updateIssue: (r, n, p) => {
      st.writes.push("update " + r + "#" + n)
      const x = list(r).find((i) => i.number === n)
      if (p.title != null) x.title = p.title
      if (p.milestone != null) x.milestone = p.milestone
      x.labels = x.labels.filter((l) => !(p.removeLabels ?? []).includes(l)).concat(p.addLabels ?? [])
    },
    editIssue: (r, n, p) => {
      st.writes.push("edit " + r + "#" + n)
      const x = list(r).find((i) => i.number === n)
      if (p.title != null) x.title = p.title
      x.body = p.body
    },
    subIssues: (r, n) => [...((st.subs ??= {})[r + "#" + n] ?? [])],
    addSubIssue: (r, p, c) => {
      st.writes.push("sub " + r + "#" + p + "<" + c)
      ;((st.subs ??= {})[r + "#" + p] ??= []).push(c)
    },
  }
}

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
  const eq = (a, b, m = "") => ok(JSON.stringify(a) === JSON.stringify(b), m + " expected " + JSON.stringify(b) + " got " + JSON.stringify(a))

  const task = (o = {}) => ({ id: "t-1", dept: "sales", repo: "hogwarts", needs: [], title: "Call the schools", owner: null, points: 2, priority: "P1", due: null, goal: null, formula: null, crm: null, items: [], after: [], private: false, issue: null, state: null, ...o })
  const mk = (tasks = []) => ({
    sprints: [
      { number: 1, title: "Sprint 1", start: "2026-11-08", end: "2026-11-21", goal: { en: "One", ar: "واحد" }, goals: [], tasks: [] },
      { number: 2, title: "Sprint 2", start: "2026-11-22", end: "2026-12-05", goal: { en: "Two", ar: "اثنان" }, goals: [], tasks: [] },
      { number: 4, title: "Sprint 4", start: "2026-12-20", end: "2026-12-31", goal: { en: "Four", ar: "أربعة" }, goals: [{ id: "g", en: "Goal G", ar: "هدف" }], tasks },
    ],
  })
  const ctx = { departments: ["sales", "tech", "ops"], logins: ["abdout"], privateRepo: "ops", formulaExists: (id) => id === "sales.followup.today" }
  const lint = (doc) => lintSprints(doc, ctx)
  const withTask = (o) => lint(mk([task(o)]))
  const has = (errs, re) => ok(errs.some((e) => re.test(e)), "no error matching " + re + " in " + JSON.stringify(errs))

  t("current: inside, first day, last day", () => {
    const d = mk()
    eq(currentSprint(d, "2026-11-30")?.number, 2)
    eq(currentSprint(d, "2026-11-22")?.number, 2)
    eq(currentSprint(d, "2026-12-05")?.number, 2)
  })
  t("current: the day before the first sprint, and a gap, is null", () => {
    const d = mk()
    eq(currentSprint(d, "2026-11-07"), null)
    eq(currentSprint(d, "2026-12-10"), null)
  })
  t("next: earliest sprint starting after the date, across a gap", () => {
    const d = mk()
    eq(nextSprint(d, "2026-11-30")?.number, 4)
    eq(nextSprint(d, "2026-12-10")?.number, 4)
    eq(nextSprint(d, "2026-11-07")?.number, 1)
    eq(nextSprint(d, "2026-12-31"), null)
  })
  t("a valid doc lints clean", () => eq(lint(mk([task({ formula: "sales.followup.today", goal: "g", owner: "abdout", due: "2026-12-25", crm: "twenty:company:3f2b8c1e-9d4a" })])), []))
  t("lint: shape", () => has(lint({}), /sprints array/))
  t("lint: duplicate sprint number", () => {
    const d = mk()
    d.sprints[1].number = 1
    has(lint(d), /duplicate sprint number/)
  })
  t("lint: start after end, bad ISO", () => {
    const d = mk()
    d.sprints[0].start = "2026-11-30"
    has(lint(d), /start is after end/)
    d.sprints[0].start = "2026-13-01"
    has(lint(d), /start must be an ISO date/)
  })
  t("lint: overlapping sprints", () => {
    const d = mk()
    d.sprints[2].start = "2026-12-05"
    has(lint(d), /overlap/)
  })
  t("lint: duplicate task id", () => has(lint(mk([task(), task()])), /duplicate task id/))
  t("lint: dept, repo, needs", () => {
    has(withTask({ dept: "nope" }), /dept nope/)
    has(withTask({ repo: "Bad Repo" }), /repo must match/)
    has(withTask({ needs: ["ok", "Bad!"] }), /needs must be/)
    has(withTask({ needs: "hogwarts" }), /needs must be/)
  })
  t("lint: points", () => {
    has(withTask({ points: 0 }), /points/)
    has(withTask({ points: 14 }), /points/)
    has(withTask({ points: "3" }), /points/)
    eq(withTask({ points: 13 }), [])
  })
  t("lint: priority", () => has(withTask({ priority: "P4" }), /priority/))
  t("lint: due must sit inside the sprint", () => {
    has(withTask({ due: "2026-11-30" }), /due must be/)
    has(withTask({ due: "soon" }), /due must be/)
  })
  t("lint: goal must be one of the sprint's goals", () => has(withTask({ goal: "zzz" }), /goal zzz/))
  t("lint: formula must exist as a file", () => has(withTask({ formula: "sales.nothing" }), /formula sales.nothing/))
  t("lint: crm must be a CRM id, never a name", () => has(withTask({ crm: "Al-Ibda School" }), /crm must be/))
  t("lint: owner must be a login", () => has(withTask({ owner: "stranger" }), /owner stranger/))
  t("lint: private task goes to the private repo, public stays out", () => {
    has(withTask({ private: true, repo: "hogwarts" }), /private task's repo must be ops/)
    has(withTask({ private: false, repo: "ops" }), /cannot live in the private repo/)
    eq(withTask({ private: true, repo: "ops", title: "Agree commission with brokers" }), [])
  })
  t("lint: a public title must pass the guard", () => has(withTask({ title: "Agree commission with brokers" }), /not public-safe/))
  t("lint: issue and state shapes", () => {
    has(withTask({ issue: "hogwarts-412" }), /issue must be/)
    has(withTask({ state: "done" }), /state must be/)
  })

  const mkdoc = () =>
    mk([
      task({ id: "a", title: "Call the schools" }),
      task({ id: "b", repo: "kun", dept: "tech", title: "Fix the board", owner: "abdout", goal: "g", points: 5 }),
      task({ id: "p", repo: "ops", dept: "ops", private: true, title: "Agree commission with brokers" }),
    ])
  const sprint4 = (d) => d.sprints[2]

  t("mirror draft: reads only, writes nothing", () => {
    const gh = fakeGh()
    const d = mkdoc()
    const r = runMirror({ doc: d, sprint: sprint4(d), gh, ctx })
    eq(r.counts, { create: 3, update: 0, same: 0, refused: 0 })
    eq(gh.st.writes, [])
    eq(sprint4(d).tasks[0].issue, null)
  })
  t("mirror: first run creates milestones, labels and issues, and writes the pointers", () => {
    const gh = fakeGh()
    const d = mkdoc()
    const r = runMirror({ doc: d, sprint: sprint4(d), gh, ctx, create: true })
    eq(r.counts, { create: 3, update: 0, same: 0, refused: 0 })
    eq(Object.keys(gh.st.milestones).sort(), ["hogwarts", "kun", "ops"])
    eq(gh.st.milestones.kun[0], { number: 1, title: "Sprint 4", due_on: "2026-12-31T23:59:59Z", description: "Four" })
    ok(gh.st.labels.has("kun|for:abdout") && gh.st.labels.has("kun|rate:5") && gh.st.labels.has("hogwarts|P1") && gh.st.labels.has("hogwarts|dept:sales"), "labels")
    eq(sprint4(d).tasks.map((x) => x.issue), ["hogwarts#1", "kun#2", "ops#3"])
    eq(sprint4(d).tasks.map((x) => x.state), ["open", "open", "open"])
    const kb = gh.st.issues.kun[0].body
    ok(kb.endsWith("<!-- kun: task=b; repos=; items=; after=; formula=; weight=5; due=; crm= -->"), kb)
    ok(/Sprint 4 · tech · Goal G/.test(kb) && kb.startsWith("Fix the board."), kb)
    eq(gh.st.issues.ops[0].title, "Agree commission with brokers")
  })
  t("mirror: a second run is a no-op", () => {
    const gh = fakeGh()
    const d = mkdoc()
    runMirror({ doc: d, sprint: sprint4(d), gh, ctx, create: true })
    const before = gh.st.writes.length
    const snap = JSON.stringify(d)
    const r = runMirror({ doc: d, sprint: sprint4(d), gh, ctx, create: true })
    eq(r.counts, { create: 0, update: 0, same: 3, refused: 0 })
    eq(gh.st.writes.length, before)
    eq(JSON.stringify(d), snap)
  })
  t("mirror: with the pointer lost, the issue is found by its kun block, not duplicated", () => {
    const gh = fakeGh()
    const d = mkdoc()
    runMirror({ doc: d, sprint: sprint4(d), gh, ctx, create: true })
    for (const x of sprint4(d).tasks) (x.issue = null, x.state = null)
    const r = runMirror({ doc: d, sprint: sprint4(d), gh, ctx, create: true })
    eq(r.counts.create, 0)
    eq(sprint4(d).tasks.map((x) => x.issue), ["hogwarts#1", "kun#2", "ops#3"])
  })
  t("mirror: an edited title, priority and an extra owner update the issue, never the body", () => {
    const gh = fakeGh()
    const d = mkdoc()
    runMirror({ doc: d, sprint: sprint4(d), gh, ctx, create: true })
    const body = gh.st.issues.hogwarts[0].body
    gh.st.issues.hogwarts[0].body = body + "\nStep 1 done by Sedon"
    sprint4(d).tasks[0].title = "Call the schools this week"
    sprint4(d).tasks[0].priority = "P0"
    sprint4(d).tasks[0].points = 3
    const r = runMirror({ doc: d, sprint: sprint4(d), gh, ctx, create: true })
    eq(r.counts, { create: 0, update: 1, same: 2, refused: 0 })
    const i = gh.st.issues.hogwarts[0]
    eq(i.title, "Call the schools this week")
    ok(i.labels.includes("P0") && !i.labels.includes("P1") && i.labels.includes("rate:3") && !i.labels.includes("rate:2"), JSON.stringify(i.labels))
    ok(i.body === body + "\nStep 1 done by Sedon", "body was rewritten")
    ok(r.rows[0].notes.some((n) => /weight/.test(n)), "no weight note: " + JSON.stringify(r.rows[0]))
  })
  t("mirror: a refused title stops that task only, and a private task skips the guard", () => {
    const gh = fakeGh()
    const d = mkdoc()
    sprint4(d).tasks[1].title = "Pay the broker a commission"
    const r = runMirror({ doc: d, sprint: sprint4(d), gh, ctx, create: true })
    eq(r.counts, { create: 2, update: 0, same: 0, refused: 1 })
    eq(r.errors.length, 1)
    ok(/commission/.test(r.errors[0]) || /id|b:/.test(r.errors[0]), r.errors[0])
    eq(sprint4(d).tasks[1].issue, null)
    eq(sprint4(d).tasks[2].issue, "ops#2")
    eq(gh.st.issues.kun ?? [], [])
  })
  t("lint: a parent must be a task in the same sprint and repo, one level deep", () => {
    has(lint(mk([task({ id: "c", parent: "nope" })])), /parent nope is not a task/)
    has(lint(mk([task({ id: "p" }), task({ id: "c", parent: "p", repo: "kun" })])), /lives in hogwarts, not kun/)
    has(lint(mk([task({ id: "a" }), task({ id: "p", parent: "a" }), task({ id: "c", parent: "p" })])), /one level only/)
    eq(lint(mk([task({ id: "p" }), task({ id: "c", parent: "p" })])), [])
  })
  t("mirror: a sub-task is created after its parent, names it, is linked once, and an owner with GitHub is assigned", () => {
    const gh = fakeGh()
    const d = mk([task({ id: "c", parent: "p", owner: "abdout" }), task({ id: "p", title: "Parent work" })])
    const sp = d.sprints[2]
    const c2 = { ...ctx, githubOf: { abdout: "abdout" } }
    const r = runMirror({ doc: d, sprint: sp, gh, ctx: c2, create: true })
    eq(sp.tasks.map((x) => x.issue), ["hogwarts#2", "hogwarts#1"])
    ok(/; parent=hogwarts#1 -->$/.test(gh.st.issues.hogwarts[1].body), gh.st.issues.hogwarts[1].body)
    eq(gh.st.issues.hogwarts[1].assignees, ["abdout"])
    eq(gh.st.issues.hogwarts[0].assignees, [])
    eq(r.links, 1)
    eq(gh.st.subs["hogwarts#1"], [2])
    const again = runMirror({ doc: d, sprint: sp, gh, ctx: c2, create: true })
    eq(again.links, 0)
    eq(gh.st.subs["hogwarts#1"], [2])
  })
  t("mirror: a gh failure on one task is reported and the rest go on", () => {
    const gh = fakeGh()
    const base = gh.createIssue
    gh.createIssue = (r, i) => {
      if (r === "kun") throw new Error("boom")
      return base(r, i)
    }
    const d = mkdoc()
    const r = runMirror({ doc: d, sprint: sprint4(d), gh, ctx, create: true })
    eq(r.errors.length, 1)
    eq(sprint4(d).tasks.map((x) => x.issue), ["hogwarts#1", null, "ops#2"])
  })
  t("kunBlock is read back by the machine's parser shape", () => {
    const b = kunBlock(task({ needs: ["hogwarts", "kun"], items: ["skill:proposal"], after: ["hogwarts#40"], formula: "sales.followup.today", due: "2026-12-25", crm: "twenty:company:3f2b8c1e-9d4a" }))
    eq(b, "<!-- kun: task=t-1; repos=hogwarts,kun; items=skill:proposal; after=hogwarts#40; formula=sales.followup.today; weight=2; due=2026-12-25; crm=twenty:company:3f2b8c1e-9d4a -->")
    ok(hasTaskBlock(b, "t-1") && !hasTaskBlock(b, "t-"), "hasTaskBlock")
    ok(!hasTaskBlock("mentions task=t-1; in prose", "t-1"), "prose is not a block")
  })

  // ── the issue standard (databayt/kun#267) ──
  const cat = new Map([
    ["sales.repo.twenty", { id: "sales.repo.twenty", kind: "repo", title: "Twenty CRM", url: "https://github.com/twentyhq/twenty", why: "The CRM we run." }],
    ["sales.formula.bad", { id: "sales.formula.bad", kind: "formula", title: "Gone", formula: "sales.nothing", why: "x" }],
  ])
  const rctx = { ...ctx, catalog: cat }
  const rich = (o = {}) => task({ outcome: "Ten schools get wave 1.", why: "Moves the paying-schools metric.", scope: "In: ten schools.", acceptance: ["Ten messages sent", "Replies logged"], evidence: "CRM activity ids.", toolkit: ["sales.repo.twenty", { id: "x.mom-test", kind: "talk", title: "The Mom Test", url: "https://example.com/talk", why: "Ask about their life, not your idea." }], ...o })
  const rlint = (o) => lintSprints(mk([rich(o)]), rctx)
  t("legacyBodyFor keeps the old one-sentence body byte for byte; a plain task is not rich", () => {
    const d = mk([task()])
    eq(isRich(d.sprints[2].tasks[0]), false)
    const want = "Call the schools.\n\nSprint 4 · sales\n\n<!-- kun: task=t-1; repos=; items=; after=; formula=; weight=2; due=; crm= -->"
    eq(legacyBodyFor(d.sprints[2].tasks[0], d.sprints[2]), want)
    eq(bodyFor(d.sprints[2].tasks[0], d.sprints[2]), want)
    eq(issueTitle(d.sprints[2].tasks[0]), "Call the schools")
  })
  t("a rich task mirrors with the standard body, a department title and its toolkit; a second run is a no-op", () => {
    const gh = fakeGh()
    const d = mk([rich({ goal: "g" })])
    const sp = d.sprints[2]
    const r = runMirror({ doc: d, sprint: sp, gh, ctx: rctx, create: true })
    eq(r.counts.create, 1)
    const i = gh.st.issues.hogwarts[0]
    eq(i.title, "Sales: Call the schools")
    ok(i.body.startsWith("**Sales · المبيعات** — Sprint 4 · Goal G\n\n## Outcome\nTen schools get wave 1.\n\n## Why now\n"), i.body)
    ok(i.body.includes("## Acceptance\n- [ ] Ten messages sent\n- [ ] Replies logged\n\n## Evidence\n") && i.body.includes("- **Twenty CRM** (repo) — https://github.com/twentyhq/twenty — The CRM we run."), i.body)
    eq(parseToolkit(i.body).map((x) => x.id), ["sales.repo.twenty", "x.mom-test"])
    ok(i.body.endsWith("<!-- kun: task=t-1; repos=; items=; after=; formula=; weight=2; due=; crm= -->"), "kun block last")
    const again = runMirror({ doc: d, sprint: sp, gh, ctx: rctx, create: true })
    eq(again.counts, { create: 0, update: 0, same: 1, refused: 0 })
  })
  t("lint: a rich task with a good toolkit is clean", () => eq(rlint({}), []))
  t("lint: toolkit ids must resolve in the catalogs, inline items need kind, title and why", () => {
    has(rlint({ toolkit: ["sales.repo.nope"] }), /toolkit id sales.repo.nope is not in any/)
    has(rlint({ toolkit: [{ id: "x.a", kind: "talk", title: "T", url: "https://e.com" }] }), /needs a why/)
    has(rlint({ toolkit: [{ id: "x.a", title: "T", why: "w" }] }), /needs a kind/)
    has(rlint({ toolkit: [{ id: "sales.a", kind: "doc", title: "T", why: "w", url: "https://e.com" }] }), /x\.<slug>/)
    has(rlint({ toolkit: [{ id: "x.a", kind: "repo", title: "T", why: "w" }] }), /needs an https url/)
    has(rlint({ toolkit: ["sales.formula.bad"] }), /toolkit formula sales.nothing/)
    has(rlint({ toolkit: "sales.repo.twenty" }), /toolkit must be an array/)
  })
  t("lint: acceptance is 2 to 5 strings and outcome is required once any rich field is set", () => {
    has(rlint({ acceptance: ["one"] }), /acceptance must be 2 to 5/)
    has(rlint({ outcome: "" }), /outcome must be/)
  })

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sprint-test-"))
  t("saveSprints keeps 2-space JSON and a trailing newline; a second save is identical", () => {
    fs.mkdirSync(path.join(tmp, "departments"), { recursive: true })
    saveSprints(tmp, mkdoc())
    const a = fs.readFileSync(sprintFile(tmp), "utf8")
    ok(a.endsWith("}\n") && a.includes('\n  "sprints": ['), "format")
    saveSprints(tmp, loadSprints(tmp))
    eq(fs.readFileSync(sprintFile(tmp), "utf8") === a, true, "second save differs")
  })
  t("render: goal line, goals, table with issue links; private titles stay out", () => {
    const d = mkdoc()
    runMirror({ doc: d, sprint: sprint4(d), gh: fakeGh(), ctx, create: true })
    const md = renderBlock(sprint4(d), "en", ctx)
    ok(md.startsWith("**Sprint 4 · 20–31 December 2026: Four**"), md.split("\n")[0])
    ok(md.includes("### Goals") && md.includes("- Goal G") && md.includes("| Department | Tasks | Points |"), md)
    ok(md.includes("[Call the schools](https://github.com/databayt/hogwarts/issues/1)"), md)
    ok(!md.includes("commission") && md.includes("+ 1 private"), md)
    const ar = renderBlock(sprint4(d), "ar", ctx)
    ok(ar.includes("الأهداف") && ar.includes("هدف"), ar)
  })
  t("render: rewrites only between the markers; refuses a file without them", () => {
    const f1 = path.join(tmp, "with.mdx")
    const f2 = path.join(tmp, "without.mdx")
    fs.writeFileSync(f1, "# Sprint\nintro\n" + BEGIN + "\nOLD\n" + END + "\noutro\n")
    fs.writeFileSync(f2, "# Sprint\nno markers\n")
    const out = replaceBetween(fs.readFileSync(f1, "utf8"), "NEW")
    ok(out.startsWith("# Sprint\nintro\n" + BEGIN) && out.includes("\nNEW\n") && out.endsWith(END + "\noutro\n") && !out.includes("OLD"), out)
    eq(replaceBetween(fs.readFileSync(f2, "utf8"), "NEW"), null)
    const r = spawnSync(process.execPath, [SELF, "render", "--sprint", "3", "--file", f2], { encoding: "utf8", windowsHide: true })
    ok(r.status === 1 && /no markers/i.test(r.stderr + r.stdout), "exit " + r.status + " " + r.stderr)
    eq(fs.readFileSync(f2, "utf8"), "# Sprint\nno markers\n")
  })
  t("render --file with markers rewrites a temp file and exits 0", () => {
    const f = path.join(tmp, "ok.mdx")
    fs.writeFileSync(f, BEGIN + "\nx\n" + END + "\n")
    const r = spawnSync(process.execPath, [SELF, "render", "--sprint", "3", "--file", f], { encoding: "utf8", windowsHide: true })
    eq(r.status, 0, r.stderr)
    ok(fs.readFileSync(f, "utf8").includes("**Sprint 3 ·"), "not rendered")
  })
  const lint2ctx = (d) => lintSprints(d, ctx)
  t("carry: open tasks move with id and issue, closed ones stay; due and goal outside the new sprint clear", () => {
    const d = mkdoc()
    const s2 = d.sprints[1]
    s2.goals = [{ id: "old", en: "Old", ar: "قديم" }]
    s2.tasks = [
      task({ id: "c1", issue: "hogwarts#9", state: "open", due: "2026-12-01", goal: "old" }),
      task({ id: "c2", state: "closed" }),
      task({ id: "c3", state: null }),
    ]
    const r = carryTasks(d, 2, 4, "open")
    eq(r.moved, ["c1", "c3"])
    eq(s2.tasks.map((x) => x.id), ["c2"])
    const c1 = sprint4(d).tasks.find((x) => x.id === "c1")
    eq([c1.issue, c1.carried_from, c1.due, c1.goal], ["hogwarts#9", 2, null, null])
    eq(lint2ctx(d), [])
  })
  t("carry: by ids; a parent takes its children; a lone child drops its parent; closed refuses", () => {
    const d = mkdoc()
    const s2 = d.sprints[1]
    s2.tasks = [task({ id: "p1" }), task({ id: "k1", parent: "p1" }), task({ id: "p2" }), task({ id: "k2", parent: "p2" }), task({ id: "x", state: "closed" })]
    eq(carryTasks(d, 2, 4, ["p1", "k2"]).moved, ["p1", "k1", "k2"])
    eq(sprint4(d).tasks.find((x) => x.id === "k2").parent, null)
    eq(sprint4(d).tasks.find((x) => x.id === "k1").parent, "p1")
    ok(/closed/.test(carryTasks(d, 2, 4, ["x"]).error), "closed must refuse")
    ok(/forward/.test(carryTasks(d, 4, 2, ["p2"]).error), "backward must refuse")
    ok(/no sprint 9/.test(carryTasks(d, 2, 9, "open").error), "missing target")
    eq(lint2ctx(d), [])
  })
  t("lint: carried_from must be an earlier sprint", () => has(withTask({ carried_from: 4 }), /carried_from/))
  fs.rmSync(tmp, { recursive: true, force: true })

  t("departments/sprint.json itself passes lint, and its format is stable", () => {
    const text = fs.readFileSync(sprintFile(), "utf8")
    const errs = lint2(loadSprints())
    eq(errs, [], "real file")
    ok(JSON.stringify(JSON.parse(text), null, 2) + "\n" === text, "file is not 2-space JSON with a trailing newline")
  })
  function lint2(doc) {
    return lintSprints(doc, makeCtx())
  }
  t("current/next/range helpers on the real file", () => {
    const d = loadSprints()
    eq(currentSprint(d, "2026-11-30")?.number, 2)
    eq(nextSprint(d, "2026-11-30")?.number, 3)
    eq(goalLine(currentSprint(d, "2026-11-30")).startsWith("Sprint 2, 22 November – 5 December 2026: "), true)
    eq(rangeEn("2026-11-08", "2026-11-21"), "8–21 November 2026")
  })
  // ── sub-sprints (databayt/kun#376) ──
  const subSprint = (o = {}) => ({
    number: 3, sub: "sales.outreach", title: "Sprint 3 · sales.outreach", start: "2026-12-06", end: "2026-12-19",
    goal: { en: "Reach schools", ar: "الوصول للمدارس" }, goals: [], dod: ["Ten schools reached"], metrics: ["replies per week"],
    epics: [{ id: "e1", title: "Warm list", goal: "A list worth calling" }],
    stories: [{ id: "st1", epic: "e1", title: "Rank the list", dod: ["Ranked by fit"] }],
    tasks: [task({ id: "o-1", title: "Rank the leads", story: "st1", formula: "sales.followup.today" }), task({ id: "o-2", title: "Call the top three", story: "st1", priority: "P0", private: false })],
    ...o,
  })
  const withSub = (sub = subSprint()) => ({ sprints: [{ number: 3, title: "Sprint 3", start: "2026-12-06", end: "2026-12-19", goal: { en: "Three", ar: "ثلاثة" }, goals: [], tasks: [] }, sub, { ...subSprint({ sub: "sales.leads", epics: [], stories: [], tasks: [] }) }] })
  t("sub-sprints: the company sprint stays the current one, subs list apart, shared dates do not overlap", () => {
    const d = withSub()
    eq(currentSprint(d, "2026-12-10")?.sub, undefined)
    eq(currentSubSprints(d, "2026-12-10").map((s) => s.sub), ["sales.outreach", "sales.leads"])
    eq(currentSubSprints(d, "2026-12-10", "sales.leads").length, 1)
    eq(currentSubSprints(d, "2026-12-25"), [])
    eq(nextSprint(d, "2026-12-01")?.sub, undefined)
    eq(lint(d), [])
  })
  t("sub-sprint lint: story.epic, task.story, sub shape, dept match", () => {
    const d = withSub()
    d.sprints[1].stories[0].epic = "nope"
    has(lint(d), /story st1: epic nope is not one of/)
    const d2 = withSub()
    d2.sprints[1].tasks[0].story = "ghost"
    has(lint(d2), /task o-1: story ghost is not one of/)
    const d3 = withSub()
    d3.sprints[1].sub = "outreach"
    has(lint(d3), /sub must look like/)
    const d4 = withSub()
    d4.sprints[1].sub = "nowhere.thing"
    has(lint(d4), /not in departments\/team.json/)
    const d5 = withSub()
    d5.sprints[1].tasks[0].dept = "tech"
    has(lint(d5), /is not the sub-sprint's department sales/)
    const d6 = withSub()
    d6.sprints[0].tasks.push(task({ id: "plain", story: "st1" }))
    has(lint(d6), /story is only for a sub-sprint/)
    const d7 = withSub()
    d7.sprints.push(subSprint({ start: "2026-12-10", end: "2026-12-20", number: 9 }))
    has(lint(d7), /sales.outreach: sub-sprints 3 and 9 overlap/)
    const d8 = withSub()
    d8.sprints.push(subSprint())
    has(lint(d8), /duplicate sub-sprint/)
    const d9 = withSub()
    d9.sprints[1].epics.push({ id: "e1", title: "x", goal: "y" })
    has(lint(d9), /duplicate epic id e1/)
  })
  const fakeEnsure = () => {
    const made = new Map()
    const calls = []
    const fn = (args, body) => {
      const get = (k) => args[args.indexOf(k) + 1]
      calls.push({ args, body })
      if (args.includes("--dry-run")) return { repo: get("--repo"), labels: ["sprint:" + args[args.indexOf("sprint:3") ?? 0], ...args.flatMap((x, i) => (args[i - 1] === "--label" ? [x] : []))] }
      const key = get("--key")
      if (made.has(key)) return { ...made.get(key), created: false }
      const n = 100 + made.size
      const out = { repo: get("--repo"), number: n, url: "u", state: "open", created: true }
      made.set(key, { repo: out.repo, number: n, url: "u", state: "open" })
      return out
    }
    fn.calls = calls
    return fn
  }
  const mctx = { ...ctx, logins: ["abdout"], catalog: undefined }
  t("sub mirror: epic -> story -> task with parents, labels, fp; second run files nothing new", () => {
    const d = withSub()
    const sp = d.sprints[1]
    const ens = fakeEnsure()
    const r1 = runSubMirror({ doc: d, sprint: sp, ensure: ens, ctx: mctx, create: true })
    eq(r1.errors, [])
    eq(r1.counts.create, 4)
    ok(/^hogwarts#\d+$/.test(sp.epics[0].issue) && /^hogwarts#\d+$/.test(sp.stories[0].issue), "pointers written back")
    const order = ens.calls.map((c) => c.args[c.args.indexOf("--key") + 1])
    eq(order, ["sales-outreach-s3-e1", "sales-outreach-s3-st1", "o-1", "o-2"])
    const [epic, story, t1] = ens.calls
    ok(epic.args.includes("--standing") && !epic.args.includes("--parent"), "epic is a standing root")
    eq(story.args[story.args.indexOf("--parent") + 1], "databayt/" + sp.epics[0].issue)
    eq(t1.args[t1.args.indexOf("--parent") + 1], "databayt/" + sp.stories[0].issue)
    ok(t1.args.includes("queue") && t1.args.includes("auto") && t1.args.includes("sprint:3"), "task labels")
    ok(!story.args.includes("queue") && story.args.includes("auto") && story.args.includes("sprint:3"), "story labels")
    ok(t1.args.includes("--dept") && t1.args[t1.args.indexOf("--dept") + 1] === "outreach", "dept is the sub name")
    for (const sec of ["## Goal", "## Definition of done", "## Metric", "## Formula", "## Parent"]) ok(t1.body.includes(sec), "body has " + sec)
    ok(t1.body.includes("- [ ] Call the schools") || t1.body.includes("- [ ] Ranked by fit"), "dod checklist")
    const fp = /fp=([0-9a-f]{12})/.exec(t1.body)?.[1]
    ok(fp, "fp in marker")
    eq(fp, bodyFp(t1.args[t1.args.indexOf("--title") + 1], t1.body), "fp matches sha256(title+body without marker)")
    ok(parseBlock(t1.body).task === "o-1" && parseBlock(t1.body).sub === "sales.outreach" && parseBlock(t1.body).story === "st1", "marker task/sub/story")
    const r2 = runSubMirror({ doc: d, sprint: sp, ensure: ens, ctx: mctx, create: true })
    eq(r2.counts.create, 0)
    eq(r2.counts.existing, 4)
  })
  t("sub issue: scope, evidence and the check reach the body; a task without them keeps the old shape", () => {
    const sp = withSub().sprints[1]
    const base = sp.tasks[0]
    const b = subIssue(sp, "task", { ...base, outcome: "7 verdicts", acceptance: ["7 of 7 have a comment", "node x.mjs --test passes"], scope: "mkan: issues #1 and #2", evidence: "The comments" }).body
    ok(b.includes("## Scope\nmkan: issues #1 and #2") && b.includes("## Evidence\nThe comments") && b.includes("## Check\n`node x.mjs --test`"), b)
    ok(!/## (Scope|Evidence|Check)/.test(subIssue(sp, "task", { ...base, scope: undefined, evidence: undefined, acceptance: undefined }).body), "old shape")
    eq(checkOfTask({ acceptance: ["node accept.mjs --issue mkan#<n> passes", "tests pass"] }), null)
    eq(checkOfTask({ check: "pnpm test", acceptance: ["node a.mjs passes"] }), "pnpm test")
  })
  t("sub mirror: a human gate is filed as needs:human, never queue or auto", () => {
    const d = withSub()
    const sp = d.sprints[1]
    sp.tasks[1].gate = "human"
    const ens = fakeEnsure()
    eq(runSubMirror({ doc: d, sprint: sp, ensure: ens, ctx: mctx, create: true }).errors, [])
    const [, , agent, person] = ens.calls.map((c) => c.args)
    ok(person.includes("needs:human") && !person.includes("queue") && !person.includes("auto"), "person: " + person.join(" "))
    ok(agent.includes("queue") && agent.includes("auto") && !agent.includes("needs:human"), "agent: " + agent.join(" "))
  })
  t("sub mirror: a dry run files nothing and writes no pointer", () => {
    const d = withSub()
    const sp = d.sprints[1]
    const ens = fakeEnsure()
    const r = runSubMirror({ doc: d, sprint: sp, ensure: ens, ctx: mctx, create: false })
    eq(r.errors, [])
    ok(ens.calls.every((c) => c.args.includes("--dry-run")), "every call is a dry run")
    eq(sp.epics[0].issue ?? null, null)
    eq(sp.tasks[0].issue, null)
  })
  t("sub mirror: a refused public title stops that issue only", () => {
    const d = withSub()
    d.sprints[1].tasks[0].title = "Mail someone@example.com about it"
    const r = runSubMirror({ doc: d, sprint: d.sprints[1], ensure: fakeEnsure(), ctx: mctx, create: true })
    eq(r.counts.refused, 1)
    eq(r.counts.create, 3)
  })
  console.log("sprint: " + pass + " passed, " + fails.length + " failed")
  return fails.length === 0
}

// ── cli ────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const a = { _: [], file: [] }
  const val = new Set(["date", "sprint", "file", "from", "to", "ids", "sub"])
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i]
    if (x.startsWith("--") && val.has(x.slice(2))) {
      const v = argv[++i]
      if (x === "--file") a.file.push(v)
      else a[x.slice(2)] = v
    } else if (x.startsWith("--")) a[x.slice(2)] = true
    else a._.push(x)
  }
  return a
}
function pickSprint(doc, a) {
  if (a.sub) {
    const date = a.date || today()
    const subs = sprintsOf(doc).filter((s) => isSub(s) && s.sub === a.sub)
    if (a.sprint) return subs.find((s) => String(s.number) === String(a.sprint)) ?? null
    if (a.next) return subs.filter((s) => s.start > date).sort((x, y) => (x.start < y.start ? -1 : 1))[0] ?? null
    return subSprintFor(doc, a.sub, date)
  }
  if (a.sprint) return sprintsOf(doc).find((s) => String(s.number) === String(a.sprint)) ?? null
  if (a.next) return nextSprint(doc, a.date || today())
  return currentSprint(doc, a.date || today())
}
function main() {
  const a = parseArgs(process.argv.slice(2))
  const cmd = a._[0]
  if (a.test) process.exit(runTests() ? 0 : 1)
  const doc = loadSprints()
  if (!doc && cmd !== "lint") {
    console.error("sprint: departments/sprint.json is missing or not valid JSON")
    process.exit(1)
  }
  if (cmd === "current") {
    const date = a.date || today()
    const cur = currentSprint(doc, date)
    const nxt = nextSprint(doc, date)
    if (a.json) return void console.log(JSON.stringify({ current: cur, next: nxt, subs: currentSubSprints(doc, date).map((s) => ({ sub: s.sub, number: s.number, tasks: s.tasks.length })) }, null, 2))
    const one = (label, s) => label + ": " + (s ? "Sprint " + s.number + " (" + s.start + " .. " + s.end + ") " + s.goal.en : "none")
    return void console.log(one("current", cur) + "\n" + one("next", nxt))
  }
  if (cmd === "lint") {
    const errs = lintSprints(doc, makeCtx())
    for (const e of errs) console.error("sprint lint: " + e)
    if (!errs.length) console.log("sprint lint: ok (" + sprintsOf(doc).length + " sprints, " + sprintsOf(doc).reduce((n, s) => n + s.tasks.length, 0) + " tasks)")
    process.exit(errs.length ? 1 : 0)
  }
  if (cmd === "mirror") {
    const sprint = pickSprint(doc, a)
    if (!sprint) {
      console.error("sprint mirror: no such sprint (use --sprint N, --next, --sub <dept.sub>, or run inside a sprint)")
      process.exit(1)
    }
    const ctx = makeCtx()
    const bad = lintSprints(doc, ctx)
    if (bad.length) {
      for (const e of bad) console.error("sprint lint: " + e)
      console.error("sprint mirror: fix the lint errors first")
      process.exit(1)
    }
    if (isSub(sprint)) {
      const create = !!a.create && !a["dry-run"]
      const res = runSubMirror({ doc, sprint, ensure: makeEnsure(), ctx, create, onChange: () => create && saveSprints(ROOT, doc) })
      if (create) saveSprints(ROOT, doc)
      if (a.json) console.log(JSON.stringify({ sprint: sprint.number, sub: sprint.sub, ...res }, null, 2))
      else console.log(printSubDraft(sprint, res, create))
      for (const e of res.errors) console.error("sprint mirror: " + e)
      process.exit(res.errors.length ? 1 : 0)
    }
    // save as we go so a crash never loses a pointer to an issue that already exists
    const res = runMirror({ doc, sprint, gh: makeGh(), ctx, create: !!a.create, onChange: () => a.create && saveSprints(ROOT, doc) })
    if (a.create) saveSprints(ROOT, doc)
    if (a.json) console.log(JSON.stringify({ sprint: sprint.number, ...res }, null, 2))
    else console.log(printDraft(sprint, res, !!a.create))
    for (const e of res.errors) console.error("sprint mirror: " + e)
    process.exit(res.errors.length ? 1 : 0)
  }
  if (cmd === "render") {
    const sprint = pickSprint(doc, a)
    if (!sprint) {
      console.error("sprint render: no such sprint")
      process.exit(1)
    }
    const ctx = makeCtx()
    if (a.stdout) return void console.log(renderBlock(sprint, "en", ctx))
    let bad = 0
    for (const f of a.file.length ? a.file : defaultFiles()) {
      const file = path.resolve(f.replace(/^~/, os.homedir()))
      let text
      try {
        text = fs.readFileSync(file, "utf8")
      } catch {
        console.error("sprint render: cannot read " + file)
        bad++
        continue
      }
      const next = replaceBetween(text, renderBlock(sprint, langOf(file), ctx))
      if (next === null) {
        console.error("sprint render: no markers " + BEGIN + " ... " + END + " in " + file + " (left untouched)")
        bad++
        continue
      }
      if (next !== text) fs.writeFileSync(file, next)
      console.log("sprint render: " + (next === text ? "unchanged " : "wrote ") + file)
    }
    process.exit(bad ? 1 : 0)
  }
  if (cmd === "carry") {
    if (!a.from || !a.to || (!a.ids && !a.open)) {
      console.error("usage: sprint.mjs carry --from N --to M (--ids a,b,c | --open) [--write]")
      process.exit(2)
    }
    const r = carryTasks(doc, a.from, a.to, a.open ? "open" : String(a.ids).split(",").map((x) => x.trim()).filter(Boolean))
    if (r.error) {
      console.error("sprint carry: " + r.error)
      process.exit(1)
    }
    const bad = lintSprints(doc, makeCtx())
    for (const e of bad) console.error("sprint lint: " + e)
    if (bad.length) process.exit(1)
    if (a.write) saveSprints(ROOT, doc)
    console.log("sprint carry: " + r.moved.length + " tasks, " + r.points + " points, " + a.from + " -> " + a.to + (a.write ? " (written; run mirror --sprint " + a.to + " --create)" : " (dry run; add --write)"))
    for (const n of r.notes) console.log("  " + n)
    return
  }
  console.error("usage: sprint.mjs current|lint|mirror|render|carry|--test  (see the header of this file)")
  process.exit(2)
}
if (process.argv[1] && path.resolve(process.argv[1]) === SELF) main()
