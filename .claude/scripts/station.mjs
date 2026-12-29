#!/usr/bin/env node
// station.mjs — the department station: a departure board, a switch and a conductor. Zero tokens.
//
//   node .claude/scripts/station.mjs board --dept video [--repo hogwarts] [--login abdout] [--health green|orange|red] [--lang ar|en] --json
//        (focus, all optional: --sub <sub-department> --block <block> --issue databayt/<repo>#N --issue-title "<text>"
//        --issue-labels "a,b": what the person picked in the app. Formulas and the pack's quickActions are scored
//        against it; a header `subs` / `blocks` list that lacks the picked value filters the formula out. No focus
//        = the board as before. Each option says kind "formula" | "quick" and, for quick, its prompt.)
//   node .claude/scripts/station.mjs fill <formula-id> --dept video [--repo r] [--login l] [--project <film id>] [--set k=v]… --json
//        (--sub --block --issue --issue-title are accepted too: slots sub, block, block.path, issue, issue.title)
//        (--project, or --set project=<id>, pins the film for every slot, ref and upload; an unknown id reports missing: ["project"])
//        (a slot left open prints `[unfilled: name]`; the answer then names it in `missing` and `unfilled` and carries
//        `refuse: true`, so a caller stops before sending. An order formula (`<dept>.order.*`) also answers `locked`: true
//        when one of its stages (stages.json: the tool's `order`, or the stage named like the order) is locked on the
//        film, else `locked: false` and a one-line `why`; the lock is the one `stage` reads, project.locks[stage])
//   node .claude/scripts/station.mjs questions <formula-id> --dept video [--repo r] [--set k=v]… [--lang en|ar] --json
//        (the slots still worth asking before Send, in the formula's `order`; --set slots are dropped; no model)
//   node .claude/scripts/station.mjs plan <formula-id> --dept sales [--repo r] [--login l] [--set k=v]… --json
//        (what the formula will do, from data only: steps (header `steps`, else the Deliverable bullets), the route,
//        stages, agents, skills, tools, keywords, workflow, items, repos; an unknown id answers {error}, exit 0)
//   node .claude/scripts/station.mjs match "<text in any language>" --dept video [--repo r] [--sub S] [--block B] --json
//   node .claude/scripts/station.mjs settings --dept video [--repo r] [--project <film>] --json
//        (the settings menu as data: tabs, groups, options, current value per choice, the sentence, and `plus`, the
//        rows of the chat box "+" menu. A department with no stages.json / ledger gets the same shape with project: null;
//        a tab with `source` is passed through as {id, label, source} for the app to fill. No settings.json = {error, plus}.)
//        A tab may carry `when: { subs?, repos?, blocks? }` (a missing list = no condition; blocks "any" = only when some
//        block is picked; a list = only for those blocks) and the file a top-level `jobs` list. Without --all the answer
//        holds only the tabs that fit the default sub (the pack sub with `"default": true`, if any), --repo and no block
//        (--sub / --block override them); `when` and `jobs` are left out, and `open` falls to the first visible tab when its
//        own is hidden. With --all every tab comes back, each with its `when` (null = always), plus `jobs`
//        [{key, label, subs, repos, confirm}] for the app to filter itself. A department with no `when` is unchanged.
//        A tab with `"opt": true` is an opt-in: it comes back only when the caller names its `source` in `--sources a,b,c`
//        (an app lists the sources it can draw). Without the flag the answer is the document as before the tab existed, and
//        `open` falls to the first shown tab when its own is hidden. Tabs without `opt` (Sales, Marketing) are unchanged.
//        The pack flag `"default": true` on one sub marks the sub the menu starts on (at most one per pack; lint).
//        An option may carry `repos: [...]` (Video's audience): it is offered, defaulted and accepted by compose and stage
//        only for those repos; the choice's `default` falls to the first option that fits when its own does not; no `repos`,
//        or no --repo, is no condition. A tab's `source` is one the app draws (Video's: ledger, network, video-queue,
//        video-tools, team-jobs; lint refuses another). An Arabic sentence that uses "، " between clauses is joined with it.
//   node .claude/scripts/station.mjs compose --dept video [--repo r] [--project <film>] [--set <choice>=<value>]… [--sub s] [--block b] --json
//        (tab picks -> formula, route, record, formula slots, one sentence, keywords, tools; --set carries CHOICE keys;
//        only choices that are given or sit on a tab that fits count; the first picked option that names a `formula` decides
//        it, a given one before a defaulted one, none = formula null)
//   node .claude/scripts/station.mjs stage <stage> --dept video --project <film> --json
//        (one stage's locked spec: current decisions, the questions worth asking, a summary, spec and file links)
//   node .claude/scripts/station.mjs lanes --dept video [--repo r] [--json]
//        (the department's lanes = departments/<dept>/types.json, in order: id, label, say, hint, formula, defaults, recipe;
//        --json gives {department, repo, lanes}; a department with no types.json has none: empty list, exit 0)
//   node .claude/scripts/station.mjs quick ledger [--dept d] [--json]
//        (every quick action of every pack, or one: id, dept, subs, repos, blocks, tags, formula, picks (pick events for the
//        id or any of its `was` ids in the station log), lastPick (ISO ts or null); one aligned line each, --json = array)
//   node .claude/scripts/station.mjs lint [--dept video]       exit 1 and list every error
//   node .claude/scripts/station.mjs --test                    golden cases, deterministic, no network
//   node .claude/scripts/station.mjs --page                    the formula matrix between markers in content/docs/station.mdx
//
// A formula is departments/<dept>/formulas/<id>.md: one JSON header between two `---` lines, then the
// prompt in the fixed frame (Task · Context · References · Constraints · Deliverable) with {{slot}}
// tokens. The pack (departments/<dept>/pack.json) adds the department's `constraints`, the routes and
// the keywords, and optionally `plus` (the "+" menu rows: attach | action | source, see plusRows below) and
// `data` ("private" | "own", default own; a formula header's `data` overrides it; fill and board report it).
// `board` picks at most three formulas for the home screen (waiting · next · start),
// `fill` turns one into the prompt, `match` maps typed text to a formula, no model anywhere.
//
// Rules this file keeps: Node built-ins only (teammates have the kun clone, no node_modules); macOS and
// Windows; it writes nothing except its own issue cache under ~/.claude/state/; a missing tool, no
// network or no `gh` means empty signals, never an error. STATION_FIXTURES=<dir> replaces every
// external read (produce, issues, markets, the log, the profile) with JSON files in that directory;
// STATION_TODAY=<yyyy-mm-dd> pins the date.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn, spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { loadSprints, currentSprint } from "./sprint.mjs"
import { PURPOSES } from "./job-purposes.mjs"
import { compile as compileCompany } from "./company-brief.mjs"
import { classOf } from "./lib/data-policy.mjs"

const SELF = fileURLToPath(import.meta.url)
const ROOT = path.resolve(path.dirname(SELF), "../..")
const HOME = os.homedir()
// Where the departments live. Tests point it at a temp folder to build a mini department (in-process, or
// STATION_DEPT_DIR=<dir> for a CLI run); nothing else moves it.
let DEPT_DIR = process.env.STATION_DEPT_DIR ? path.resolve(process.env.STATION_DEPT_DIR) : path.join(ROOT, "departments")
const CDN_HOST = "cdn.databayt.org"
const GATES = ["script", "look", "version", "publish"]
const ROLES = ["waiting", "next", "start"]
const HEADINGS = ["Task", "Context", "References", "Constraints", "Deliverable"]
// ---- the prompt standard (departments/_shared/formula.md): what a formula body may not carry -------------
// Anthropic's "Unhobbling agent harnesses" (2026-12-08): boosters, verification rituals, scripted reasoning and
// mandatory delegation cost tokens and buy no accuracy on current models. Deterministic, no model.
const BOOSTER = /\b(MUST|NEVER|ALWAYS|IMPORTANT|CRITICAL|REQUIRED)\b|be extra careful|be very careful/
const RITUALS = [
  [/double[- ]check|re-?verify|verify each|check (it|everything) again|re-check/i, "verification ritual: one `Done when:` check on the finished work instead"],
  [/think (step by step|out loud|carefully)|restate (this|the task|it)|<(brainstorm|thinking|reasoning)>/i, "scripted reasoning: drop it, the model thinks natively (raise effort instead)"],
  [/\b(must|always) (use|spawn|delegate to) (a |an )?(sub-?agent|specialist)|delegate (this|it|each) to (a |an |the )?\w*\s*(sub-?agent|agent)/i, "mandatory delegation: name the skill; delegating is the runner's choice"],
]
const NEVER_REASON = /—|–| - |because|since|so that|, so |: |;|\(| or | unless |until|instead/i
export function lintPrompt(header, body) {
  const out = []
  const text = body.replace(/`[^`]*`/g, "``")
  if (BOOSTER.test(text)) out.push(`booster "${text.match(BOOSTER)[0]}": state the rule with its reason; raise effort, not emphasis`)
  for (const [re, why] of RITUALS) if (re.test(text)) out.push(why)
  const section = (name) => (body.split(new RegExp(`^## ${name}\\s*$`, "m"))[1] ?? "").split(/^## /m)[0]
  for (const l of section("Constraints").split(/\r?\n/))
    if (/^- \s*never\b/i.test(l) && !NEVER_REASON.test(l.replace(/^- \s*never\b/i, ""))) out.push(`constraint without its reason: "${l.slice(2, 60)}…" (say why, after a dash or "because")`)
  if (!/^Done when:/m.test(section("Deliverable"))) out.push('Deliverable needs a plain line starting "Done when:" (the completion check)')
  const words = body.split(/\s+/).filter(Boolean).length
  const limit = typeof header.words === "number" ? header.words : 600
  if (words > limit) out.push(`body is ${words} words (limit ${limit}; set "words" in the header only when the length is earned)`)
  return out
}
const DONE_STATUS = new Set(["done", "published", "archived", "cancelled", "closed"])
// What the Video ledger (the produce adapter) offers. A pack names its own under `ledger`; a pack whose
// `line` is "produce" and which declares none gets this (so Video needs no change). Any other pack gets
// the "none" adapter: no projects, no stage or gate vocabulary, signals from issues, sprint, drive, habit.
// The sprint signal comes from the one sprint file (see sprintTasks), not from GitHub.
const STAGE_KEYS = ["request", "research", "brief", "script", "storyboard", "assets", "visual", "audio", "edit", "render", "qa", "approval", "cdn", "publish"] // the 14 produce stages
const PER_VARIANT = ["audio", "edit", "render", "qa", "approval", "cdn", "publish"] // mirrors produce.mjs
const PRODUCE_LEDGER = { adapter: "produce", gates: GATES, stages: STAGE_KEYS, new_label: { en: "New film", ar: "فيلم جديد" } }
const NO_LEDGER = { adapter: "none", gates: [], stages: [], new_label: null }
// The funnel adapter (sales): stages come from the pack, there are no projects; the numbers live in the hogwarts funnel metrics file.
const FUNNEL_LEDGER = { ...NO_LEDGER, adapter: "funnel" }
export const ledgerOf = (pack) => {
  const l = pack?.ledger
  if (l && typeof l === "object") {
    const base = l.adapter === "produce" ? PRODUCE_LEDGER : l.adapter === "funnel" ? FUNNEL_LEDGER : NO_LEDGER
    return { adapter: base.adapter, gates: Array.isArray(l.gates) ? l.gates : base.gates, stages: Array.isArray(l.stages) ? l.stages : base.stages, new_label: l.new_label ?? base.new_label }
  }
  return pack?.line === "produce" ? PRODUCE_LEDGER : NO_LEDGER
}
const DEFAULT_WEIGHTS = { waiting: 5, continue: 3, sprint: 3, drive: 2, due: 2, habit: 1, repo: 2, sub: 2, block: 3, issue: 3, target: 2, pool: 1, typed: 2, dismiss: -2, stale: -1 }
// What a quick action scores with no signal at all: above a formula with nothing, below any real signal
// (the smallest signal is a third of a habit step, about 0.33).
const QUICK_PRIOR = 0.1
const CACHE_SECS = 300

// ---- small helpers ---------------------------------------------------------------------------
const expand = (p) => (typeof p === "string" ? p.replace(/^~(?=$|[\\/])/, HOME) : p)
const readText = (p) => {
  try {
    return fs.readFileSync(p, "utf8")
  } catch {
    return null
  }
}
const readJson = (p) => {
  const t = readText(p)
  if (t == null) return null
  try {
    return JSON.parse(t)
  } catch {
    return null
  }
}
const asList = (v) => (Array.isArray(v) ? v : [])
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
const dayStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
const slugify = (s) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "piece"
const lineOf = (repo) => ({ hogwarts: "hogwarts", mkan: "mkan", kun: "kun", databayt: "databayt", sajiyah: "sajiyah" })[repo] ?? repo

function makeCtx(over = {}) {
  const fixtures = over.fixtures ?? process.env.STATION_FIXTURES ?? null
  const t = over.today ?? process.env.STATION_TODAY
  return { fixtures: fixtures ? path.resolve(fixtures) : null, today: t ? new Date(`${t}T12:00:00`) : new Date(), produceHome: process.env.PRODUCE_HOME || path.join(HOME, "media", "_projects") }
}
const fxJson = (ctx, name) => (ctx.fixtures ? readJson(path.join(ctx.fixtures, name)) : null)

// ---- Arabic-aware text normalising (match) -----------------------------------------------------
export function norm(s) {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}&]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ")
}
export const hasPhrase = (text, phrase) => {
  const t = norm(text)
  const p = norm(phrase)
  if (!p) return false
  if (/[؀-ۿ]/.test(p)) return t.includes(p)
  return ` ${t} `.includes(` ${p} `)
}

// ---- packs and formulas ----------------------------------------------------------------------
export function loadPack(dept) {
  return readJson(path.join(DEPT_DIR, dept, "pack.json"))
}
// A formatter that reads the header as YAML (prettier does, on every Edit) rewrites the object with
// a comma after its last member. That is still the same object, so drop those commas before
// JSON.parse — outside strings only.
export function dropTrailingCommas(src) {
  let out = ""
  let inString = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inString) {
      out += ch
      if (ch === "\\") out += src[++i] ?? ""
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    if (ch === ",") {
      let j = i + 1
      while (j < src.length && /\s/.test(src[j])) j++
      if (src[j] === "}" || src[j] === "]") continue
    }
    out += ch
  }
  return out
}
export function parseFormula(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text)
  if (!m) throw new Error("no header between two --- lines")
  let header
  try {
    header = JSON.parse(dropTrailingCommas(m[1]))
  } catch (e) {
    throw new Error(`header is not valid JSON: ${e.message}`)
  }
  return { header, body: m[2].replace(/^\s+/, "").replace(/\s+$/, "") }
}
export function loadFormulas(dept) {
  const dir = path.join(DEPT_DIR, dept, "formulas")
  const formulas = []
  const errors = []
  let files = []
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort()
  } catch {}
  for (const file of files) {
    try {
      const { header, body } = parseFormula(fs.readFileSync(path.join(dir, file), "utf8"))
      formulas.push({ id: header.id, header, body, file })
    } catch (e) {
      errors.push(`${file}: ${e.message}`)
    }
  }
  return { formulas, errors }
}
const departments = () => {
  try {
    return fs.readdirSync(DEPT_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  } catch {
    return []
  }
}

// ---- argv slot sources: node + a script under the kun repo or ~/.claude, no shell -----------------
const PRODUCE_REL = path.join(".claude", "skills", "produce", "scripts", "produce.mjs")
export function argvAllowed(argv) {
  if (!Array.isArray(argv) || argv.length < 2 || argv[0] !== "node" || argv.some((a) => typeof a !== "string")) return false
  const script = path.resolve(expand(argv[1]))
  if (!script.endsWith(".mjs")) return false
  return [ROOT, path.join(HOME, ".claude")].some((base) => script.startsWith(base + path.sep))
}
function runArgv(ctx, argv, timeout = 8000) {
  if (!argvAllowed(argv)) return null
  if (ctx.fixtures) {
    const map = fxJson(ctx, "argv.json") || {}
    const key = `${path.basename(argv[1])} ${argv.slice(2).join(" ")}`.trim()
    return typeof map[key] === "string" ? map[key] : null
  }
  try {
    const r = spawnSync(process.execPath, [path.resolve(expand(argv[1])), ...argv.slice(2)], { encoding: "utf8", timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 })
    return r.status === 0 ? r.stdout : null
  } catch {
    return null
  }
}
const produceArgv = (...rest) => {
  const home = path.join(HOME, ".claude", "skills", "produce", "scripts", "produce.mjs")
  const script = fs.existsSync(home) ? "~/.claude/skills/produce/scripts/produce.mjs" : path.join(ROOT, PRODUCE_REL)
  return ["node", script, ...rest]
}

// ---- state: projects, issues, log, profile ------------------------------------------------------
function currentStage(p) {
  if (!p) return null
  const shared = ["request", "research", "brief", "script", "storyboard", "assets", "visual"]
  if (shared.includes(p.next)) return p.next
  const v = (p.focus && p.focus[0]) || (p.variants && p.variants[0])
  for (const k of PER_VARIANT) {
    const s = p.variantStages?.[v]?.[k]
    if (!(s === "done" || s?.status === "done")) return k
  }
  return "publish"
}
function waitingGates(p) {
  const out = []
  const approved = (g) => asList(p.approvals).some((a) => a.gate === g && (!a.version || a.version === p.version))
  const done = (k) => p.stages?.[k]?.status === "done"
  if (done("script") && !approved("script")) out.push("script")
  if (done("visual") && !approved("look")) out.push("look") // the look gate follows the visual stage (produce approve --gate look)
  const vs = Object.values(p.variantStages ?? {})
  if (vs.some((s) => s?.qa === "done" || s?.qa?.status === "done") && !approved("version")) out.push("version")
  if (vs.some((s) => s?.cdn === "done" || s?.cdn?.status === "done") && !approved("publish")) out.push("publish")
  return out
}
function loadProduceProjects(ctx, repo) {
  let list = []
  if (ctx.fixtures) list = asList(fxJson(ctx, "projects.json"))
  else {
    const out = runArgv(ctx, produceArgv("list", "--json", ...(repo ? ["--repo", lineOf(repo)] : [])))
    try {
      list = asList(JSON.parse(out ?? "[]"))
    } catch {
      list = []
    }
    list = list.map((p) => ({ ...(readJson(path.join(ctx.produceHome, p.id, "project.json")) || {}), ...p }))
  }
  if (repo && ctx.fixtures) list = list.filter((p) => p.brand === lineOf(repo))
  return list.map((p) => ({
    ...p,
    variants: asList(p.variants).map((v) => (typeof v === "string" ? v : v.id)),
    locks: p.locks && typeof p.locks === "object" && !Array.isArray(p.locks) ? p.locks : {},
    locked_all: STAGE_KEYS.every((k) => p.locks?.[k]),
    next_stage: currentStage(p),
    waiting: waitingGates(p),
    dir: path.join(ctx.produceHome, p.id ?? ""),
  }))
}
const LEDGERS = { produce: loadProduceProjects, funnel: () => [], none: () => [] }
function loadProjects(ctx, ledger, repo) {
  return (LEDGERS[ledger?.adapter] ?? LEDGERS.none)(ctx, repo)
}
const isOpen = (p) => !DONE_STATUS.has(p.status)

function ghJson(args, timeout) {
  try {
    const r = spawnSync("gh", args, { encoding: "utf8", timeout, windowsHide: true })
    return r.status === 0 ? JSON.parse(r.stdout || "[]") : null
  } catch {
    return null
  }
}
// An open issue is "for" a login when it is assigned to them on GitHub OR carries the label `for:<login>`
// (a team member may have no GitHub account; `produce order --create` writes that label).
export function pickAssigned(list, login) {
  if (!login) return []
  const who = String(login).toLowerCase()
  const name = (x) => String(x?.login ?? x?.name ?? x ?? "").toLowerCase()
  return asList(list)
    .filter((i) => asList(i.assignees).some((a) => name(a) === who) || asList(i.labels).some((l) => name(l) === `for:${who}`))
    .map((i) => ({ number: i.number, title: i.title, url: i.url }))
}
const cacheFile = (dept, repo, login) => path.join(HOME, ".claude", "state", `station-issues-${slugify(dept)}-${slugify(repo || "all")}-${slugify(login || "anon")}.json`)
// The sprint is not read here: it comes from departments/sprint.json (sprintTasks). An old cache may still carry a
// "sprint" key from the milestone days; nothing reads it.
function fetchIssues(dept, repo, login) {
  const data = { assigned: [] }
  // one call for the department's open issues; assignee and the for:<login> label are both read from it
  const open = login ? ghJson(["search", "issues", "--owner", "databayt", "--label", `dept:${dept}`, "--state", "open", "--json", "number,title,url,labels,assignees", "--limit", "100"], 1500) : []
  if (open) data.assigned = pickAssigned(open, login)
  return data
}

// The current sprint's tasks for one department, from the one sprint file (departments/sprint.json). A fixture ctx reads
// <fixtures>/sprint.json instead. The date is the ctx's "today", so tests can pin it. repo narrows to tasks that live
// in it or need it. { sprint: null, tasks: [] } when there is no file or no sprint holds the date.
export function sprintTasks(ctx, dept, repo, { closed = false } = {}) {
  const none = { sprint: null, tasks: [] }
  const doc = ctx.fixtures ? fxJson(ctx, "sprint.json") : loadSprints(path.dirname(DEPT_DIR))
  const s = doc ? currentSprint(doc, dayStr(ctx.today)) : null
  if (!s) return none
  const tasks = asList(s.tasks).filter((k) => k.dept === dept && (closed || k.state !== "closed") && (!repo || k.repo === repo || asList(k.needs).includes(repo)))
  return { sprint: { number: s.number, title: s.title, start: s.start, end: s.end, goal: s.goal ?? null }, tasks }
}
// Stale-while-revalidate: a cache of any age answers at once; an old one is refreshed in the background.
function loadIssues(ctx, dept, repo, login) {
  const empty = { assigned: [] }
  if (ctx.fixtures) {
    const fx = fxJson(ctx, "issues.json") || empty
    const seen = new Set()
    const assigned = [...asList(fx.assigned), ...pickAssigned(fx.open, login)].filter((i) => !seen.has(i.number) && seen.add(i.number))
    return { ...fx, assigned }
  }
  const file = cacheFile(dept, repo, login)
  const c = readJson(file)
  const now = Date.now()
  try {
    if (c && c.data) {
      if (now - (c.tried ?? c.ts ?? 0) > CACHE_SECS * 1000) {
        fs.writeFileSync(file, JSON.stringify({ ...c, tried: now }))
        spawn(process.execPath, [SELF, "refresh-issues", "--dept", dept, ...(repo ? ["--repo", repo] : []), ...(login ? ["--login", login] : [])], { detached: true, windowsHide: true, stdio: "ignore" }).unref()
      }
      return c.data
    }
    // no cache yet: answer with empty signals now (the board must stay under 2 s) and fill the cache in the background
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ ts: 0, tried: now, data: empty }))
    spawn(process.execPath, [SELF, "refresh-issues", "--dept", dept, ...(repo ? ["--repo", repo] : []), ...(login ? ["--login", login] : [])], { detached: true, windowsHide: true, stdio: "ignore" }).unref()
    return empty
  } catch {
    return empty
  }
}
function loadLog(ctx, dept) {
  const text = ctx.fixtures ? readText(path.join(ctx.fixtures, "log.jsonl")) : readText(path.join(HOME, ".kun", "machine", "station-log.jsonl"))
  const cutoff = ctx.today.getTime() - 14 * 86400000
  const counts = {}
  for (const line of (text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const e = JSON.parse(line)
      if ((e.dept && e.dept !== dept) || !e.id) continue
      if (e.ts && new Date(e.ts).getTime() < cutoff) continue
      const d = /^(pick|tap|start)/.test(e.event ?? e.action ?? "pick") ? 1 : /^(dismiss|clear|x)/.test(e.event ?? e.action ?? "") ? -1 : 0
      counts[e.id] = (counts[e.id] ?? 0) + d
    } catch {}
  }
  return counts
}
// ---- quick ledger: every quick action of every pack, with how often it was picked --------------------------------
// picks = pick events (pick | tap | start, or no event) for the action's id OR any of its `was` ids, whole log, no cutoff.
export function quickLedger(ctx, only) {
  const text = ctx.fixtures ? readText(path.join(ctx.fixtures, "log.jsonl")) : readText(path.join(HOME, ".kun", "machine", "station-log.jsonl"))
  const seen = new Map()
  for (const line of (text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const e = JSON.parse(line)
      if (!e || typeof e.id !== "string" || !e.id || !/^(pick|tap|start)/.test(e.event ?? e.action ?? "pick")) continue
      const cur = seen.get(e.id) ?? { n: 0, last: null }
      cur.n++
      const ts = e.ts && !Number.isNaN(new Date(e.ts).getTime()) ? new Date(e.ts).toISOString() : null
      if (ts && (!cur.last || ts > cur.last)) cur.last = ts
      seen.set(e.id, cur)
    } catch {}
  }
  const rows = []
  for (const d of departments().sort()) {
    if (only && d !== only) continue
    for (const q of asList(loadPack(d)?.quickActions)) {
      if (!q || typeof q !== "object" || !q.id) continue
      const ids = [q.id, ...asList(q.was)]
      const hits = ids.map((i) => seen.get(i)).filter(Boolean)
      rows.push({
        id: q.id,
        dept: d,
        subs: asList(q.subs),
        repos: asList(q.repos),
        blocks: asList(q.blocks),
        tags: asList(q.tags),
        formula: typeof q.formula === "string" ? q.formula : null,
        picks: hits.reduce((n, h) => n + h.n, 0),
        lastPick: hits.reduce((m, h) => (h.last && (!m || h.last > m) ? h.last : m), null),
      })
    }
  }
  return rows
}
const ledgerLines = (rows) => {
  const cols = ["id", "dept", "subs", "tags", "formula", "picks", "lastPick"]
  const cell = (r, k) => (Array.isArray(r[k]) ? r[k].join(",") : r[k] == null ? "-" : String(r[k]))
  const w = cols.map((k) => Math.max(k.length, ...rows.map((r) => cell(r, k).length)))
  const line = (f) => cols.map((k, i) => f(k).padEnd(w[i])).join("  ").trimEnd()
  return [line((k) => k), ...rows.map((r) => line((k) => cell(r, k)))].join("\n")
}
function loadProfile(ctx, login) {
  if (ctx.fixtures) return fxJson(ctx, "profile.json") || {}
  if (!login || !/^[a-z0-9-]+$/.test(login)) return {}
  return readJson(path.join(ROOT, "machines", `${login}.json`)) || {}
}
const machineOs = (profile) => ({ darwin: "macos", win32: "windows", linux: "linux" })[process.platform] ?? profile.os
const savedLogin = () => readJson(path.join(HOME, ".kun", "machine", "settings.json"))?.login || ""
const latestVideo = (ctx) => {
  if (ctx.fixtures) return (readText(path.join(ctx.fixtures, "latest-video.txt")) ?? "").trim() || null
  const dir = path.join(HOME, ".kun", "machine", "video")
  let best = null
  const walk = (d, depth) => {
    let ents = []
    try {
      ents = fs.readdirSync(d, { withFileTypes: true })
    } catch {}
    for (const e of ents) {
      const p = path.join(d, e.name)
      if (e.isDirectory() && depth < 2 && !e.name.startsWith(".")) walk(p, depth + 1)
      else if (/\.(mp4|mov|m4v|webm)$/i.test(e.name)) {
        const m = fs.statSync(p).mtimeMs
        if (!best || m > best.m) best = { p, m }
      }
    }
  }
  walk(dir, 0)
  return best?.p ?? null
}
const engineWeights = () => ({ ...DEFAULT_WEIGHTS, ...(readJson(path.join(ROOT, ".claude", "engine.json"))?.board?.weights ?? {}) })

// ---- focus: the sub-department, block and issue a person picked in the Machine app --------------------
// All optional; a missing one is no signal, never an error. parseFocus returns null when nothing is picked, and then
// every code path below is the same as before the focus existed.
const ISSUE_REF = /^(?:databayt\/)?([\w.-]+)#(\d+)$/
const issueKey = (s) => {
  const m = ISSUE_REF.exec(String(s ?? "").trim())
  return m ? `${m[1]}#${m[2]}` : String(s ?? "").trim()
}
const focusInputs = (input = {}) => {
  const m = ISSUE_REF.exec(String(input.issue ?? "").trim())
  return { sub: String(input.sub ?? "").trim().toLowerCase(), block: String(input.block ?? "").trim().toLowerCase(), issue: m ? `databayt/${m[1]}#${m[2]}` : "", issueTitle: String(input.issueTitle ?? "").trim() }
}
export function parseFocus(input = {}) {
  const f = focusInputs(input)
  const m = ISSUE_REF.exec(f.issue)
  const labels = (Array.isArray(input.issueLabels) ? input.issueLabels : String(input.issueLabels ?? "").split(",")).map((x) => String(x).trim()).filter(Boolean)
  const issue = m ? { ref: f.issue, short: `${m[1]}#${m[2]}`, repo: m[1], number: Number(m[2]), url: `https://github.com/databayt/${m[1]}/issues/${m[2]}`, title: f.issueTitle, labels } : null
  return f.sub || f.block || issue ? { sub: f.sub, block: f.block, issue } : null
}
// A header (or quick action) that names `subs` / `blocks` is only for those: a picked value outside them filters it out.
export const passesFocus = (focus, o) => {
  if (!focus) return true
  if (focus.sub && asList(o.subs).length && !asList(o.subs).map((x) => String(x).toLowerCase()).includes(focus.sub)) return false
  if (focus.block && asList(o.blocks).length && !asList(o.blocks).map((x) => String(x).toLowerCase()).includes(focus.block)) return false
  return true
}
// it: { subs, blocks, subText: [strings the sub keywords are looked for in], blockText: [strings the block name is looked for in],
// phrases: [the item's own trigger/label phrases, looked for in the issue] }. Returns the signals (0..1) and the `why` lines.
export function focusSignals(focus, pack, it) {
  const sig = {}
  const why = []
  if (!focus) return { sig, why }
  if (focus.sub) {
    const def = asList(pack?.subs).find((x) => x.name === focus.sub)
    const kws = [...asList(def?.keywords?.en), ...asList(def?.keywords?.ar)]
    if (asList(it.subs).map((x) => String(x).toLowerCase()).includes(focus.sub) || asList(it.subText).some((t) => kws.some((k) => hasPhrase(t, k)))) {
      sig.sub = 1
      why.push(`sub: ${focus.sub}`)
    }
  }
  if (focus.block) {
    const names = [focus.block, focus.block.replace(/-/g, " ")]
    if (asList(it.blocks).map((x) => String(x).toLowerCase()).includes(focus.block) || asList(it.blockText).some((t) => names.some((n) => hasPhrase(t, n)))) {
      sig.block = 1
      why.push(`block: ${focus.block}`)
    }
  }
  if (focus.issue) {
    const text = [focus.issue.title, ...focus.issue.labels].join(" ")
    const tokens = new Set(norm(text).split(" ").filter(Boolean))
    const hits = new Set()
    for (const p of asList(it.phrases)) {
      const np = norm(p)
      if (!np) continue
      const words = np.split(" ")
      if (hasPhrase(text, p) || (words.length > 1 && words.every((w) => tokens.has(w)))) hits.add(np)
    }
    if (hits.size) {
      sig.issue = hits.size >= 2 ? 1 : 0.6
      why.push(`issue: ${focus.issue.short}`)
    }
  }
  return { sig, why }
}
// The repo-relative path of a block, from that repo's .claude/blocks.json (the registry blocks.mjs writes).
// A fixtures run reads <fixtures>/blocks.json ({ <repo>: { <block>: { path } } }). Null when it cannot be found.
export function blockPath(ctx, repo, block) {
  if (!repo || !block) return null
  if (ctx.fixtures) return fxJson(ctx, "blocks.json")?.[repo]?.[block]?.path ?? null
  const dirs = []
  if (repo === "kun") dirs.push(ROOT)
  const reg = readJson(path.join(ROOT, ".claude", "memory", "repositories.json"))
  for (const group of Object.values(reg?.repositories ?? {})) for (const r of asList(group)) if (r?.id === repo && r.local) dirs.push(expand(r.local))
  dirs.push(path.join(HOME, repo))
  for (const d of dirs) {
    const p = readJson(path.join(d, ".claude", "blocks.json"))?.blocks?.[block]?.path
    if (typeof p === "string" && p) return p
  }
  return null
}

// ---- slots -----------------------------------------------------------------------------------
const getPath = (obj, p) => {
  let cur = obj
  for (const k of String(p).split(".")) {
    if (cur == null) return undefined
    cur = cur[k]
  }
  return cur
}
const scalar = (v) => (v == null || typeof v === "object" ? (Array.isArray(v) ? v.join(", ") : null) : String(v))

// A choice slot may carry `options: [{ value, label?, sets }]`: picking an option sets other slots.
// matchOption: the option whose sets all equal what `read(slot)` gives, else the first.
function matchOption(options, read) {
  const hit = options.find((o) => o.sets && Object.entries(o.sets).every(([k, v]) => read(k) === String(v)))
  return hit ?? options[0] ?? null
}
// expandSets: apply the chosen option's sets to the other slots; an explicit --set of those slots wins.
function expandSets(f, set) {
  const out = { ...set }
  for (const [n, s] of Object.entries(f.header.slots ?? {})) {
    if (!Array.isArray(s.options) || set[n] === undefined || set[n] === "") continue
    const hit = s.options.find((o) => o.value === String(set[n]))
    for (const [k, v] of Object.entries(hit?.sets ?? {})) if (set[k] === undefined || set[k] === "") out[k] = String(v)
  }
  return out
}
// ---- company brief, brand kit, exec ------------------------------------------------------------------
// The company brief, compiled when it is asked for (the file on disk names an old sprint as soon as one ends): `company.<first word of a heading>` reads that section as one line.
export function companySection(ctx, key) {
  const text = (ctx.fixtures ? readText(path.join(ctx.fixtures, "company.md")) : null) ?? compileCompany()
  const parts = text.split(/^## /m).slice(1)
  for (const part of parts) {
    const [head, ...body] = part.split("\n")
    if (head.trim().toLowerCase().split(/\s+/)[0] === key) return body.filter((l) => l.trim() && !l.startsWith("<!--")).join(" ").replace(/\s+/g, " ").trim() || null
  }
  return null
}
// brand slot: {"brand": "{{brand}}", "field": "logo|fonts|palette|voice|direction"} reads content/media/brand-kit.json -> production.<identity>.
// The identity is the open film's own (a film can wear another brand's face), else the slot's value, lowercased.
export const BRAND_FIELDS = ["logo", "fonts", "palette", "voice", "direction"]
const stripTodo = (t) => String(t ?? "").replace(/\s*\(blueprint[^)]*\)/gi, "").split(/(?<=[.;])\s+/).filter((x) => !/TODO/.test(x)).join(" ").replace(/[.;]\s*$/, "").trim()
const fontName = (f) => String(f).replace(/\.(ttf|otf|woff2?)$/i, "")
export function brandField(kit, identity, field, { link = false } = {}) {
  const b = kit?.production?.[identity]
  if (!b || b.status === "draft") return null
  if (field === "logo") return b.logo ? (link ? `https://github.com/databayt/kun/blob/main/${b.logo}` : path.join(ROOT, b.logo)) : null
  if (field === "fonts") {
    const f = b.fonts ?? {}
    const rows = [["Arabic headline", f.arabicHeadline], ["Arabic body", f.arabicBody], ["Latin", f.latin]].filter(([, v]) => v)
    return rows.length ? rows.map(([k, v]) => `${k} ${fontName(v)}`).join(" · ") : null
  }
  if (field === "palette") {
    const v = b.video ?? {}
    const rows = [["canvas", v.canvas], ["ink", v.ink], ["accent", v.accent], ["soft accent", v.accentSoft], ["caption background", v.captionBg], ["caption ink", v.captionInk]].filter(([, x]) => x)
    return rows.length ? rows.map(([k, x]) => `${k} ${x}`).join(" · ") : null
  }
  if (field === "voice") {
    const note = stripTodo(b.produce?.voiceNote)
    return b.voice ? `${b.voice}${note ? ` (${note})` : ""}` : null
  }
  if (field === "direction") return stripTodo(b.produce?.direction) || null
  return null
}
// exec slot: {"exec": "<id>", "with": {param: "{{slot}}"}}. The command is FIXED here, by id; a formula can only
// name an id and fill its parameters (letters, digits, dot, dash, underscore). No shell, node + a script under kun or ~/.claude.
const identOk = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v)
export function compactProjects(out) {
  let list = []
  try {
    list = asList(JSON.parse(out ?? "[]"))
  } catch {}
  const open = list.filter((p) => !DONE_STATUS.has(p.status)).slice(0, 5)
  if (!open.length) return "none open"
  return open.map((p) => `${p.id} (${[p.category, p.status, `next ${p.next}`, asList(p.variants).join("+")].filter(Boolean).join(", ")})`).join("; ")
}
export function compactStatus(out) {
  let j = null
  try {
    j = JSON.parse(out ?? "null")
  } catch {}
  if (!j?.id) return null
  const done = asList(j.stage_list).filter((s) => s.done).map((s) => s.key)
  return `${j.id}: ${done.length}/14 stages done (${done.join(", ") || "none"}); next ${j.next}`
}
export const EXEC = {
  projects: { params: ["line"], argv: (a) => produceArgv("list", "--json", "--repo", a.line), compact: compactProjects },
  status: { params: ["project"], argv: (a) => produceArgv("status", a.project, "--json"), compact: compactStatus },
}
export function execSlot(ctx, spec, params) {
  const e = EXEC[spec.exec]
  if (!e || !e.params.every((k) => identOk(params[k]))) return null
  const out = runArgv(ctx, e.argv(params))
  return out == null ? null : e.compact(out)
}

function makeResolver(ctx, f, inputs, state) {
  const memo = new Map()
  const missing = new Set()
  const uploads = []
  const slots = f.header.slots ?? {}
  const proj = state.project
  const tpl = (str, stack) => {
    let bad = false
    const out = String(str).replace(/\{\{(\w+)\}\}/g, (_, n) => {
      const v = get(n, stack)
      if (v == null) bad = true
      return v ?? ""
    })
    return bad ? null : out
  }
  const context = (key, spec) => {
    if (key === "repo") return inputs.repo
    if (key === "login") return inputs.login
    if (key === "today") return dayStr(ctx.today)
    if (key === "sub") return inputs.sub || null
    if (key === "block") return inputs.block || null
    if (key === "block.path") return blockPath(ctx, inputs.repo, inputs.block)
    if (key === "issue") return inputs.issue || null
    if (key === "issue.title") return inputs.issueTitle || null
    if (key === "media.latest_video") return latestVideo(ctx)
    if (key.startsWith("company.")) return companySection(ctx, key.slice(8))
    if (key.startsWith("project.")) {
      if (!proj) return null
      const k = key.slice(8)
      if (k === "variants") return proj.variants.join(", ")
      if (k.startsWith("focus.")) return scalar((proj.focus ?? [])[Number(k.slice(6))] ?? (k === "focus.0" ? proj.variants[0] : null))
      return scalar(proj[k])
    }
    return null
  }
  const resolveSpec = (name, spec, stack) => {
    let v = null
    if (spec.context) v = context(spec.context, spec)
    else if (spec.choice) v = spec.default_by_repo?.[inputs.repo] ?? spec.default ?? spec.choice[0]
    else if (Array.isArray(spec.options)) v = matchOption(spec.options, (k) => get(k, stack))?.value ?? null
    else if (spec.json) {
      const fixture = ctx.fixtures ? fxJson(ctx, path.basename(spec.json)) : null
      const data = fixture ?? readJson(path.join(ROOT, spec.json))
      const p = tpl(spec.path, stack)
      if (data && p) v = scalar(getPath(data, p))
    } else if (spec.argv) {
      const args = spec.argv.map((a) => tpl(a, stack))
      if (args.every((a) => a != null)) {
        const out = runArgv(ctx, args)
        if (out != null) {
          if (spec.regex) v = new RegExp(spec.regex).exec(out)?.[1] ?? null
          else if (spec.pick) {
            try {
              v = scalar(getPath(JSON.parse(out), spec.pick))
            } catch {}
          } else v = out.trim() || null
        }
      }
    } else if (spec.brand) {
      const id = tpl(spec.brand, stack)
      const identity = (proj?.identity || id || "").toLowerCase()
      const fixture = ctx.fixtures ? fxJson(ctx, "brand-kit.json") : null
      const kit = fixture?.production ? fixture : readJson(path.join(ROOT, "content", "media", "brand-kit.json"))
      if (identity) v = brandField(kit, identity, spec.field, { link: f.header.record === "issue" })
    } else if (spec.exec) {
      const params = {}
      for (const [k, t] of Object.entries(spec.with ?? {})) params[k] = tpl(t, stack)
      v = execSlot(ctx, spec, params)
    } else if (spec.mul) {
      const nums = spec.mul.map((x) => (/^-?\d+(\.\d+)?$/.test(String(x)) ? Number(x) : Number(get(String(x), stack))))
      if (nums.length && nums.every((n) => Number.isFinite(n))) v = String(Math.round(nums.reduce((a, b) => a * b, 1) * 100) / 100)
    } else if (spec.max) {
      const nums = spec.max.map((x) => (/^-?\d+(\.\d+)?$/.test(String(x)) ? Number(x) : Number(get(String(x), stack))))
      if (nums.length && nums.every((n) => Number.isFinite(n))) v = String(Math.round(Math.max(...nums) * 100) / 100)
    } else if (spec.lane) {
      const k = spec.of ? get(spec.of, stack) : null
      v = k == null ? null : laneSlot(String(f.header.id).split(".")[0], k, spec.lane)
    } else if (spec.map) {
      const k = get(spec.of, stack)
      v = k == null ? null : spec.map[k] ?? null
    } else if (spec.slug) {
      const k = get(spec.slug, stack)
      v = k == null ? null : slugify(k)
    } else if (spec.value) v = tpl(spec.value_by_repo?.[inputs.repo] ?? spec.value, stack)
    else if (spec.ref) {
      if (proj) {
        const refPath = tpl(spec.ref, stack)
        const local = refPath ? path.join(proj.dir, refPath) : null
        const exists = !local ? false : ctx.fixtures ? asList(proj.files).includes(refPath) : fs.existsSync(local)
        if (exists) {
          const key = `work/${proj.id}/ref/${refPath}`
          v = `https://${CDN_HOST}/${key}`
          uploads.push({ local, key, url: v })
        }
      }
    }
    if ((v == null || v === "") && spec.default != null && !spec.choice) v = spec.default
    return v
  }
  const get = (name, stack = []) => {
    if (memo.has(name)) return memo.get(name)
    if (stack.includes(name)) return null
    let v = null
    if (inputs.set[name] !== undefined && inputs.set[name] !== "") v = String(inputs.set[name])
    else if (slots[name]) v = resolveSpec(name, slots[name], [...stack, name])
    if (v == null || v === "") {
      missing.add(name)
      v = null
    }
    memo.set(name, v)
    return v
  }
  return { get, missing, uploads }
}

// ---- lane slots: the recipe of the chosen type, rendered for a plan formula ---------------------------
// A slot {"lane": "recipe" | "questions", "of": "<the type slot>", "default": "…"} reads departments/<dept>/types.json:
// the type chosen in slot `of` and its `recipe`. No recipe (or no types.json) resolves to null, so the slot's default shows.
const LANE_KINDS = ["recipe", "questions"]
const cellOf = (x) => String(x ?? "-").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim() || "-"
export function recipeTable(r, stagesDoc) {
  const stages = asList(stagesDoc?.stages)
  const rows = []
  const models = r.models && typeof r.models === "object" ? Object.entries(r.models) : []
  for (const [step, lane] of models) {
    const def = stages.find((x) => x.key === step)
    const tool = def?.tool && asList(r.tools).includes(def.tool) ? def.tool : asList(r.tools).length === 1 ? r.tools[0] : "-"
    const gate = def?.gate && (!asList(r.gates).length || asList(r.gates).some((g) => String(g).toLowerCase().includes(def.gate))) ? def.gate : "-"
    rows.push([step, tool, lane, r.effort ?? "-", gate])
  }
  if (!rows.length) rows.push(["all steps", asList(r.tools).join(", ") || "-", "-", r.effort ?? "-", asList(r.gates).join("; ") || "-"])
  const out = ["| Step | Tool | Model lane | Effort | Gate |", "| --- | --- | --- | --- | --- |", ...rows.map((x) => `| ${x.map(cellOf).join(" | ")} |`)]
  if (models.length && asList(r.tools).length) out.push("", `Tools allowed: ${r.tools.join(", ")}.`)
  if (asList(r.gates).length) out.push("", `Gates: ${r.gates.join("; ")}.`)
  if (asList(r.skip).length) out.push("", `Skipped stages (not needed for this lane): ${r.skip.join(", ")}.`)
  return out.join("\n")
}
// One kun-questions question object per lane question (the format of departments/_shared/ask.md): the default option
// first, with " (Recommended)" at the end of its label; the option's value is its description.
export function laneQuestionObjects(r) {
  return asList(r.questions).map((q) => {
    const opts = [...asList(q.options)].sort((a, b) => (a.value === q.default ? -1 : b.value === q.default ? 1 : 0))
    return {
      question: q.q?.en ?? q.id,
      header: humanise(String(q.id)).slice(0, 12),
      multiSelect: false,
      options: opts.map((o) => ({ label: `${o.label?.en ?? o.value}${o.value === q.default ? " (Recommended)" : ""}`, description: String(o.hint?.en ?? o.value) })),
    }
  })
}
export function laneSlot(dept, typeId, which) {
  const types = deptJson(dept, "types.json")
  if (!types) return null
  const id = types.aliases?.[typeId] ?? typeId
  const r = types.types?.[id]?.recipe
  if (!r) return null
  if (which === "recipe") return recipeTable(r, deptJson(dept, "stages.json"))
  const qs = laneQuestionObjects(r)
  if (!qs.length) return null
  return `Put these ${qs.length} lane question${qs.length === 1 ? "" : "s"} first in the \`kun-questions\` block, as they are (JSON objects for its \`questions\` list, one per line); the block holds three questions at most, so add a generic one only where room is left and the lane does not already settle it:\n\n${qs.map((q) => JSON.stringify(q)).join("\n")}`
}

// ---- state for one ticket ------------------------------------------------------------------------
function loadState(ctx, dept, inputs) {
  const pin = inputs.project || inputs.set.project || ""
  // a pinned film is looked up across every repo; an unknown id never falls back to another project
  const all = loadProjects(ctx, ledgerOf(loadPack(dept)), pin ? "" : inputs.repo)
  const open = all.filter(isOpen)
  const project = pin ? all.find((p) => p.id === pin) || null : open[0] || null
  return { projects: all, open, project, pinned: pin || null }
}

// ---- fill ----------------------------------------------------------------------------------------
function addConstraints(body, lines) {
  const marks = [...body.matchAll(/^## Constraints\s*$/gm)]
  if (!marks.length || !lines.length) return body
  const start = marks[0].index
  const next = body.indexOf("\n## ", start + 5)
  const end = next < 0 ? body.length : next
  const section = body.slice(start, end).replace(/\s+$/, "")
  const extra = lines.filter((l) => !section.includes(l)).map((l) => `- ${l}`)
  return body.slice(0, start) + [section, ...extra].join("\n") + "\n" + body.slice(end).replace(/^\n*/, "\n")
}
// The stages a work order belongs to, from data: a stage whose own tool or ladder tool names the order formula
// (`tools.<id>.order` in stages.json), or whose key is the order's last word (order.script, order.storyboard).
export function orderStages(stagesDoc, formulaId) {
  const tools = stagesDoc?.tools ?? {}
  const ids = (def) => [def.tool, ...Object.values(def.pieces ?? {}).flat()].filter(Boolean)
  return asList(stagesDoc?.stages).filter((def) => def.key === formulaId.split(".").pop() || ids(def).some((t) => tools[t]?.order === formulaId)).map((def) => def.key)
}
// `locked` / `why` of an order formula (`<dept>.order.*`) on the film it is for. Same read as `stage`: project.locks[stage].
// Locked = at least one of the order's stages is locked. Null for any other formula or a department with no stages.json.
function orderLock(dept, formulaId, project) {
  if (!formulaId.startsWith(`${dept}.order.`)) return null
  const stages = orderStages(deptJson(dept, "stages.json"), formulaId)
  if (!stages.length) return null
  if (!project) return { locked: false, why: "no open film, so no stage is locked" }
  if (stages.some((k) => project.locks?.[k])) return { locked: true }
  return { locked: false, why: `${stages.join(" and ")} ${stages.length > 1 ? "are" : "is"} not locked on ${project.id}: lock the spec first (produce lock ${project.id} ${stages[0]})` }
}
export function fill(ctx, dept, id, input = {}) {
  const inputs = { repo: input.repo || "", login: input.login || (ctx.fixtures ? "" : process.env.KUN_LOGIN || savedLogin()), set: input.set || {}, project: input.project || "", ...focusInputs(input) }
  const pack = loadPack(dept) || {}
  const { formulas } = loadFormulas(dept)
  let f = formulas.find((x) => x.id === id)
  if (!f) return { id, prompt: "", route: pack.defaultRoute ?? "plan", record: "none", data: dataOf(pack, null), missing: [`formula ${id}`], redirected_from: null }
  const state = loadState(ctx, dept, inputs)
  let redirected = null
  // `redirects` is one {to, if} or a list; the first entry whose condition holds (and whose target exists) wins.
  // `new` is reserved: a new-film request is never handed to another formula, and it is never a slot.
  const rd = f.header.redirects
  if (rd && !input.noRedirect && !inputs.set.new && state.project && isOpen(state.project)) {
    const type = inputs.set.film_type || f.header.slots?.film_type?.default
    for (const r of Array.isArray(rd) ? rd : [rd]) {
      const ok = r.if === "open_project" || (r.if === "open_project_same_type" && (!type || sameType(state.project.category, type, dept))) || (r.if === "all_locked" && state.project.locked_all === true)
      const target = formulas.find((x) => x.id === r.to.replace("{stage}", state.project.next_stage))
      if (ok && target && target.id !== f.id) {
        redirected = f.id
        f = target
        break
      }
    }
  }
  inputs.set = expandSets(f, inputs.set)
  const r = makeResolver(ctx, f, inputs, state)
  let body = addConstraints(f.body, asList(pack.constraints))
  body = body.replace(/\{\{(\w+)\}\}/g, (_, n) => r.get(n) ?? `[unfilled: ${n}]`)
  if (state.pinned && !state.project) r.missing.add("project") // a pinned id that is not a known film: say so, never use another
  if (f.header.record !== "issue") body = body.replace(/(^|[\s`(])~\//gm, (_, p) => `${p}${HOME.replace(/\\/g, "/")}/`)
  // A slot that stayed open prints the `[unfilled: name]` marker. Say so in `missing`, name them in `unfilled` and set
  // `refuse` so a caller can stop before sending the prompt (only that marker counts: a formula may print any brackets).
  const unfilled = uniq([...body.matchAll(/\[unfilled: (\w+)\]/g)].map((m) => m[1])).sort()
  for (const n of unfilled) r.missing.add(n)
  const lock = orderLock(dept, f.id, state.project)
  return { id: f.id, prompt: body, route: f.header.route, record: f.header.record ?? "none", data: dataOf(pack, f.header), missing: [...r.missing].sort(), ...(unfilled.length ? { unfilled, refuse: true } : {}), ...(lock ?? {}), redirected_from: redirected, ...(englishOnly(pack) ? { lang: "en" } : {}), ...(f.header.model ? { model: f.header.model } : {}), ...(f.header.effort ? { effort: f.header.effort } : {}), ...(r.uploads.length ? { uploads: r.uploads } : {}) }
}

// ---- questions: what to ask before Send; no model, no network ---------------------------------------
// One entry per slot the person can still change, in the formula's `order` (header field, a list of slot
// names; when present it is also the whole list: slots it leaves out keep their defaults), else in
// header slot order. choice -> "choice", ask -> "ask", the `market` choice that market-derived slots
// read ({{market}}) -> "market" with options from content/media/markets.json. Everything else
// (context, map, json, argv, slug, value, ref, mul, max) and anything already in --set is skipped.
const humanise = (n) => n.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())
const LANG_NAME = { ar: { en: "Arabic", ar: "العربية" }, en: { en: "English", ar: "الإنجليزية" } }
export function marketOptions(ctx) {
  const data = (ctx.fixtures ? fxJson(ctx, "markets.json") : null) ?? readJson(path.join(ROOT, "content", "media", "markets.json")) ?? {}
  return Object.entries(data)
    .filter(([, v]) => v && typeof v === "object" && v.name)
    .map(([value, v]) => {
      const langs = asList(v.langs)
      const price = v.price != null && v.currency ? `${v.price} ${v.currency}` : null
      const l = (lang) => [v.name?.[lang] ?? v.name?.en ?? value, langs.map((x) => LANG_NAME[x]?.[lang] ?? x).join(" + ") || null, price ? (lang === "ar" ? `${price} للطالب سنويًا` : `${price} per student per year`) : null].filter(Boolean).join(" · ")
      return { value, label: { en: l("en"), ar: l("ar") } }
    })
}
// A pack with `"lang": "en"` works in English: every client that reads `ar` gets the English text (the headers keep their
// ar keys for the other departments and the app chrome). The video department is one.
const englishOnly = (pack) => pack?.lang === "en"
const enQuestions = (r) => ({
  ...r,
  lang: "en",
  intro: r.intro ? { en: r.intro.en, ar: r.intro.en } : r.intro,
  questions: r.questions.map((x) => ({ ...x, q: { en: x.q.en, ar: x.q.en }, options: x.options.map((o) => ({ ...o, label: { en: o.label.en, ar: o.label.en } })) })),
})
export function questions(ctx, dept, id, input = {}) {
  const r = questionsRaw(ctx, dept, id, input)
  return englishOnly(loadPack(dept)) && !r.error ? enQuestions(r) : r
}
function questionsRaw(ctx, dept, id, input = {}) {
  const inputs = { repo: input.repo || "", login: input.login || (ctx.fixtures ? "" : process.env.KUN_LOGIN || savedLogin()), set: input.set || {}, project: input.project || "" }
  const { formulas } = loadFormulas(dept)
  const f = formulas.find((x) => x.id === id)
  if (!f) return { id, questions: [], error: `formula ${id}` }
  const slots = f.header.slots ?? {}
  inputs.set = expandSets(f, inputs.set)
  const r = makeResolver(ctx, f, inputs, loadState(ctx, dept, inputs))
  const marketRead = Object.values(slots).some((s) => slotRefs(s).has("market"))
  const names = Array.isArray(f.header.order) ? f.header.order : Object.keys(slots)
  const list = []
  for (const name of names) {
    const s = slots[name]
    if (!s || (inputs.set[name] !== undefined && inputs.set[name] !== "")) continue
    const kind = "choice" in s || Array.isArray(s.options) ? (name === "market" && marketRead ? "market" : "choice") : "ask" in s ? "ask" : null
    if (!kind) continue
    const q = s.q && s.q.en && s.q.ar ? { en: s.q.en, ar: s.q.ar } : kind === "ask" ? { en: humanise(String(s.ask)), ar: humanise(String(s.ask)) } : { en: `${humanise(name)}?`, ar: `${humanise(name)}؟` }
    let options = []
    let def = null
    if (kind === "market") options = marketOptions(ctx)
    else if (Array.isArray(s.options)) options = s.options.map((o) => ({ value: o.value, label: { en: o.label?.en ?? o.value, ar: o.label?.ar ?? o.value }, ...(o.sets ? { sets: o.sets } : {}) }))
    else if (kind === "choice") options = s.choice.map((v, i) => ({ value: v, label: { en: v, ar: asList(s.choice_ar)[i] ?? v } }))
    if (Array.isArray(s.options)) def = matchOption(s.options, (k) => { const t = slots[k]; return t?.default_by_repo?.[inputs.repo] ?? t?.default ?? t?.choice?.[0] })?.value ?? null
    else if (kind !== "ask") def = s.default_by_repo?.[inputs.repo] ?? s.default ?? s.choice[0]
    list.push({ slot: name, kind, q, options, default: def, current: r.get(name) })
  }
  const fillText = (t) => String(t).replace(/\{\{(\w+)\}\}/g, (_, n) => r.get(n) ?? `[unfilled: ${n}]`)
  const intro = f.header.intro ? { en: fillText(f.header.intro.en), ar: fillText(f.header.intro.ar) } : null
  return { id: f.id, intro, questions: list }
}

// ---- settings / compose / stage ------------------------------------------------------------------------
// The Video department's settings menu (departments/<dept>/settings.json) and its 14 stages (stages.json) as data,
// for the app. Zero tokens: the standard choices only, no model.
const deptJson = (dept, name) => readJson(path.join(DEPT_DIR, dept, name))
const uniq = (list) => [...new Set(list)]
const pad2 = (n) => String(n).padStart(2, "0")
const tabKeys = (doc) => uniq(asList(doc.tabs).flatMap((t) => asList(t.keys)))
// English-only pack: every `ar` mirrors `en`.
const bi = (pack, o) => (o == null ? null : englishOnly(pack) ? { en: o.en, ar: o.en } : { en: o.en, ar: o.ar ?? o.en })
const cdnRef = (film, rel) => `https://${CDN_HOST}/work/${film}/ref/${rel}`
// The locked spec of one stage: the film's own 00-plan folder, or the fixture's specs/ folder.
function specFile(ctx, proj, key) {
  const name = `${pad2(STAGE_KEYS.indexOf(key) + 1)}-${key}.spec.json`
  return ctx.fixtures ? path.join(ctx.fixtures, "specs", name) : path.join(proj.dir, "00-plan", name)
}
const readSpec = (ctx, proj, key) => (proj ? readJson(specFile(ctx, proj, key)) : null)
// A film made before the types catalogue may carry an alias (intro) of today's type (introduction).
const sameType = (category, type, dept) => {
  const al = deptJson(dept, "types.json")?.aliases ?? {}
  return (al[category] ?? category) === (al[type] ?? type)
}
const findOption = (choice, value) => asList(choice?.options).find((o) => o.value === value)
// An option may carry `repos: [...]`: it is offered, defaulted and accepted only for those repos (Video's audience:
// hogwarts has owners, teachers and parents; mkan has hosts and guests). No `repos`, or no repo picked, is no condition.
export const optionFits = (o, repo) => !Array.isArray(o?.repos) || !repo || o.repos.includes(repo)
export const optionsFor = (choice, repo) => asList(choice?.options).filter((o) => optionFits(o, repo))
// The choice's default for a repo: its `default` when that option fits, else the first option that does.
export const defaultFor = (choice, repo) => (findOption(choice, choice?.default) && optionFits(findOption(choice, choice?.default), repo) ? choice?.default : optionsFor(choice, repo)[0]?.value ?? choice?.default)

// The Kind group is generated: the brand's film types (departments/<dept>/types.json) first, then the static
// non-film options of settings.json (reel, script, versions). repo null = every type (the lint).
// A type lands on its own `formula`, else the file's top-level `formula`; it sets the slot named by the top-level
// `slot` (default film_type) to its id. The top-level `workflow` (video: film-line) is carried to compose. A department
// whose file has no `brands` offers every type to every repo.
export function typeOptions(types, repo) {
  const brand = repo === null ? null : types.repos?.[repo] ?? "hogwarts"
  const ids = brand === null || !types.brands ? Object.keys(types.types ?? {}) : asList(types.brands?.[brand])
  const slot = typeof types.slot === "string" && types.slot ? types.slot : "film_type"
  return uniq(ids).filter((id) => types.types?.[id]).map((id) => {
    const t = types.types[id]
    return { value: id, label: t.label, say: t.say, hint: t.hint, when: "new", formula: t.formula ?? types.formula ?? null, sets: { [slot]: id }, defaults: t.defaults, keywords: t.keywords ?? ["produce"], ...(types.workflow ? { workflow: types.workflow } : {}), ...(t.recipe ? { recipe: t.recipe } : {}) }
  })
}
function withTypes(doc, dept, repo) {
  const types = deptJson(dept, "types.json")
  if (!types || !doc.choices?.kind) return doc
  const kind = doc.choices.kind
  return { ...doc, choices: { ...doc.choices, kind: { ...kind, options: [...typeOptions(types, repo), ...asList(kind.options)] } } }
}

// ---- lanes: a department's types catalogue, shown to people as lanes --------------------------------
// `lanes --dept <d> [--repo r]`: the repo's lanes in order. A department with no types.json has none.
export function lanesOf(dept, repo) {
  const types = deptJson(dept, "types.json")
  if (!types) return []
  return typeOptions(types, repo ? repo : null).map((o) => {
    const t = types.types[o.value]
    return { id: o.value, label: t.label, say: t.say, hint: t.hint, subject: t.subject ?? null, formula: o.formula, slot: Object.keys(o.sets)[0], defaults: t.defaults ?? {}, recipe: t.recipe ?? null }
  })
}
const recipeSummary = (r) => (r ? [r.skip?.length ? `skip ${r.skip.join("+")}` : "", r.tools?.length ? `tools ${r.tools.join("+")}` : "", r.models ? `models ${Object.entries(r.models).map(([k, v]) => `${k}:${v}`).join("+")}` : "", r.effort ? `effort ${r.effort}` : "", r.gates?.length ? `gates ${r.gates.length}` : "", r.questions?.length ? `${r.questions.length} question${r.questions.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ") : "")
export const laneLine = (l) => [l.id.padEnd(16), (l.label?.en ?? "").padEnd(16), `"${l.say?.en ?? ""}"`, `→ ${l.formula ?? "no formula"}`, Object.keys(l.defaults).length ? Object.entries(l.defaults).map(([k, v]) => `${k}=${v}`).join(" ") : "", recipeSummary(l.recipe) ? `[${recipeSummary(l.recipe)}]` : ""].filter(Boolean).join("  ")

// ---- the "+" menu and the data class ---------------------------------------------------------------
// pack.plus = the rows of the "+" menu in the chat box, one of:
//   { kind: "attach", id: "image"|"video"|"audio"|"document"|"whatsapp"|"link" }      a file or link the person adds
//   { kind: "action", id: "<formula id>", label?: {en, ar}, icon?: "<lucide name>" }  starts a formula; label + icon default to its header
//   { kind: "source", id: "<a tab source of settings.json>", label: {en, ar}, icon? } opens a list the app fills (leads, issues...)
// No `plus` in the pack = the five default attach rows. pack.data and a formula header's `data`: "private" | "own"
// (absent = "own"); the formula's value wins over the pack's.
export const ATTACH_IDS = ["image", "video", "audio", "document", "whatsapp", "link"]
export const PLUS_KINDS = ["attach", "action", "source"]
export const DATA_CLASSES = ["private", "own"]
const DEFAULT_PLUS = ["image", "video", "audio", "document", "whatsapp"].map((id) => ({ kind: "attach", id }))
// Held to the data policy (departments/_shared/data-policy.json): while it is open, private reads as own.
export const dataOf = (pack, header) => classOf(header?.data ?? pack?.data ?? "own", DEPT_DIR)
// Pure: the rows the app draws, from a pack and its formulas ([{id, header}]).
export function plusRows(pack, formulas) {
  if (!Array.isArray(pack?.plus)) return DEFAULT_PLUS.map((r) => ({ ...r }))
  const byId = new Map(asList(formulas).map((f) => [f.id, f.header]))
  return pack.plus.filter((r) => r && typeof r === "object").map((r) => {
    if (r.kind === "attach") return { kind: "attach", id: r.id }
    if (r.kind === "action") {
      const h = byId.get(r.id)
      const label = bi(pack, r.label?.en ? r.label : h?.label)
      const icon = r.icon ?? h?.icon
      return { kind: "action", id: r.id, ...(label ? { label } : {}), ...(icon ? { icon } : {}) }
    }
    const label = bi(pack, r.label)
    return { kind: r.kind, id: r.id, ...(label ? { label } : {}), ...(r.icon ? { icon: r.icon } : {}) }
  })
}
export const plusOf = (dept) => plusRows(loadPack(dept), loadFormulas(dept).formulas)
// Pure lint of pack.plus and pack.data. info: { formulaIds: Set, sources: Set (the tab sources of settings.json) }
export function lintPackExtras(pack, info = {}) {
  const errs = []
  if (pack?.data !== undefined && !DATA_CLASSES.includes(pack.data)) errs.push(`pack.data must be one of ${DATA_CLASSES.join(", ")}`)
  if (pack?.plus === undefined) return errs
  if (!Array.isArray(pack.plus)) return [...errs, "pack.plus must be an array"]
  const seen = new Set()
  pack.plus.forEach((r, i) => {
    const at = (m) => errs.push(`pack.plus[${i}]: ${m}`)
    if (!r || typeof r !== "object" || Array.isArray(r)) return at("a row must be an object")
    if (!PLUS_KINDS.includes(r.kind)) return at(`kind "${r.kind}" must be one of ${PLUS_KINDS.join(", ")}`)
    if (typeof r.id !== "string" || !r.id) return at("id missing")
    if (r.kind === "attach" && !ATTACH_IDS.includes(r.id)) at(`attach id "${r.id}" must be one of ${ATTACH_IDS.join(", ")}`)
    if (r.kind === "action" && !info.formulaIds?.has(r.id)) at(`id ${r.id} is not a formula`)
    if (r.kind === "source" && !info.sources?.has(r.id)) at(`id ${r.id} is not a tab source of settings.json`)
    if (r.kind === "source" && !(typeof r.label?.en === "string" && r.label.en.trim())) at("a source row needs a label with en")
    if (r.kind === "action" && r.label !== undefined && !(typeof r.label?.en === "string" && r.label.en.trim())) at("label needs en")
    if (r.label?.ar !== undefined && typeof r.label.ar !== "string") at("label.ar must be a string")
    if (r.icon !== undefined && !(typeof r.icon === "string" && r.icon)) at("icon must be a lucide name")
    const key = `${r.kind}:${r.id}`
    if (seen.has(key)) at(`duplicate row ${key}`)
    seen.add(key)
  })
  return errs
}

// ---- tab conditions (`when`) and jobs -------------------------------------------------------------------
// A tab's `when` is { subs?: string[], repos?: string[], blocks?: "any" | string[] }; a missing list is no condition.
// The pick is { sub, repo, block }: an unknown sub or repo (nothing picked) is not filtered on, while `blocks` always
// needs a block (nothing picked = no block = the tab stays hidden).
export const defaultSubOf = (pack) => asList(pack?.subs).find((x) => x?.default === true)?.name ?? null
export function tabFits(when, pick = {}) {
  if (!when) return true
  if (Array.isArray(when.subs) && pick.sub && !when.subs.includes(pick.sub)) return false
  if (Array.isArray(when.repos) && pick.repo && !when.repos.includes(pick.repo)) return false
  if (when.blocks === "any" && !pick.block) return false
  if (Array.isArray(when.blocks) && !when.blocks.includes(pick.block)) return false
  return true
}
const whenOf = (t) => {
  if (!t.when || typeof t.when !== "object") return null
  const o = {}
  if (Array.isArray(t.when.subs)) o.subs = [...t.when.subs]
  if (Array.isArray(t.when.repos)) o.repos = [...t.when.repos]
  if (t.when.blocks === "any" || Array.isArray(t.when.blocks)) o.blocks = t.when.blocks === "any" ? "any" : [...t.when.blocks]
  return o
}
const jobsOf = (doc, L) => asList(doc.jobs).map((j) => ({ key: j.key, label: L(j.label), subs: Array.isArray(j.subs) ? [...j.subs] : null, repos: Array.isArray(j.repos) ? [...j.repos] : null, confirm: j.confirm ? L(j.confirm) : null }))
// The tabs a menu shows for one pick, in file order: those with no `when`, or whose `when` fits.
const fittingTabs = (doc, pack, input) => asList(doc.tabs).filter((t) => tabFits(t.when, { sub: input.sub || defaultSubOf(pack), repo: input.repo, block: input.block }))

export function settings(ctx, dept, input = {}) {
  const raw = deptJson(dept, "settings.json")
  if (!raw) return { error: "no settings", plus: plusOf(dept) }
  const doc = withTypes(raw, dept, input.repo)
  const pack = loadPack(dept) || {}
  const L = (o) => bi(pack, o)
  let proj = null
  if (input.project) {
    proj = loadState(ctx, dept, { repo: input.repo || "", set: {}, project: input.project }).project
    if (!proj) return { error: `unknown film ${input.project}` }
  }
  // A new film opens on its kind's own defaults. The app sends every choice on screen, touched or not, so a menu that
  // showed the general default (2:00) would order a music reel at 2:00 whatever its type says.
  const kindChoice = proj ? null : doc.choices?.kind
  const kindDefaults = (kindChoice && findOption(kindChoice, defaultFor(kindChoice, input.repo))?.defaults) || {}
  const starting = (key, choice) => {
    const o = kindDefaults[key] === undefined ? null : findOption(choice, String(kindDefaults[key]))
    return o && optionFits(o, input.repo) ? o.value : defaultFor(choice, input.repo)
  }
  const current = (key, choice) => readSpec(ctx, proj, choice.stage)?.decisions?.[key] ?? starting(key, choice)
  // --all: every tab with its `when`, and the jobs; otherwise only the tabs that fit, bare
  // `plain: true`: an app released before `--all` has no sub filter and asks without a sub; it keeps this tab whatever its `when.subs`
  const all = input.all === true
  const fits = fittingTabs(doc, pack, input)
  // `legacy: true`: a tab only for that same old app (no sub, no --all): in no other answer, never under --all, and
  // ignored when a sub is asked. The new app does not draw its source, so no sub of its own may show it.
  const shown = all ? asList(doc.tabs).filter((t) => t.legacy !== true) : asList(doc.tabs).filter((t) => (t.legacy === true ? !input.sub : fits.includes(t) || (t.plain === true && !input.sub)))
  // `opt: true`: a tab the installed app may not know how to draw: only for a caller that names its source in --sources
  const wanted = new Set(asList(input.sources))
  const tabs = shown.filter((t) => t.opt !== true || wanted.has(t.source)).map((t) => {
    const base = { id: t.id, label: L(t.label), ...(all ? { when: whenOf(t), ...(Array.isArray(t.within) ? { within: [...t.within] } : {}) } : {}) }
    if (!t.keys) return { ...base, source: t.source ?? null }
    // A choice tab may also draw a source (Sales' Task tab: the chips, then the school's CRM record field).
    return {
      ...base,
      ...(t.source ? { source: t.source } : {}),
      groups: t.keys.filter((k) => doc.choices?.[k]).map((k) => {
        const c = doc.choices[k]
        return {
          key: k,
          label: L(c.label),
          q: L(c.q),
          stage: c.stage,
          default: starting(k, c),
          current: current(k, c),
          // `hidden: true`: an option kept so a saved pick still composes, never offered as a card or chip
          options: optionsFor(c, input.repo).filter((o) => o.hidden !== true).map((o) => ({ value: o.value, label: L(o.label), say: L(o.say), hint: L(o.hint), when: o.when ?? null })),
        }
      }),
    }
  })
  // `open` names a tab; when that tab is not shown the first shown tab opens
  const open = doc.open == null ? null : tabs.some((t) => t.id === doc.open) ? doc.open : (tabs[0]?.id ?? null)
  return { dept, lang: englishOnly(pack) ? "en" : null, project: proj?.id ?? null, tabs, sentence: L(doc.sentence), open, ...(all ? { jobs: jobsOf(doc, L) } : {}), plus: plusOf(dept) }
}

// ---- plan: what a formula will do, as data. No model, no network ------------------------------------------
// The Machine app's Issues tab shows one issue and, under it, this plan: the steps, the tools, the workflow,
// the keywords. An issue made from the sprint file carries only the formula id, so everything here comes
// from the formula's header and its department pack. A header may name its own `steps`; without them the
// bullets of the filled Deliverable are the steps, never invented ones.
const stepText = (s) => (typeof s === "string" ? s : s?.en)
const deliverableSteps = (prompt) => {
  const at = prompt.search(/^## Deliverable\s*$/m)
  if (at < 0) return []
  const section = prompt.slice(at).split(/\r?\n/).slice(1)
  const end = section.findIndex((l) => /^## /.test(l))
  return (end < 0 ? section : section.slice(0, end))
    .filter((l) => /^- /.test(l))
    .map((l) => l.replace(/^- /, "").replace(/\[unfilled: (\w+)\]/g, "$1").trim())
    .filter(Boolean)
}
export function plan(ctx, dept, id, input = {}) {
  const pack = loadPack(dept)
  const f = pack ? loadFormulas(dept).formulas.find((x) => x.id === id) : null
  if (!f) return { error: `unknown formula ${id} in ${dept}` }
  const h = f.header
  const routeId = h.route ?? pack.defaultRoute
  const pr = asList(pack.routes).find((x) => x.id === routeId)
  // The lane's model and effort ride along, so a reader (Machine's Issues cards) can say how the work runs without engine.json.
  const lane = pr?.lane ? readJson(path.join(ROOT, ".claude", "engine.json"))?.lanes?.[pr.lane] : null
  const route = pr ? { id: pr.id, mode: pr.mode ?? null, lane: pr.lane ?? null, agent: pr.agent ?? null, model: lane?.model ?? null, effort: lane?.effort ?? null, label: bi(pack, { en: pr.label_en ?? pr.label?.en ?? pr.id, ar: pr.label_ar ?? pr.label?.ar }) } : null
  let steps
  let stepsFrom = "steps"
  if (Array.isArray(h.steps) && h.steps.length) steps = h.steps.map((s) => ({ text: stepText(s) }))
  else {
    stepsFrom = "deliverable"
    // the plan is of THIS formula, so a redirect to an open film's stage formula must not swap the body
    steps = deliverableSteps(fill(ctx, dept, id, { ...input, noRedirect: true }).prompt).map((text) => ({ text }))
  }
  const stagesDoc = deptJson(dept, "stages.json")
  const named = h.when?.stage ?? h.stage
  const picked = asList(stagesDoc?.stages).filter((s) => !named || s.key === named)
  const stages = picked.map((s) => ({ n: s.n, key: s.key, label: bi(pack, s.label), tool: s.tool ?? null, lane: s.lane ?? null, gate: s.gate ?? null }))
  const items = asList(pack.items)
  return {
    id: f.id,
    dept,
    label: bi(pack, h.label),
    intent: h.when?.intent ?? null,
    route,
    data: dataOf(pack, h),
    record: h.record ?? "none",
    gate: h.gate ?? null,
    steps,
    steps_from: stepsFrom,
    stages,
    agents: uniq([route?.agent, pack.lead, pack.guard].filter(Boolean)),
    skills: uniq([...asList(h.skills), ...items.filter((x) => typeof x === "string" && x.startsWith("skill:")).map((x) => x.slice(6))]),
    tools: uniq([...asList(h.tools), ...stages.map((s) => s.tool).filter(Boolean)]),
    keywords: { en: asList(h.triggers?.en).slice(0, 6), ar: asList(h.triggers?.ar).slice(0, 6) },
    workflow: h.workflow ?? null,
    items,
    repos: asList(pack.repos),
  }
}

export function compose(ctx, dept, input = {}) {
  const raw = deptJson(dept, "settings.json")
  if (!raw) return { error: "no settings" }
  const doc = withTypes(raw, dept, input.repo)
  const pack = loadPack(dept) || {}
  const choices = doc.choices ?? {}
  const given = input.set || {}
  const proj = input.project ? loadState(ctx, dept, { repo: input.repo || "", set: {}, project: input.project }).project : null
  if (input.project && !proj) return { error: `unknown film ${input.project}` }
  // With a film only `when: "film"` kinds are eligible and there is no default kind; without one, the new-film kinds.
  const eligible = (key, o) => optionFits(o, input.repo) && (key !== "kind" || (proj ? o.when === "film" : o.when !== "film"))
  const unknown = []
  const picks = {}
  const chosen = {}
  for (const [k, v] of Object.entries(given)) {
    const o = choices[k] ? asList(choices[k].options).find((x) => x.value === String(v) && eligible(k, x)) : null
    if (!o) unknown.push(`${k}=${v}`)
  }
  // Only a choice that is given, or sits on a tab that fits the pick (default sub, repo, block), counts. A department
  // whose tabs have no `when` counts every tab key, as before. Order stays the tabs' order, given extras after.
  // A default of a conditional tab (one with a `when`) counts only while the caller gave nothing: a lane's pick next to a
  // picked block must not drag the pitch in by its default.
  // Only a tab conditioned on a block is a default that must wait for an empty pick (Sales' Pitch); a tab conditioned on
  // the sub or the repo (Marketing's Post and New) always counts when it fits. An app that asks without a sub (see `plain`
  // in settings) also composes the plain tabs it was shown.
  const tabList = asList(doc.tabs)
  const fits = tabList
    .filter((t) => fittingTabs(doc, pack, input).includes(t) || (t.plain === true && !input.sub))
    .filter((t) => !t.when?.blocks || !Object.keys(given).length)
  const counted = uniq([...fits.flatMap((t) => asList(t.keys)), ...Object.keys(given)].filter((k) => choices[k]))
  const keyOrder = [...tabKeys(doc).filter((k) => counted.includes(k)), ...counted.filter((k) => !tabKeys(doc).includes(k))]
  for (const k of keyOrder) {
    const c = choices[k]
    if (!c) continue
    const asked = given[k] === undefined ? null : asList(c.options).find((x) => x.value === String(given[k]) && eligible(k, x))
    const o = asked ?? (k === "kind" && proj ? null : findOption(c, defaultFor(c, input.repo)))
    if (o) {
      picks[k] = o.value
      chosen[k] = o
    }
  }
  const kindOpt = chosen.kind ?? null
  // the first picked option that names a formula decides it (Kind for Video; any tab in a department without a Kind)
  // a picked one the caller gave decides before one that only came from a default
  const formulaOpt = Object.entries(chosen).find(([k, o]) => given[k] !== undefined && o.formula)?.[1] ?? Object.values(chosen).find((o) => o.formula) ?? null
  // a picked film type also applies its defaults, unless the person picked that setting explicitly
  for (const [k, v] of Object.entries(kindOpt?.defaults ?? {})) {
    if (given[k] !== undefined || !choices[k]) continue
    const o = asList(choices[k].options).find((x) => x.value === String(v) && optionFits(x, input.repo))
    if (o) {
      picks[k] = o.value
      chosen[k] = o
    }
  }
  const set = {}
  for (const o of Object.values(chosen)) for (const [k, v] of Object.entries(o.sets ?? {})) set[k] = String(v)
  const lineKeys = asList(doc.line?.keys).filter((k) => chosen[k])
  if (doc.line?.slot && lineKeys.length) set[doc.line.slot] = lineKeys.map((k) => chosen[k].line ?? `${k} ${chosen[k].value}`).join(" · ")
  if (proj) set.project = proj.id
  const formula = formulaOpt?.formula ?? null
  // `new` starts a new film; a department with no ledger has none
  if (formula && !proj && ledgerOf(pack).adapter === "produce") set.new = "1"
  const sentence = {}
  for (const lang of ["en", "ar"]) {
    const tpl = (englishOnly(pack) ? doc.sentence?.en : doc.sentence?.[lang]) ?? ""
    const say = (k) => (chosen[k] ? (englishOnly(pack) ? chosen[k].say?.en : chosen[k].say?.[lang]) ?? chosen[k].say?.en ?? "" : "")
    // an Arabic sentence may join its clauses with the Arabic comma instead of the dot
    const sep = lang === "ar" && tpl.includes("، ") ? "، " : " · "
    sentence[lang] = tpl
      .split(sep)
      .map((seg) => {
        const holes = [...seg.matchAll(/\{(\w+)\}/g)].map((m) => m[1])
        if (holes.length && holes.every((h) => !say(h))) return ""
        return seg.replace(/\{(\w+)\}/g, (_, h) => say(h)).replace(/\s+/g, " ").trim()
      })
      .filter(Boolean)
      .join(sep)
  }
  const hdr = formula ? loadFormulas(dept).formulas.find((x) => x.id === formula)?.header : null
  const picked = Object.values(chosen)
  const missing = formula ? fill(ctx, dept, formula, { repo: input.repo, login: input.login, set, project: proj?.id ?? "" }).missing : []
  return {
    formula,
    route: hdr?.route ?? null,
    record: hdr ? hdr.record ?? "none" : null,
    picks,
    set,
    sentence,
    keywords: uniq(picked.flatMap((o) => asList(o.keywords))),
    tools: uniq(picked.flatMap((o) => asList(o.tools))),
    workflow: formulaOpt?.workflow ?? kindOpt?.workflow ?? null,
    missing,
    unknown,
  }
}

export function stage(ctx, dept, key, input = {}) {
  const st = deptJson(dept, "stages.json")
  const doc = deptJson(dept, "settings.json")
  if (!st || !doc) return { error: "no stages" }
  const def = asList(st.stages).find((x) => x.key === key)
  if (!def) return { error: `unknown stage ${key}` }
  if (!input.project) return { error: "stage needs --project <film>" }
  const pack = loadPack(dept) || {}
  const L = (o) => bi(pack, o)
  const proj = loadState(ctx, dept, { repo: input.repo || "", set: {}, project: input.project }).project
  if (!proj) return { error: `unknown film ${input.project}` }
  const specPath = specFile(ctx, proj, key)
  const spec = readJson(specPath)
  const lock = proj.locks?.[key] ?? null
  const decisions = spec?.decisions ?? {}
  const current = {}
  const questions = []
  const summary = []
  const tabOf = (k) => asList(doc.tabs).find((t) => asList(t.keys).includes(k))
  for (const k of asList(def.owns)) {
    const c = doc.choices?.[k]
    if (!c) continue
    const cur = decisions[k] ?? defaultFor(c, input.repo)
    current[k] = cur
    const opts = optionsFor(c, input.repo)
    const shown = findOption(c, cur)
    const label = shown ? L(shown.label).en : String(cur)
    if (opts.length >= 2 && opts.length <= 4) {
      const first = shown ? [shown] : [{ value: cur, label: { en: String(cur) } }]
      const rest = opts.filter((o) => o.value !== cur)
      questions.push({
        key: k,
        question: L(c.q).en,
        header: L(c.label).en.slice(0, 12),
        multiSelect: false,
        // The wizard takes 4 options at most: a typed value that is not an option still comes first.
        options: [...first, ...rest].slice(0, 4).map((o) => ({ value: o.value, label: L(o.label).en, description: L(o.hint)?.en ?? "" })),
      })
      summary.push(`${L(c.label).en}: ${label}`)
    } else summary.push(`${L(c.label).en}: ${label} (change it in the ${tabOf(k) ? L(tabOf(k).label).en : "settings"} tab)`)
  }
  const toolId = spec?.tool ?? def.tool
  const tool = st.tools?.[toolId]
  const toolLabel = tool?.label ?? toolId
  summary.push(`Tool: ${toolLabel}`)
  const file = def.file && !String(def.file).startsWith("(") ? def.file : null
  if (file) summary.push(`Output: ${file}`)
  const nn = pad2(def.n)
  return {
    film: proj.id,
    stage: key,
    n: def.n,
    group: def.group,
    label: L(def.label),
    ask: def.ask,
    gate: def.gate ?? null,
    done: proj.stages?.[key]?.status === "done",
    locked: !!lock,
    lock,
    current,
    tool: toolId,
    tool_label: toolLabel,
    lane: spec?.lane ?? def.lane,
    summary,
    questions,
    spec: fs.existsSync(specPath) ? specPath : null,
    spec_url: fs.existsSync(specPath) ? cdnRef(proj.id, `00-plan/${nn}-${key}.spec.json`) : null,
    file,
    // 08-render is never mirrored (masters ship to the video tier), so the render master has no work/ link
    file_url: file && !file.startsWith("08-render/") ? cdnRef(proj.id, file) : null,
  }
}

// Pure checks over the two data files. ctxInfo carries what they are checked against, so tests can pass small docs.
//   lintSettings: { formulas: [{id, header}], vocab: Set, skills: Set, tools: Set|null, hasStages?: false when the department has no stages.json }
//   lintStages:   { settings, lanes: Set, formulaIds: Set }
// A tab's `when`: subs and repos are lists of known names (the pack's), blocks is "any" or a list of block names.
export function lintWhen(when, info, e) {
  if (!when || typeof when !== "object" || Array.isArray(when)) return e("must be an object or null")
  for (const k of Object.keys(when)) if (!["subs", "repos", "blocks"].includes(k)) e(`"${k}" is not a condition (subs, repos, blocks)`)
  const list = (k, known, what) => {
    if (when[k] === undefined) return
    if (!Array.isArray(when[k]) || !when[k].length || when[k].some((x) => typeof x !== "string" || !x.trim())) return e(`${k} must be a non-empty list of names`)
    if (known) for (const x of when[k]) if (!known.has(x)) e(`${k}: "${x}" is not a ${what} of the pack (${[...known].join(", ") || "none"})`)
  }
  list("subs", info.subs, "sub-department")
  list("repos", info.repos, "repo")
  if (when.blocks !== undefined && when.blocks !== "any") {
    if (!Array.isArray(when.blocks) || !when.blocks.length || when.blocks.some((x) => typeof x !== "string" || !x.trim())) e('blocks must be "any" or a non-empty list of block names')
  }
}
// The `jobs` list: a label in en + ar, a unique key that is a job of engine.json or a hermes: job, subs/repos null or
// known names, confirm null or {en, ar}. info.jobKeys null = engine.json unreadable: the key is then only a string.
export function lintJobs(jobs, info, e) {
  if (jobs === undefined) return
  if (!Array.isArray(jobs)) return e("jobs must be an array")
  const bil = (o) => o && typeof o.en === "string" && o.en.trim() && typeof o.ar === "string" && o.ar.trim()
  const seen = new Set()
  jobs.forEach((j, i) => {
    const at = (m) => e(`jobs[${i}]${typeof j?.key === "string" ? ` ${j.key}` : ""}: ${m}`)
    if (!j || typeof j !== "object" || Array.isArray(j)) return at("a job must be an object")
    if (typeof j.key !== "string" || !j.key.trim()) return at("key missing")
    if (seen.has(j.key)) at("duplicate key")
    seen.add(j.key)
    if (!bil(j.label)) at("label needs en and ar")
    if (!j.key.startsWith("hermes:") && !j.key.startsWith("gh:") && info.jobKeys && !info.jobKeys.has(j.key)) at("key is no job of engine.json (and not a hermes: or gh: job)")
    for (const [k, known, what] of [["subs", info.subs, "sub-department"], ["repos", info.repos, "repo"]]) {
      if (j[k] === undefined || j[k] === null) continue
      if (!Array.isArray(j[k]) || !j[k].length || j[k].some((x) => typeof x !== "string")) at(`${k} must be null or a non-empty list`)
      else if (known) for (const x of j[k]) if (!known.has(x)) at(`${k}: "${x}" is not a ${what} of the pack`)
    }
    if (j.confirm !== undefined && j.confirm !== null && !bil(j.confirm)) at("confirm must be null or {en, ar}")
  })
}
export function lintSettings(doc, ctxInfo = {}) {
  const errors = []
  const e = (m) => errors.push(`settings.json: ${m}`)
  const choices = doc?.choices ?? {}
  const keys = Object.keys(choices)
  const formulas = asList(ctxInfo.formulas)
  const byId = new Map(formulas.map((f) => [f.id, f]))
  const slotNames = new Set(formulas.flatMap((f) => Object.keys(f.header?.slots ?? {})))
  const bil = (o) => o && typeof o.en === "string" && o.en && typeof o.ar === "string" && o.ar
  if (new RegExp("fa" + "ble", "i").test(JSON.stringify(doc ?? {}))) e("never name the escalate model")
  // `open` is the tab the menu shows first; it has to be one of the tabs
  if (doc?.open !== undefined && !asList(doc.tabs).some((t) => t.id === doc.open)) e(`open "${doc.open}" is not a tab id`)
  for (const t of asList(doc?.tabs)) {
    if (!t.id) e("a tab has no id")
    if (!bil(t.label)) e(`tab ${t.id}: label needs en and ar`)
    if (!t.keys && !t.source) e(`tab ${t.id}: needs keys or source`)
    if (t.source !== undefined && !/^[a-z][a-z0-9-]*$/.test(String(t.source))) e(`tab ${t.id}: source "${t.source}" must be a lowercase id`)
    for (const k of asList(t.keys)) if (!choices[k]) e(`tab ${t.id}: key "${k}" is not a choice`)
    if (t.legacy !== undefined && t.legacy !== true) e(`tab ${t.id}: legacy must be true`)
    if (t.legacy === true && (t.when || t.keys || t.plain)) e(`tab ${t.id}: a legacy tab has no when, keys or plain`)
    // `within`: the app draws this tab inside the first of these that is on screen; one level deep
    if (t.within !== undefined) {
      const hosts = asList(t.within)
      if (!Array.isArray(t.within) || !hosts.length) e(`tab ${t.id}: within must be a list of tab ids`)
      if (!t.source || t.keys) e(`tab ${t.id}: only a source tab may sit within another`)
      for (const h of hosts) {
        const host = asList(doc.tabs).find((x) => x.id === h)
        if (!host || host === t) e(`tab ${t.id}: within "${h}" is no other tab`)
        else if (host.within !== undefined) e(`tab ${t.id}: within "${h}", which sits within another tab itself`)
      }
    }
    if (t.when !== undefined && t.when !== null) lintWhen(t.when, ctxInfo, (m) => e(`tab ${t.id}: when ${m}`))
    // a department that lists its sources (info.sources) may name no other: the app draws only the ones it knows
    if (ctxInfo.sources && t.source && !ctxInfo.sources.has(t.source)) e(`tab ${t.id}: source "${t.source}" is not one of ${[...ctxInfo.sources].join(", ")}`)
  }
  {
    const ids = asList(doc?.tabs).map((t) => t.id)
    for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) e(`tab ${id}: duplicate tab id`)
  }
  lintJobs(doc?.jobs, ctxInfo, e)
  // the line (the `settings` slot phrase) belongs to a production formula; a department without one may leave it out
  if (doc?.line !== undefined && typeof doc.line?.slot !== "string") e("line.slot must be a string")
  for (const k of asList(doc?.line?.keys)) if (!choices[k]) e(`line.keys: "${k}" is not a choice`)
  for (const m of String(doc?.sentence?.en ?? "").matchAll(/\{(\w+)\}/g)) if (!choices[m[1]]) e(`sentence.en: {${m[1]}} is not a choice`)
  for (const k of keys) {
    const c = choices[k]
    const at = (m) => e(`choice ${k}: ${m}`)
    if (!bil(c.label)) at("label needs en and ar")
    if (!bil(c.q)) at("q needs en and ar")
    // without stages.json a choice owns no stage: `stage` is optional, and an error when given
    if (ctxInfo.hasStages === false) {
      if (c.stage !== undefined) at(`stage "${c.stage}" but the department has no stages.json`)
    } else if (!STAGE_KEYS.includes(c.stage)) at(`stage "${c.stage}" is not one of the 14 stages`)
    const opts = asList(c.options)
    if (!opts.length) at("no options")
    if (!opts.some((o) => o.value === c.default)) at(`default "${c.default}" is not an option value`)
    // when options are limited by repo, every repo of the pack keeps at least one
    if (opts.some((o) => o.repos !== undefined) && ctxInfo.repos) for (const repo of ctxInfo.repos) if (!optionsFor(c, repo).length) at(`no option fits repo ${repo}`)
    const seen = new Set()
    for (const o of opts) {
      const oa = (m) => e(`choice ${k}.${o.value}: ${m}`)
      if (seen.has(o.value)) oa("duplicate value")
      seen.add(o.value)
      if (!bil(o.label)) oa("label needs en and ar")
      if (!bil(o.say)) oa("say needs en and ar")
      if (o.when !== undefined && !["new", "film"].includes(o.when)) oa('when must be "new" or "film"')
      if (o.repos !== undefined) {
        if (!Array.isArray(o.repos) || !o.repos.length || o.repos.some((x) => typeof x !== "string" || !x.trim())) oa("repos must be a non-empty list of repo names")
        else if (ctxInfo.repos) for (const x of o.repos) if (!ctxInfo.repos.has(x)) oa(`repos: "${x}" is not a repo of the pack (${[...ctxInfo.repos].join(", ")})`)
      }
      if (o.hidden !== undefined && o.hidden !== true) oa("hidden must be true")
      if (o.hidden === true && o.value === c.default) oa("the default cannot be hidden")
      if (o.formula !== undefined) {
        const f = byId.get(o.formula)
        if (!f) oa(`formula ${o.formula} is not a formula of this department`)
        else {
          const phrases = asList(f.header?.triggers?.en).map((x) => String(x).toLowerCase())
          const say = String(o.say?.en ?? "").toLowerCase()
          if (!phrases.some((p) => say.includes(p))) oa(`say.en must contain a trigger of ${o.formula} (${phrases.join(" | ")})`)
        }
      }
      for (const sk of Object.keys(o.sets ?? {})) if (sk !== "new" && !slotNames.has(sk)) oa(`sets "${sk}" is no formula's slot`)
      if (ctxInfo.vocab || ctxInfo.skills) for (const kw of asList(o.keywords)) if (!ctxInfo.vocab?.has(kw) && !ctxInfo.skills?.has(kw)) oa(`keyword "${kw}" is neither a spell nor a skill`)
      if (ctxInfo.tools) for (const tl of asList(o.tools)) if (!ctxInfo.tools.has(tl)) oa(`tool "${tl}" is not in stages.json tools`)
    }
  }
  return errors
}

// ---- the stage table's copy inside produce.mjs -------------------------------------------------------------------------
// departments/video/stages.json is the one stage table and produce.mjs reads it. produce.mjs also carries a copy of each
// stage's key and deliverable, for a machine where the department data is not found. The copy sits between two marker
// lines; `lint` fails when it differs from stages.json and `lint --write` rewrites it.
const PRODUCE_MJS = path.join(ROOT, ".claude", "skills", "produce", "scripts", "produce.mjs")
const FALLBACK_START = "// stages:fallback:start"
const FALLBACK_END = "// stages:fallback:end"
export const fallbackBlock = (stages) =>
  ["const STAGES_FALLBACK = [", ...asList(stages).map((x) => `  [${JSON.stringify(x.key)}, ${JSON.stringify(typeof x.file === "string" ? x.file : null)}],`), "]"].join("\n")
// { same, text } — text is the file with the copy as stages.json has it; { error } when the markers are not there
export function fallbackDrift(text, stages) {
  const from = text.indexOf(FALLBACK_START)
  const to = text.indexOf(FALLBACK_END)
  if (from < 0 || to < from) return { error: "produce.mjs has no stages:fallback block" }
  const want = `${FALLBACK_START}\n${fallbackBlock(stages)}\n`
  return { same: text.slice(from, to) === want, text: text.slice(0, from) + want + text.slice(to) }
}
// lint's side of it: the errors, and with write the file is brought back in step first
function lintFallback(stagesDoc, write = false) {
  if (!fs.existsSync(PRODUCE_MJS)) return []
  const r = fallbackDrift(fs.readFileSync(PRODUCE_MJS, "utf8"), stagesDoc?.stages)
  if (r.error) return [r.error]
  if (r.same) return []
  if (!write) return ["produce.mjs: its copy of the stage table differs from stages.json — run `node .claude/scripts/station.mjs lint --write`"]
  fs.writeFileSync(PRODUCE_MJS, r.text)
  console.log("station lint (video): produce.mjs stage copy rewritten from stages.json")
  return []
}

export function lintStages(doc, ctxInfo = {}) {
  const errors = []
  const e = (m) => errors.push(`stages.json: ${m}`)
  const stages = asList(doc?.stages)
  const tools = doc?.tools ?? {}
  const choices = ctxInfo.settings?.choices ?? {}
  if (new RegExp("fa" + "ble", "i").test(JSON.stringify(doc ?? {}))) e("never name the escalate model")
  if (stages.map((s) => s.key).join("|") !== STAGE_KEYS.join("|")) e(`stage keys must be ${STAGE_KEYS.join(", ")} in that order`)
  const laneOk = (lane) => (ctxInfo.lanes ? ctxInfo.lanes.has(lane) : true) && lane !== "escalate"
  stages.forEach((s, i) => {
    const at = (m) => e(`stage ${s.key}: ${m}`)
    if (s.n !== i + 1) at(`n must be ${i + 1}`)
    if (!["script", "agent"].includes(s.ask)) at('ask must be "script" or "agent"')
    if (s.gate !== null && !GATES.includes(s.gate)) at(`gate must be null or one of ${GATES.join(", ")}`)
    if (!laneOk(s.lane)) at(`lane "${s.lane}" is not a usable lane (a key of engine.json lanes, never escalate)`)
    if (!tools[s.tool]) at(`tool "${s.tool}" is not in tools`)
    for (const id of Object.values(s.pieces ?? {}).flat()) if (!tools[id]) at(`pieces: "${id}" is not in tools`)
    if (ctxInfo.subs?.size) {
      if (!s.sub) at("needs a sub (the sub-department of pack.json that works it)")
      else if (!ctxInfo.subs.has(s.sub)) at(`sub "${s.sub}" is not a sub of pack.json`)
      // the stage's own formula lives under the same sub, or the app cannot tell which sub a stage word means
      else if (ctxInfo.formulaHome?.[`${ctxInfo.dept}.stage.${s.key}`] && ctxInfo.formulaHome[`${ctxInfo.dept}.stage.${s.key}`] !== s.sub) at(`sub "${s.sub}", but its formula ${ctxInfo.dept}.stage.${s.key} is listed under the sub "${ctxInfo.formulaHome[`${ctxInfo.dept}.stage.${s.key}`]}" in pack.json`)
    }
    for (const k of asList(s.owns)) {
      if (!choices[k]) at(`owns "${k}", which is no choice in settings.json`)
      else if (choices[k].stage !== s.key) at(`owns "${k}", but that choice belongs to stage ${choices[k].stage}`)
    }
  })
  if (ctxInfo.subs?.size) for (const n of ctxInfo.subs) if (!stages.some((s) => s.sub === n)) e(`sub "${n}" owns no stage`)
  // a sub's keyword that names a stage ("visual stage", «مرحلة المرئيات») sits under the sub that owns the stage
  for (const [n, words] of Object.entries(ctxInfo.subWords ?? {}))
    for (const st of stages) {
      const names = [`${st.key} stage`, `${String(st.label?.en ?? "").toLowerCase()} stage`, `مرحلة ${st.label?.ar ?? ""}`]
      if (st.sub && st.sub !== n && words.some((w) => names.includes(String(w).toLowerCase()))) e(`sub "${n}" has a keyword that names stage ${st.key}, which belongs to the sub "${st.sub}"`)
    }
  for (const [k, c] of Object.entries(choices)) {
    const owner = stages.find((s) => s.key === c.stage)
    if (owner && !asList(owner.owns).includes(k)) e(`choice ${k} says stage ${c.stage}, which does not own it`)
  }
  for (const [id, tl] of Object.entries(tools)) {
    if (!laneOk(tl.lane)) e(`tool ${id}: lane "${tl.lane}" is not a usable lane (a key of engine.json lanes, never escalate)`)
    if (tl.order !== undefined && ctxInfo.formulaIds && !ctxInfo.formulaIds.has(tl.order)) e(`tool ${id}: order ${tl.order} is not a formula`)
    if (tl.staged !== undefined) e(`tool ${id}: "staged" is retired, use "paid": true`)
    if (tl.paid === true) {
      if (!tl.price) e(`tool ${id}: a paid tool needs a price`)
      if (!tl.setup?.signup || !/^https:\/\//.test(tl.setup.signup)) e(`tool ${id}: a paid tool needs setup.signup (an https URL)`)
    }
  }
  return errors
}
// toolkit.json: `stages.json -> tools` is the one table of what a stage can use; the toolkit says, per repo or tool entry, where it
// stands. `used` names the tool ids of stages.json that run it, `staged` is wanted but not wired (no spend until a /decide), `reference`
// is kept to read. Other kinds (talk, doc, keyword, formula, prompt, metric, workflow, person) are not tools and carry no state.
export const TOOL_STATES = ["used", "staged", "reference"]
export const TOOL_KINDS = ["repo", "tool"]
export function lintToolkit(doc, ctxInfo = {}) {
  const errors = []
  const tools = new Set(Object.keys(ctxInfo.stages?.tools ?? {}))
  const seen = new Set()
  for (const it of asList(doc?.items)) {
    const at = (m) => errors.push(`toolkit.json: ${it?.id ?? "(no id)"}: ${m}`)
    if (seen.has(it?.id)) at("id is repeated")
    seen.add(it?.id)
    if (!TOOL_KINDS.includes(it?.kind)) {
      if (it?.state !== undefined) at(`a ${it?.kind} is not a tool and carries no state`)
      continue
    }
    if (!TOOL_STATES.includes(it.state)) {
      at(`state must be one of ${TOOL_STATES.join(", ")}`)
      continue
    }
    const named = asList(it.tools)
    if (it.state === "used" && !named.length) at("state used must name the stages.json tool id(s) that run it (tools)")
    for (const id of named) if (!tools.has(id)) at(`tools: "${id}" is not in stages.json tools`)
    if (/remotion|saas-promo/i.test(`${it.id} ${it.title}`)) at("Remotion and saas-promo-video are banned; say so on the docs page, not in the toolkit")
    if (/after.?effects|premiere/i.test(`${it.id} ${it.title}`)) at("Adobe After Effects and Premiere are not on the line (FilmCraft replaced them)")
  }
  return errors
}
// types.json: the department's lanes. Every brand type exists, labels and sentences in en + ar, the sentence lands on the
// type's formula (its own `formula`, else the top-level one), defaults are option values of settings.json choices, the recipe
// names real stages, tools and model lanes, aliases point at types.
//   ctxInfo: { formulas: [{id, header}], settings, stages (stages.json doc or null), lanes (Set of engine.json lane names),
//              skills (Set), agents (Set) }
export const RECIPE_EFFORTS = ["low", "medium", "high"]
export const MAX_LANE_QUESTIONS = 3
export function lintTypes(doc, ctxInfo = {}) {
  const errors = []
  const e = (m) => errors.push(`types.json: ${m}`)
  const bil = (o) => o && typeof o.en === "string" && o.en && typeof o.ar === "string" && o.ar
  const types = doc?.types ?? {}
  if (new RegExp("fa" + "ble", "i").test(JSON.stringify(doc ?? {}))) e("never name the escalate model")
  const haveFormulas = Array.isArray(ctxInfo.formulas)
  const choices = ctxInfo.settings?.choices ?? {}
  const stageKeys = ctxInfo.stages ? new Set(asList(ctxInfo.stages.stages).map((x) => x.key)) : null
  const stageTools = ctxInfo.stages ? new Set(Object.keys(ctxInfo.stages.tools ?? {})) : null
  const slot = doc?.slot ?? "film_type"
  if (typeof slot !== "string" || !/^\w+$/.test(slot)) e("slot must be a slot name (letters, digits, underscore)")
  if (doc?.formula !== undefined && typeof doc.formula !== "string") e("formula must be a formula id")
  for (const [b, ids] of Object.entries(doc?.brands ?? {})) for (const id of asList(ids)) if (!types[id]) e(`brands.${b}: "${id}" is not a type`)
  for (const [id, t] of Object.entries(types)) {
    const at = (m) => e(`type ${id}: ${m}`)
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) at("the id must be lowercase a-z, 0-9 and hyphens")
    for (const k of ["label", "say", "hint"]) if (!bil(t[k])) at(`${k} needs en and ar`)
    if (doc?.purposes && !Object.keys(doc.purposes).filter((k) => !k.startsWith("$")).includes(t.purpose)) at(`purpose "${t.purpose}" is not a key of purposes`)
    const fid = t.formula ?? doc?.formula
    if (!fid) at("no formula: set `formula` on the type or at the top of the file")
    else if (haveFormulas) {
      const f = ctxInfo.formulas.find((x) => x.id === fid)
      if (!f) at(`formula ${fid} is not a formula of this department`)
      else {
        const phrases = asList(f.header?.triggers?.en).map((x) => String(x).toLowerCase())
        if (!phrases.some((p) => String(t.say?.en ?? "").toLowerCase().includes(p))) at(`say.en must contain a trigger of ${fid} (${phrases.join(" | ")})`)
        if (!f.header?.slots?.[slot]) at(`formula ${fid} has no slot "${slot}" for the type to set`)
      }
    }
    if (typeof t.subject?.default !== "string" || typeof t.subject?.hint !== "string") at("subject needs default and hint")
    if (t.defaults !== undefined && (!t.defaults || typeof t.defaults !== "object" || Array.isArray(t.defaults))) at("defaults must be an object")
    else if (ctxInfo.settings) {
      for (const [k, v] of Object.entries(t.defaults ?? {})) {
        if (k === "kind" || !choices[k]) at(`defaults.${k} is not a choice of settings.json`)
        else if (Array.isArray(choices[k].options) && !choices[k].options.some((o) => o.value === v)) at(`defaults.${k} "${v}" is not an option of settings.json`)
      }
    }
    const r = t.recipe
    if (r === undefined) continue
    if (!r || typeof r !== "object" || Array.isArray(r)) {
      at("recipe must be an object")
      continue
    }
    const ra = (m) => at(`recipe.${m}`)
    for (const k of Object.keys(r)) if (!["skip", "tools", "models", "effort", "gates", "questions"].includes(k)) ra(`${k} is not a recipe field (skip, tools, models, effort, gates, questions)`)
    if (r.skip !== undefined) {
      if (!Array.isArray(r.skip)) ra("skip must be a list of stage keys")
      else if (!stageKeys) { if (r.skip.length) ra("skip needs the department's stages.json") }
      else for (const k of r.skip) if (!stageKeys.has(k)) ra(`skip: "${k}" is not a stage of stages.json`)
    }
    if (r.tools !== undefined) {
      if (!Array.isArray(r.tools) || r.tools.some((x) => typeof x !== "string")) ra("tools must be a list of ids")
      else for (const x of r.tools) {
        if (stageTools) { if (!stageTools.has(x)) ra(`tools: "${x}" is not in stages.json tools`) }
        else if (!ctxInfo.skills?.has(x) && !ctxInfo.agents?.has(x)) ra(`tools: "${x}" is neither a skill nor an agent`)
      }
    }
    if (r.models !== undefined) {
      if (!r.models || typeof r.models !== "object" || Array.isArray(r.models)) ra("models must map a stage or step name to a model lane")
      else for (const [k, lane] of Object.entries(r.models)) {
        if (!ctxInfo.lanes?.has(lane) || lane === "escalate") ra(`models.${k}: "${lane}" is not a usable lane (a key of engine.json lanes, never escalate)`)
      }
    }
    if (r.effort !== undefined && !RECIPE_EFFORTS.includes(r.effort)) ra(`effort must be one of ${RECIPE_EFFORTS.join(", ")}`)
    if (r.gates !== undefined && (!Array.isArray(r.gates) || r.gates.some((x) => typeof x !== "string" || !x.trim()))) ra("gates must be a list of non-empty strings")
    if (r.questions !== undefined) {
      if (!Array.isArray(r.questions)) ra("questions must be a list")
      else {
        if (r.questions.length > MAX_LANE_QUESTIONS) ra(`questions: at most ${MAX_LANE_QUESTIONS}, found ${r.questions.length}`)
        const ids = new Set()
        r.questions.forEach((q, i) => {
          const qa = (m) => ra(`questions[${i}]: ${m}`)
          if (!q || typeof q.id !== "string" || !q.id.trim()) return qa("id missing")
          if (ids.has(q.id)) qa(`duplicate id "${q.id}"`)
          ids.add(q.id)
          if (!bil(q.q)) qa("q needs en and ar")
          const opts = asList(q.options)
          if (opts.length < 2) qa("needs at least 2 options")
          if (opts.length > 4) qa("at most 4 options")
          const vals = new Set()
          for (const o of opts) {
            if (!o || typeof o.value !== "string" || !o.value) qa("every option needs a string value")
            else if (vals.has(o.value)) qa(`duplicate option value "${o.value}"`)
            else vals.add(o.value)
            if (!bil(o?.label)) qa(`option "${o?.value}" label needs en and ar`)
          }
          if (!vals.has(q.default)) qa(`default "${q.default}" is not one of its options`)
        })
      }
    }
  }
  for (const [brand, ids] of Object.entries(doc?.brands ?? {})) for (const id of asList(ids)) if (!types[id]) e(`brand ${brand}: type "${id}" is not defined in types`)
  for (const [a, to] of Object.entries(doc?.aliases ?? {})) if (!types[to]) e(`alias ${a} points at "${to}", which is no type`)
  for (const [repo, brand] of Object.entries(doc?.repos ?? {})) if (!doc.brands?.[brand]) e(`repo ${repo} maps to brand "${brand}", which has no type list`)
  return errors
}
// The tab sources a department's menu may name (the app's gear draws these; any other would be a typo). Video's:
// the film ledger, the line as a map, the queue, the toolkit's readiness, and the team's jobs.
export const TAB_SOURCES = { video: ["ledger", "network", "video-queue", "video-tools", "team-jobs"] }
function lintData(dept, opts = {}) {
  const errors = []
  const sFile = path.join(DEPT_DIR, dept, "settings.json")
  const tFile = path.join(DEPT_DIR, dept, "stages.json")
  const yFile = path.join(DEPT_DIR, dept, "types.json")
  const hasS = fs.existsSync(sFile)
  const hasT = fs.existsSync(tFile)
  const hasY = fs.existsSync(yFile)
  if (!hasS && !hasT && !hasY) return errors
  const settingsDoc = hasS ? readJson(sFile) : null
  const stagesDoc = hasT ? readJson(tFile) : null
  if (hasS && !settingsDoc) errors.push("settings.json is not valid JSON")
  if (hasT && !stagesDoc) errors.push("stages.json is not valid JSON")
  const { formulas } = loadFormulas(dept)
  const vocab = new Set(asList(readJson(path.join(ROOT, ".claude", "vocabulary.json"))?.schools).flatMap((sc) => asList(sc.spells).map((x) => x.name)))
  const dirNames = (dir, ext) => {
    try {
      return new Set(fs.readdirSync(path.join(ROOT, ".claude", dir), { withFileTypes: true }).filter((d) => (ext ? d.isFile() && d.name.endsWith(ext) : d.isDirectory())).map((d) => (ext ? d.name.slice(0, -ext.length) : d.name)))
    } catch {
      return new Set()
    }
  }
  const skills = dirNames("skills")
  const agents = dirNames("agents", ".md")
  const lanes = new Set(Object.keys(readJson(path.join(ROOT, ".claude", "engine.json"))?.lanes ?? {}).filter((k) => !k.startsWith("$")))
  const typesDoc = hasY ? readJson(yFile) : null
  if (hasY && !typesDoc) errors.push("types.json is not valid JSON")
  if (typesDoc) errors.push(...lintTypes(typesDoc, { formulas, settings: settingsDoc, stages: stagesDoc, lanes, skills, agents }))
  const packDoc = loadPack(dept)
  const engineJobs = readJson(path.join(ROOT, ".claude", "engine.json"))?.jobs
  // a job is in engine.json, or a launchd service the Jobs page knows by name (jobs.mjs PURPOSES, e.g. tiktok-chrome)
  const jobKeys = engineJobs && typeof engineJobs === "object" ? new Set([...Object.keys(engineJobs).filter((k) => !k.startsWith("$")), ...Object.keys(PURPOSES)]) : null
  if (settingsDoc) errors.push(...lintSettings(typesDoc ? withTypes(settingsDoc, dept, null) : settingsDoc, { formulas, vocab, skills, hasStages: !!stagesDoc, tools: stagesDoc ? new Set(Object.keys(stagesDoc.tools ?? {})) : null, subs: new Set(asList(packDoc?.subs).map((x) => x.name)), repos: new Set(asList(packDoc?.repos)), jobKeys, sources: TAB_SOURCES[dept] ? new Set(TAB_SOURCES[dept]) : null }))
  if (stagesDoc) errors.push(...lintStages(stagesDoc, { settings: settingsDoc, lanes, formulaIds: new Set(formulas.map((f) => f.id)), subs: new Set(asList(packDoc?.subs).map((x) => x.name)), dept, subWords: Object.fromEntries(asList(packDoc?.subs).map((x) => [x.name, [...asList(x.keywords?.en), ...asList(x.keywords?.ar)]])), formulaHome: Object.fromEntries(asList(packDoc?.subs).flatMap((x) => asList(x.formulas).map((f) => [f, x.name]))) }))
  if (stagesDoc && dept === "video") errors.push(...lintFallback(stagesDoc, opts.write === true))
  const kFile = path.join(DEPT_DIR, dept, "toolkit.json")
  if (stagesDoc && fs.existsSync(kFile)) {
    const kit = readJson(kFile)
    if (!kit) errors.push("toolkit.json is not valid JSON")
    else errors.push(...lintToolkit(kit, { stages: stagesDoc }))
  }
  return errors
}

// ---- match ---------------------------------------------------------------------------------------
const DEPT_WORDS = {
  sales: ["sales", "مبيعات", "المبيعات"],
  marketing: ["marketing", "تسويق", "التسويق"],
  image: ["image", "images", "صوره", "الصوره", "صور"],
  tech: ["tech", "تقنيه", "التقنيه"],
  support: ["support", "دعم", "الدعم"],
  business: ["business", "اعمال", "الاعمال"],
  rnd: ["rnd", "r&d", "بحث وتطوير"],
  video: ["video", "فيديو", "الفيديو"],
}
// A unit whose own name is an everyday word routes by that name only when the prompt is addressed to it: the name alone,
// or the name and a separator ("script: the intro film", "ceo, what next"). Anywhere else, and even as a plain opening
// word, it is an ordinary word ("run this script", "product shot of the dashboard", "the CEO of the school asked for a
// quote" stay where they were typed). That is a sub that declares word: "door", and the root unit with every word it
// has. A sub's keywords route from anywhere.
const isRoot = (d) => (loadPack(d) || {}).level === "root"
function deptWords(d) {
  const p = loadPack(d) || {}
  if (p.level === "root") return []
  const k = p.keywords ?? {}
  // a sub-department's words route to its parent (pack.subs)
  const sub = (p.subs ?? []).flatMap((s) => [...(s.word === "door" ? [] : [s.name, s.title_ar]), ...asList(s.keywords?.en), ...asList(s.keywords?.ar)])
  return [...new Set([d, ...asList(DEPT_WORDS[d]), ...asList(k.en), ...asList(k.ar), ...sub].filter(Boolean))]
}
const namedFirst = (text, phrase) => {
  const p = norm(phrase)
  if (!p) return false
  if (norm(text) === p) return true
  // a hyphen closes an address only with a space after it: "script - the intro" is one, "product-led growth" is a word
  const m = /^\s*([^:,،\-—]+?)\s*(?:[:,،—]|-(?=\s|$))/u.exec(String(text ?? ""))
  return !!m && norm(m[1]) === p
}
// The department a prompt is addressed to by a door word, or null.
function addressed(d, text) {
  const p = loadPack(d) || {}
  if (p.level === "root") return [d, p.title_ar, ...asList(p.keywords?.en), ...asList(p.keywords?.ar)].filter(Boolean).some((w) => namedFirst(text, w))
  return (p.subs ?? []).filter((s) => s.word === "door").flatMap((s) => [s.name, s.title_ar]).filter(Boolean).some((w) => namedFirst(text, w))
}
const hasDeptWord = (d, text) => deptWords(d).some((w) => hasPhrase(text, w))
// A hand-over sentence: "give|hand|assign|send <piece> to <login>" or "اعط|أعط|سلّم|سلم|كلّف <piece> لـ|ل|إلى <login>".
const HAND_EN = /\b(?:give|hand|assign|send)\s+(.+?)\s+to\s+@?([^\s.!?]+)\s*[.!?]*$/i
const HAND_AR = /(?:[اأإآ]عط|سل\u0651?م|كل\u0651?ف)\s+(.+?)\s+(?:ل\u0640?|[إا]لى)\s*@?([^\s.!؟?]+)\s*[.!؟?]*$/
// The words of the piece choose the work order: the formula whose id ends `.order.<kind>` in the department.
const HAND_KINDS = [
  ["blender", ["blender", "scene", "3d", "بلندر", "مشهد", "ثلاثي"]],
  ["filmcraft", ["filmcraft", "assembly", "assemble", "timeline", "تجميع"]],
  ["image", ["image", "picture", "still", "illustration", "صوره", "صورة"]],
  ["script", ["script", "سكربت", "نص"]],
  ["voice", ["voice", "voiceover", "narration", "تعليق", "صوت"]],
  ["capture", ["capture", "screen", "phone", "recording", "تصوير", "شاشه"]],
  ["review", ["review", "check", "مراجعه", "راجع", "فحص"]],
  ["call", ["call", "visit", "اتصال", "مكالمه", "زياره", "زيارة"]],
]
export function handOver(text) {
  const m = HAND_EN.exec(String(text).trim()) || HAND_AR.exec(String(text).trim())
  if (!m) return null
  const piece = m[1].trim().replace(/[.!?؟]+$/, "")
  const login = /^[a-z0-9][a-z0-9_-]*$/i.test(m[2]) ? m[2].toLowerCase() : null
  // the first keyword in the piece wins ("the script for scene two" is a script), then the most keywords
  const np = norm(piece)
  const kind = HAND_KINDS.map(([k, words]) => {
    const hits = words.filter((w) => hasPhrase(piece, w))
    return [k, hits.length, Math.min(...hits.map((w) => np.indexOf(norm(w))).filter((i) => i >= 0), Infinity)]
  }).filter(([, n]) => n).sort((x, y) => x[2] - y[2] || y[1] - x[1])[0]?.[0]
  return kind ? { kind, piece, to: login } : null
}
// ---- the sentence reader (a fallback of matchIn) ------------------------------------------------------------------
// Zero tokens, no model: plain word overlap. A formula's evidence is its trigger phrases, its label, its intent and the
// prompts of the TRAIN questions of the bank that name it (a holdout question is never read: it is dropped at load, and
// `without` leaves one more train question out, so the exam can ask a train question without its own text in the index).
// Every word weighs by how rare it is across the department's formulas (idf over formulas, not phrases); a formula's
// score is 0.3 x (a) the share of the typed words' weight its evidence covers + 0.7 x (b) the best single evidence
// phrase's overlap with the typed words (weighted Dice). The top formula wins only above `threshold` and `margin` over the second.
const READER_DEFAULTS = { threshold: 0.25, margin: 0.15, cap: 0.59 }
export function readerConfig() {
  const r = readJson(path.join(DEPT_DIR, "_shared", "exam.json"))?.reader
  const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d)
  return { threshold: num(r?.threshold, READER_DEFAULTS.threshold), margin: num(r?.margin, READER_DEFAULTS.margin), cap: num(r?.cap, READER_DEFAULTS.cap) }
}
const READER_OFF = (ctx) => ctx?.reader === false || process.env.STATION_READER === "0"
const STOP_EN = new Set("a an the of to for in on at by with and or is are was were be been it its this that these those me my i we you your our us do does did can could would should will shall please want need needs get give make write show tell about what which who how when where from as into so if then than also just some any all have has had not no there here let lets".split(" "))
const STOP_AR = new Set("في من علي الي عن مع هذا هذه ذلك تلك التي الذي ما ماذا هل لي لنا لك لها له انا نحن هو هي هم و او ثم قد كل بعض ان كان يكون ايش اللي بس يا لو اذا عند كيف متي اين مثل ده دي دا ليه فيه".split(" "))
export function readerTokens(text, stem = 1) {
  const out = []
  for (let w of norm(text).split(" ")) {
    if (!w) continue
    if (stem) {
      if (/[؀-ۿ]/.test(w)) {
        const m = /^(?:وال|بال|كال|فال|لل|ال)(.{3,})$/.exec(w)
        if (m) w = m[1]
      } else if (w.length > 3 && /[^s]s$/.test(w)) w = w.slice(0, -1)
    }
    if (w.length < 2 || STOP_EN.has(w) || STOP_AR.has(w)) continue
    out.push(w)
  }
  return out
}
const bankCache = new Map()
// the TRAIN questions of one bank file, read once per file state; a holdout (or unsplit) line is never kept
function trainBank(file) {
  let st
  try {
    st = fs.statSync(file)
  } catch {
    return []
  }
  const key = `${st.mtimeMs}:${st.size}`
  const hit = bankCache.get(file)
  if (hit?.key === key) return hit.rows
  const rows = []
  for (const line of (readText(file) ?? "").split("\n")) {
    if (!line.trim()) continue
    try {
      const q = JSON.parse(line)
      if (q && q.split === "train" && typeof q.id === "string" && typeof q.formula === "string" && typeof q.prompt === "string") rows.push({ id: q.id, formula: q.formula, prompt: q.prompt })
    } catch {}
  }
  bankCache.set(file, { key, rows })
  return rows
}
const indexCache = new Map()
function readerIndex(dept, formulas, o) {
  const train = [...trainBank(path.join(DEPT_DIR, dept, "bank.jsonl")), ...trainBank(path.join(DEPT_DIR, "_shared", "bank.jsonl"))]
  const ids = new Set(formulas.map((f) => f.id))
  const ev = new Map(formulas.map((f) => {
    const h = f.header
    const docs = [...asList(h.triggers?.en), ...asList(h.triggers?.ar), h.label?.en, h.label?.ar, typeof h.when?.intent === "string" ? h.when.intent : null].filter((x) => typeof x === "string" && x.trim())
    return [f.id, docs.map((t) => ({ t }))]
  }))
  for (const q of train) if (ids.has(q.formula)) ev.get(q.formula).push({ t: q.prompt, q: q.id })
  const key = JSON.stringify([...ev])
  const slot = `${DEPT_DIR}|${dept}|${o.stem}`
  const hit = indexCache.get(slot)
  if (hit?.key === key) return hit.idx
  const idx = { fs: new Map(), qs: new Map() }
  for (const [id, docs] of ev) {
    const ds = docs.map((d) => ({ toks: new Set(readerTokens(d.t, o.stem)), q: d.q })).filter((d) => d.toks.size)
    idx.fs.set(id, ds)
    for (const d of ds) if (d.q) idx.qs.set(d.q, id)
  }
  indexCache.set(slot, { key, idx })
  return idx
}
const READER_OPTS = { stem: 0, lambda: 0.3, unknown: 0.5, bmode: "dice", tf: 0 }
// -> [{ id, score }] best first, every formula in scope that shares at least one word with the text
export function sentenceIn(ctx, dept, text, { repo, focus = null, without = null, opts = {} } = {}) {
  const o = { ...READER_OPTS, ...opts }
  const { formulas } = loadFormulas(dept)
  // the department's own name is how a person addresses it, not what they ask for: "sales zzz" asks for nothing
  const own = new Set([dept, ...asList(DEPT_WORDS[dept])].flatMap((w) => readerTokens(w, o.stem)))
  const typed = [...new Set(readerTokens(text, o.stem))].filter((t) => o.keepDept || !own.has(t))
  if (!typed.length) return []
  const idx = readerIndex(dept, formulas, o)
  const skip = without && idx.qs.has(without) ? without : null
  // df: in how many formulas does the word occur (without the one left-out question)
  const docsOf = (id) => (skip && idx.qs.get(skip) === id ? idx.fs.get(id).filter((d) => d.q !== skip) : idx.fs.get(id))
  const df = new Map()
  const union = new Map()
  const tfm = new Map()
  for (const f of formulas) {
    const docs = docsOf(f.id) ?? []
    const u = new Set()
    const tf = new Map()
    for (const d of docs) for (const t of d.toks) {
      u.add(t)
      tf.set(t, (tf.get(t) ?? 0) + 1)
    }
    union.set(f.id, u)
    tfm.set(f.id, tf)
    for (const t of u) df.set(t, (df.get(t) ?? 0) + 1)
  }
  const N = formulas.length || 1
  const idf = (t) => Math.log(1 + N / (df.get(t) ?? 0.5))
  const unk = Math.log(1 + N / 0.5) * o.unknown
  const wt = (t) => (df.has(t) ? idf(t) : unk)
  const total = typed.reduce((s, t) => s + wt(t), 0)
  if (total <= 0) return []
  let open = null
  const out = []
  for (const f of formulas) {
    if (repo && f.header.repos && !f.header.repos.includes(repo)) continue
    if (!passesFocus(focus, f.header)) continue
    if (f.header.when?.stage_in) {
      open = open ?? loadState(ctx, dept, { repo, set: {} }).open
      if (!open.some((p) => f.header.when.stage_in.includes(p.next_stage))) continue
    }
    const u = union.get(f.id)
    const tf = tfm.get(f.id)
    let cov = 0
    for (const t of typed) if (u.has(t)) cov += idf(t) * (o.tf ? 1 + Math.log(tf.get(t)) : 1)
    const a = Math.min(1, cov / total)
    let b = 0
    for (const d of docsOf(f.id) ?? []) {
      let hit = 0
      let all = 0
      for (const t of d.toks) {
        const w = idf(t)
        all += w
        if (typed.includes(t)) hit += w
      }
      if (!hit) continue
      const c = o.bmode === "dice" ? (2 * hit) / (all + total) : hit / all
      if (c > b) b = c
    }
    if (!cov) continue
    out.push({ id: f.id, score: o.lambda * a + (1 - o.lambda) * b, a, b })
  }
  return out.sort((x, y) => y.score - x.score || (x.id < y.id ? -1 : 1))
}
// The reader's ranked list for the home's ranker: no threshold, no margin (the ranker decides), at most 8 rows, score 0..1.
// [] when the reader is off or nothing shares a word. `without` leaves one train question out (leave-one-out, as the exam asks).
export const READ_MAX = 8
export function read(ctx, dept, text, { repo, focus = null, without = null } = {}) {
  if (READER_OFF(ctx)) return []
  const r = sentenceIn(ctx, dept, text, { repo, focus, without })
  return r.slice(0, READ_MAX).map((x) => ({ id: x.id, score: Math.round(Math.min(1, Math.max(0, x.score)) * 1e4) / 1e4 }))
}
function matchIn(ctx, dept, text, repo, focus = null) {
  const { formulas } = loadFormulas(dept)
  const pack = focus ? loadPack(dept) : null
  const scoped = (f) => !(repo && f.header.repos && !f.header.repos.includes(repo)) && passesFocus(focus, f.header)
  const ho = handOver(text)
  if (ho) {
    const f = formulas.find((x) => scoped(x) && x.header.record === "issue" && x.id.endsWith(`.order.${ho.kind}`))
    if (f) {
      const set = {}
      if (ho.to) set.to = ho.to
      const slots = f.header.slots ?? {}
      for (const k of ["scene", "flow"]) if (slots[k]?.ask) set[k] = ho.piece
      if (slots.action?.choice) {
        const c = slots.action.choice.find((x) => hasPhrase(ho.piece, x) || hasPhrase(ho.piece, x.split(" ")[0]))
        if (c) set.action = c
      }
      return { id: f.id, confidence: ho.to ? 0.92 : 0.75, set, by: "hand-over" }
    }
  }
  let best = null
  let open = null
  for (const f of formulas) {
    if (!scoped(f)) continue
    if (f.header.when?.stage_in) {
      open = open ?? loadState(ctx, dept, { repo, set: {} }).open
      if (!open.some((p) => f.header.when.stage_in.includes(p.next_stage))) continue
    }
    const trig = [...asList(f.header.triggers?.en), ...asList(f.header.triggers?.ar)]
    const hits = trig.filter((t) => hasPhrase(text, t))
    if (!hits.length) continue
    const top = hits.map((t) => norm(t)).sort((a, b) => b.length - a.length)[0]
    const words = top.split(" ").length
    const conf = clamp(0.5 + words * 0.15 + top.length / 100 + (hits.length - 1) * 0.05, 0, 0.99)
    let score = words * 100 + top.length
    // a picked sub-department / block breaks ties between formulas that match the words about equally
    if (focus) {
      const fs_ = focusSignals(focus, pack, { subs: f.header.subs, blocks: f.header.blocks, subText: [...trig, f.header.when?.intent], blockText: [f.header.label?.en, f.header.label?.ar, ...trig, f.header.when?.intent] })
      score += 30 * ((fs_.sig.sub ?? 0) + (fs_.sig.block ?? 0))
    }
    if (!best || score > best.score) best = { id: f.id, confidence: Math.round(conf * 100) / 100, score }
  }
  if (best) return { id: best.id, confidence: best.confidence, set: {}, by: "phrase" }
  // no phrase, no hand-over, no lane: read the sentence. Its confidence stays under the app's 0.6 bar on purpose.
  if (!ho && !READER_OFF(ctx) && !laneIn(dept, text, repo)) {
    const cfg = readerConfig()
    const r = sentenceIn(ctx, dept, text, { repo, focus, without: ctx?.without ?? null })
    if (r.length && r[0].score >= cfg.threshold && r[0].score - (r[1]?.score ?? 0) >= cfg.margin) {
      const conf = clamp(0.3 + (cfg.cap - 0.3) * Math.min(1, r[0].score), 0.3, cfg.cap)
      return { id: r[0].id, confidence: Math.round(conf * 100) / 100, set: {}, by: "sentence" }
    }
  }
  return { id: null, confidence: 0, set: {} }
}
// Text that names another department is matched against THAT department's formulas: the answer carries
// its best id and confidence together with `dept` (id null when nothing there matches).
const LANE_YIELD = 0.05 // how far the reader's pick must lead the lane's own formula before the lane yields
export function match(ctx, dept, text, repo, focusInput = null) {
  // typed in the root unit, a prompt stays there: its work is the cross-department call, so it names departments all the
  // time. Anywhere else a prompt addressed to a unit by its door word goes there, even past the department's own words.
  const others = isRoot(dept) ? [] : departments().filter((d) => d !== dept)
  const door = addressed(dept, text) ? null : (others.find((d) => addressed(d, text)) ?? null)
  const own = isRoot(dept) || addressed(dept, text) || hasDeptWord(dept, text)
  const other = door ?? (own ? null : (others.find((d) => hasDeptWord(d, text)) ?? null))
  const d = other ?? dept
  // a text that names another department keeps its phrase-only answer: the sentence reader reads only where it was typed
  const focus = other ? null : parseFocus({ ...focusInput, issue: "" })
  const r = matchIn(other ? { ...ctx, reader: false } : ctx, d, text, repo, focus)
  const lane = laneIn(d, text, repo)
  // the reader's list for the home's ranker: the department the answer belongs to; none when the prompt was sent elsewhere
  const list = other ? [] : read(ctx, d, text, { repo, focus, without: ctx?.without ?? null })
  if (!lane) return { id: r.id, confidence: r.confidence, dept: other, set: r.set, ...(r.by ? { by: r.by } : {}), read: list }
  // the words name a lane: it sets its slot, and lands on its formula unless the words already chose that formula
  let id = lane.formula && lane.formula !== r.id ? lane.formula : r.id
  // A lane word names the film type, not the verb ("continue the intro film" is still the intro type). When the sentence reader
  // puts another formula clearly above the lane's own, that one wins and the type is still set.
  const cfg = readerConfig()
  const top = list[0]
  const laneOwn = list.find((x) => x.id === id)
  if (top && top.id !== id && top.score >= cfg.threshold && top.score - (laneOwn?.score ?? 0) >= LANE_YIELD) id = top.id
  return { id, confidence: Math.max(r.confidence ?? 0, 0.9), dept: other, set: { ...r.set, [lane.slot]: lane.id }, lane: lane.id, read: list }
}
// The lane a person's words name: its sentence, label or id (en or ar), or an alias of it; the longest phrase wins.
export function laneIn(dept, text, repo) {
  const lanes = lanesOf(dept, repo || null)
  if (!lanes.length) return null
  const al = deptJson(dept, "types.json")?.aliases ?? {}
  let best = null
  for (const l of lanes) {
    const words = [l.say?.en, l.say?.ar, l.label?.en, l.label?.ar, l.id.replace(/-/g, " "), ...Object.keys(al).filter((a) => al[a] === l.id)]
    for (const w of words.filter((x) => typeof x === "string" && x.trim().length > 2)) if (hasPhrase(text, w) && (!best || w.length > best.len)) best = { lane: l, len: w.length }
  }
  return best?.lane ?? null
}

// ---- board ---------------------------------------------------------------------------------------
export function board(ctx, dept, input = {}) {
  const t0 = Date.now()
  const repo = input.repo || ""
  const login = input.login || ""
  const health = ["green", "orange", "red"].includes(input.health) ? input.health : "green"
  const focus = parseFocus(input)
  const pack = loadPack(dept)
  const res = { department: dept, repo: repo || null, ...(englishOnly(loadPack(dept)) ? { lang: "en" } : {}), sprint: null, options: [] }
  const profile = loadProfile(ctx, login)
  if (asList(profile.departments).length && !profile.departments.includes(dept)) return res
  const { formulas } = loadFormulas(dept)
  const ledger = ledgerOf(loadPack(dept))
  const weights = engineWeights()
  const state = loadState(ctx, dept, { repo, login, set: {} })
  const openP = state.open
  const waiting = new Set(openP.flatMap((p) => p.waiting))
  const waitingProject = (g) => openP.find((p) => p.waiting.includes(g))
  const issues = loadIssues(ctx, dept, repo, login)
  const sprintNow = sprintTasks(ctx, dept, repo)
  const log = loadLog(ctx, dept)
  const hidden = new Set(asList(profile.hidden))
  const myOs = machineOs(profile)
  const wd = ctx.today.getDay()

  const cands = []
  const lastResort = []
  const allCands = [] // --all: every formula candidate with its server-side signals only (the client adds its own)
  for (const f of formulas) {
    const h = f.header
    if (h.board !== true) continue
    if (repo && h.repos && !h.repos.includes(repo)) continue
    if (hidden.has(h.id) || hidden.has(`formula:${h.id}`)) continue
    if (h.os && myOs && !h.os.includes(myOs)) continue
    if (health === "red" && asList(h.needs).includes("tools")) continue
    if (!passesFocus(focus, h)) continue
    const w = h.when ?? {}
    if (w.project === "open" && !openP.length) continue
    if (w.gate && !waiting.has(w.gate)) continue
    if (w.assigned && !asList(issues.assigned).length) continue
    if (w.min_variants && !openP.some((p) => p.variants.length >= w.min_variants)) continue
    if (w.stage_in && !openP.some((p) => w.stage_in.includes(p.next_stage))) continue

    const sig = {}
    const why = []
    const set = {}
    let baseRepo = 0
    if (w.gate) {
      sig.waiting = 1
      const p = waitingProject(w.gate)
      why.push(`waiting: ${w.gate} gate`)
      if (p) set.project = p.id
      set.gate = w.gate
    }
    if (w.assigned) {
      sig.waiting = 1
      const i = issues.assigned[0]
      why.push(`waiting: work order #${i.number}`)
      set.issue_url = i.url
    }
    if (w.project === "open" && !w.gate && !w.assigned) {
      sig.continue = 1
      why.push(`continue: open project ${openP[0].id}`)
      set.project = openP[0].id
    }
    // a sprint task names the formula, or (no formula) its title holds one of the formula's trigger phrases
    const phrases = [...asList(h.triggers?.en), ...asList(h.triggers?.ar)]
    const si = sprintNow.tasks.find((k) => (k.formula ? k.formula === h.id : phrases.some((t) => hasPhrase(k.title, t))))
    if (si) {
      sig.sprint = 1
      why.push(`sprint: ${si.id}${si.issue ? ` ${si.issue}` : ""}`) // the pointer is "<repo>#<n>", as the mirror writes it
    }
    sig.drive = clamp(Number(h.drive) || 0, 0, 1)
    if (sig.drive) why.push(`drive ${sig.drive}`)
    if (h.due?.weekdays?.includes(wd)) {
      sig.due = 1
      why.push("due today")
    }
    const hb = clamp((log[h.id] ?? 0) / 3, 0, 1)
    if (hb) {
      sig.habit = hb
      why.push("habit")
    }
    if (repo && asList(h.repos).includes(repo)) baseRepo = 1
    const baseSig = { ...sig }
    const baseWhy = [...why]
    if (focus) {
      const fx = focusSignals(focus, pack, {
        subs: h.subs,
        blocks: h.blocks,
        subText: [...phrases, w.intent],
        blockText: [h.label?.en, h.label?.ar, ...phrases, w.intent],
        phrases: [...phrases, h.label?.en, h.label?.ar],
      })
      // a sprint task that points at the picked issue and is this formula's work is the strongest sign there is
      if (focus.issue) {
        const sf = sprintNow.tasks.find((k) => k.issue && issueKey(k.issue) === focus.issue.short && (k.formula ? k.formula === h.id : phrases.some((t) => hasPhrase(k.title, t))))
        if (sf) {
          if (!sig.sprint) {
            sig.sprint = 1
            why.push(`sprint: ${sf.id} ${sf.issue}`)
          }
          if (!fx.sig.issue) fx.why.push(`issue: ${focus.issue.short}`)
          fx.sig.issue = 1
        }
      }
      Object.assign(sig, fx.sig)
      why.push(...fx.why)
      if (sig.block) set.block = focus.block
      if (sig.issue && !set.issue_url) set.issue_url = focus.issue.url
    }
    let score = Object.entries(sig).reduce((s, [k, v]) => s + (weights[k] ?? 0) * v, 0)
    if (health === "orange" && h.health_boost) {
      score += weights.due
      why.push("tools are orange")
    }
    // the new film never duplicates "Continue production": with a film open it becomes the generic "New film"
    let label = h.label
    if ([].concat(h.redirects ?? []).some((r) => r?.if === "open_project_same_type") && openP.length && ledger.new_label) {
      set.new = "1"
      label = ledger.new_label ?? label
    }
    const cand = { f, score, why, set, label, role: ROLES.includes(h.role) ? h.role : "next" }
    if (input.all) allCands.push({ cand, baseSig, baseWhy, repo: baseRepo, healthOnly: !!h.health_only })
    if (h.health_only && health === "green") lastResort.push(cand)
    else cands.push(cand)
  }
  // The pack's quickActions join the board as candidates when something is picked: role start, no drive, a low prior
  // (QUICK_PRIOR, under any real signal), the same filters and the same focus signals. With nothing picked the board
  // is the formulas alone, as it always was.
  if (focus) {
    const boardIds = new Set(formulas.filter((f) => f.header.board === true).map((f) => f.id))
    asList(pack?.quickActions).forEach((q, i) => {
      if (!q || typeof q !== "object") return
      const id = q.id || `quick.${dept}.${i}`
      if (boardIds.has(id) || hidden.has(id) || hidden.has(`quick:${id}`)) return
      if (repo && asList(q.repos).length && !q.repos.includes(repo)) return
      if (!passesFocus(focus, q)) return
      const trig = [...asList(q.triggers?.en), ...asList(q.triggers?.ar)]
      const texts = [q.label_en, q.label_ar, q.description_en, q.description_ar, q.prompt, ...trig]
      const fx = focusSignals(focus, pack, { subs: q.subs, blocks: q.blocks, subText: texts, blockText: texts, phrases: [q.label_en, q.label_ar, ...trig] })
      const set = {}
      if (fx.sig.block) set.block = focus.block
      if (fx.sig.issue) set.issue_url = focus.issue.url
      const score = QUICK_PRIOR + Object.entries(fx.sig).reduce((t, [k, v]) => t + (weights[k] ?? 0) * v, 0)
      const fill = { repo, block: focus.block, sub: focus.sub, issue: focus.issue?.ref }
      const prompt = typeof q.prompt === "string" ? q.prompt.replace(/\{(repo|block|sub|issue)\}/g, (m, k) => fill[k] || m) : null
      // a prompt that still names a variable the focus can't fill would show half-empty: leave it off the board
      if (prompt && /\{(repo|block|sub|issue)\}/.test(prompt)) return
      cands.push({ f: { id, header: { icon: q.icon ?? "Circle", route: q.route ?? pack?.defaultRoute ?? "plan", record: "none" } }, score, why: fx.why, set, label: { en: q.label_en, ar: q.label_ar }, role: "start", quick: { prompt } })
    })
  }
  const byScore = (a, b) => b.score - a.score || a.f.id.localeCompare(b.f.id)
  cands.sort(byScore)
  const chosen = []
  for (const role of ROLES) {
    let pick = null
    if (role === "start" && health === "red") pick = cands.find((c) => c.f.header.health_boost && c.role === "start")
    pick = pick ?? cands.find((c) => c.role === role && !chosen.includes(c))
    if (pick) chosen.push(pick)
  }
  for (const c of cands) if (chosen.length < 3 && !chosen.includes(c) && !(health === "red" && c.role === "start")) chosen.push(c)
  for (const c of lastResort.sort(byScore)) if (chosen.length < 3 && !(health === "red" && c.role === "start")) chosen.push(c)
  chosen.sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || byScore(a, b))
  res.options = chosen.slice(0, 3).map((c) => ({
    role: c.role,
    id: c.f.id,
    label_en: c.label?.en ?? c.f.id,
    label_ar: englishOnly(loadPack(dept)) ? (c.label?.en ?? c.f.id) : (c.label?.ar ?? c.label?.en ?? c.f.id),
    icon: c.f.header.icon ?? "Circle",
    route: c.f.header.route,
    record: c.f.header.record ?? "none",
    data: dataOf(loadPack(dept), c.f.header),
    score: Math.round(c.score * 100) / 100,
    why: c.why,
    set: c.set,
    kind: c.quick ? "quick" : "formula",
    prompt: c.quick ? c.quick.prompt : null,
  }))
  // the sprint block for the app: this department's tasks, closed ones too so they can show ticked
  const all = sprintTasks(ctx, dept, repo, { closed: true })
  if (all.sprint) {
    const g = all.sprint.goal ?? {}
    res.sprint = {
      ...all.sprint,
      goal: { en: g.en ?? "", ar: g.ar ?? g.en ?? "" },
      tasks: all.tasks.map((k) => ({ id: k.id, title: k.title, formula: k.formula ?? null, issue: k.issue ?? null, owner: k.owner ?? null, points: k.points ?? null, due: k.due ?? null, state: k.state ?? null, private: k.private === true })),
    }
  }
  if (input.all) {
    res.weights = weights
    res.candidates = allCandidates(pack, dept, repo, hidden, formulas, allCands, weights, { sprint: sprintNow, wd })
  }
  res.ms = Date.now() - t0
  return res
}

// `board --all`: every candidate the client may score, with the server-side signals (base) and why lines. The client
// adds sub / block / issue / target / pool / typed / dismiss / stale itself, so those are not here. Quick actions are
// always candidates, with or without a focus; their {repo}/{block}/{sub}/{issue} prompt variables stay unsubstituted.
const ROUTE_LANE = { plan: "judge", do: "work", quick: "research" }
const laneOfRoute = (pack, route) => (route ? asList(pack?.routes).find((r) => r?.id === route)?.lane ?? ROUTE_LANE[route] ?? null : null)
const termsOf = (...parts) => [...new Set(parts.flat().filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim().toLowerCase()))]
const round2 = (n) => Math.round(n * 100) / 100
function allCandidates(pack, dept, repo, hidden, formulas, allCands, weights, ctxNow = {}) {
  const out = []
  const baseOf = (b, repoSig) => ({ waiting: b.waiting ?? 0, continue: b.continue ?? 0, sprint: b.sprint ?? 0, drive: b.drive ?? 0, due: b.due ?? 0, habit: b.habit ?? 0, repo: repoSig })
  const repoWhy = (r) => (r ? [`repo: ${repo}`] : [])
  for (const { cand, baseSig, baseWhy, repo: rs, healthOnly } of allCands.sort((a, b) => b.cand.score - a.cand.score || a.cand.f.id.localeCompare(b.cand.f.id))) {
    const h = cand.f.header
    const triggers = [...asList(h.triggers?.en), ...asList(h.triggers?.ar)]
    out.push({
      id: cand.f.id,
      kind: "formula",
      action: "fill",
      role: cand.role,
      label: { en: cand.label?.en ?? cand.f.id, ar: englishOnly(pack) ? (cand.label?.en ?? cand.f.id) : (cand.label?.ar ?? cand.label?.en ?? cand.f.id) },
      icon: h.icon ?? null,
      route: h.route ?? null,
      lane: laneOfRoute(pack, h.route),
      set: cand.set,
      prompt: null,
      open: null,
      exec: null,
      repos: asList(h.repos),
      subs: asList(h.subs),
      blocks: asList(h.blocks),
      terms: termsOf(triggers, h.label?.en, h.label?.ar, cand.label?.en, cand.label?.ar),
      formula: cand.f.id,
      tags: [],
      was: [],
      base: baseOf(baseSig, rs),
      why: [...baseWhy, ...repoWhy(rs)],
      health_only: healthOnly,
    })
  }
  const boardIds = new Set(formulas.filter((f) => f.header.board === true).map((f) => f.id))
  asList(pack?.quickActions).forEach((q, i) => {
    if (!q || typeof q !== "object") return
    const id = q.id || `quick.${dept}.${i}`
    if (boardIds.has(id) || hidden.has(id) || hidden.has(`quick:${id}`)) return
    if (repo && asList(q.repos).length && !q.repos.includes(repo)) return
    const trig = [...asList(q.triggers?.en), ...asList(q.triggers?.ar)]
    const rs = repo && asList(q.repos).includes(repo) ? 1 : 0
    const open = typeof q.open === "string" && q.open.startsWith("/") ? q.open : null
    const exec = Array.isArray(q.exec?.argv) ? { argv: q.exec.argv } : null
    const route = open || exec ? (q.route ?? null) : (q.route ?? pack?.defaultRoute ?? null)
    const formula = typeof q.formula === "string" ? q.formula : null
    const tags = asList(q.tags)
    // server signals: a sprint task names the formula (or its title holds a trigger phrase); the formula is due today.
    // No habit: the client owns what a person picked.
    const sig = {}
    const why = repoWhy(rs)
    const si = asList(ctxNow.sprint?.tasks).find((k) => (formula && k.formula === formula) || (!k.formula && trig.some((t) => hasPhrase(k.title, t))))
    if (si) {
      sig.sprint = 1
      why.push(`sprint: ${si.id}${si.issue ? ` ${si.issue}` : ""}`)
    }
    if (formula && formulas.find((f) => f.id === formula)?.header?.due?.weekdays?.includes(ctxNow.wd)) {
      sig.due = 1
      why.push("due today")
    }
    out.push({
      id,
      kind: "quick",
      action: open ? "open" : exec ? "run" : "prompt",
      role: "start",
      label: { en: q.label_en ?? id, ar: englishOnly(pack) ? (q.label_en ?? id) : (q.label_ar ?? q.label_en ?? id) },
      icon: q.icon ?? null,
      route,
      lane: q.lane ?? laneOfRoute(pack, route),
      set: {},
      prompt: typeof q.prompt === "string" ? q.prompt : null,
      open,
      exec,
      repos: asList(q.repos),
      subs: asList(q.subs),
      blocks: asList(q.blocks),
      terms: termsOf(trig, tags, q.label_en, q.label_ar),
      formula,
      tags,
      was: asList(q.was),
      base: baseOf(sig, rs),
      why,
      health_only: false,
    })
  })
  return out
}

// ---- lint ----------------------------------------------------------------------------------------
const LOCAL_PATH = /(^|[\s`'"(])(~\/|\/Users\/|\/home\/|[A-Za-z]:\\|file:\/\/)/
// What a formula's `record` may say: none (nothing is recorded), issue (a work order: one issue for one person),
// film (accepting this plan creates the film issue and its first work orders; no `to` slot, no submit line).
export const RECORDS = ["none", "issue", "film"]
export const unknownStages = (list, stages = STAGE_KEYS) => asList(list).filter((k) => !stages.includes(k))
const slotRefs = (spec) => {
  const s = JSON.stringify(spec)
  const out = new Set([...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))
  if (spec.of) out.add(spec.of)
  if (spec.slug) out.add(spec.slug)
  for (const x of asList(spec.mul)) if (!/^-?\d+(\.\d+)?$/.test(String(x))) out.add(String(x))
  for (const x of asList(spec.max)) if (!/^-?\d+(\.\d+)?$/.test(String(x))) out.add(String(x))
  return out
}
const slotKind = (s) => ["context", "choice", "options", "json", "argv", "brand", "exec", "map", "slug", "value", "ask", "ref", "mul", "max", "lane"].find((k) => k in s) ?? null
export const MODELS = ["opus", "sonnet", "haiku"]
export const EFFORTS = ["low", "medium", "high", "xhigh"]
// Optional question/model header fields: q (per slot, en + ar), choice_ar (per choice slot), order, model, effort, data ("private" | "own").
export function lintExtras(h, info = {}) {
  const errs = []
  for (const k of ["subs", "blocks"]) {
    if (h[k] === undefined) continue
    if (!Array.isArray(h[k]) || !h[k].every((x) => typeof x === "string" && x.trim())) errs.push(`${k} must be a list of non-empty strings`)
    else if (k === "subs" && info.subs) for (const x of h.subs) if (!info.subs.has(x)) errs.push(`subs: "${x}" is not a sub-department of the pack (${[...info.subs].join(", ") || "none"})`)
  }
  const declared = h.slots ?? {}
  for (const [n, s] of Object.entries(declared)) {
    if (s.q !== undefined && !(s.q && typeof s.q.en === "string" && s.q.en.trim() && typeof s.q.ar === "string" && s.q.ar.trim())) errs.push(`slot "${n}": q needs en and ar strings`)
    if (s.options !== undefined) {
      const o = s.options
      if (!Array.isArray(o) || !o.length) errs.push(`slot "${n}": options must be a non-empty list`)
      else {
        const vals = new Set()
        for (const x of o) {
          if (!x || typeof x.value !== "string" || !x.value.trim()) errs.push(`slot "${n}": every option needs a string value`)
          else if (vals.has(x.value)) errs.push(`slot "${n}": duplicate option value "${x.value}"`)
          else vals.add(x.value)
          if (x?.label !== undefined && !(typeof x.label?.en === "string" && x.label.en.trim() && typeof x.label?.ar === "string" && x.label.ar.trim())) errs.push(`slot "${n}": option "${x.value}" label needs en and ar strings`)
          if (x?.sets !== undefined) {
            if (!x.sets || typeof x.sets !== "object" || Array.isArray(x.sets)) errs.push(`slot "${n}": option "${x.value}" sets must be an object`)
            else for (const [k, v] of Object.entries(x.sets)) {
              if (!declared[k] || k === n) errs.push(`slot "${n}": option "${x.value}" sets unknown slot "${k}"`)
              else if (Array.isArray(declared[k].choice) && !declared[k].choice.includes(String(v))) errs.push(`slot "${n}": option "${x.value}" sets ${k} to "${v}", not in its choice list`)
            }
          }
        }
      }
    }
    if (s.choice_ar !== undefined && !(Array.isArray(s.choice) && Array.isArray(s.choice_ar) && s.choice_ar.length === s.choice.length && s.choice_ar.every((x) => typeof x === "string"))) errs.push(`slot "${n}": choice_ar must match the choice list one to one`)
  }
  if (h.intro !== undefined && !(h.intro && typeof h.intro.en === "string" && h.intro.en.trim() && typeof h.intro.ar === "string" && h.intro.ar.trim())) errs.push("intro needs en and ar strings")
  if (h.order !== undefined) {
    if (!Array.isArray(h.order)) errs.push("order must be a list of slot names")
    else for (const n of h.order) if (!declared[n]) errs.push(`order: unknown slot "${n}"`)
  }
  if (h.model !== undefined && !MODELS.includes(h.model)) errs.push(`model must be one of ${MODELS.join(", ")}`)
  if (h.effort !== undefined && !EFFORTS.includes(h.effort)) errs.push(`effort must be one of ${EFFORTS.join(", ")}`)
  if (h.steps !== undefined) {
    if (!Array.isArray(h.steps) || !h.steps.length) errs.push("steps must be a non-empty list")
    else h.steps.forEach((s, i) => {
      const okStr = typeof s === "string" && s.trim()
      const okBi = s && typeof s === "object" && typeof s.en === "string" && s.en.trim() && typeof s.ar === "string" && s.ar.trim()
      if (!okStr && !okBi) errs.push(`steps[${i}]: a non-empty string or {en, ar}`)
    })
  }
  if (h.data !== undefined && !DATA_CLASSES.includes(h.data)) errs.push(`data must be one of ${DATA_CLASSES.join(", ")}`)
  return errs
}
// ---- the unit standard (departments/_shared/unit.md): card, one home, next, quick actions, coverage, collisions ----
const CARD_KEYS = ["purpose", "purpose_ar", "owns", "not", "accountabilities", "in", "out", "metric", "cadence", "gates", "split_when"]
const CADENCE_KEYS = ["id", "when", "what", "formula", "job"]
const CADENCE_ID = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/
const CADENCE_WHEN = /^(?:daily|weekly:(?:sun|mon|tue|wed|thu|fri|sat)|monthly:(?:[1-9]|1\d|2[0-8]|-[1-7]))$/
const nes = (v) => typeof v === "string" && v.trim() !== ""
const plainObj = (v) => !!v && typeof v === "object" && !Array.isArray(v)
// One card (a department's or a sub's). `at` names it in a message; `ctx`: { unit, sub (a sub's card), known: Set of units,
// formulaIds: Set of this department's formulas, jobKeys: Set | null }. Pure, so a test passes plain objects.
export function lintCard(card, at, ctx) {
  if (!plainObj(card)) return [`${at} is missing (every unit has a card: departments/_shared/unit.md)`]
  const errs = []
  const e = (m) => errs.push(`${at}: ${m}`)
  for (const k of Object.keys(card)) if (!CARD_KEYS.includes(k)) e(`unknown key "${k}" (${CARD_KEYS.join(", ")})`)
  if (!nes(card.purpose)) e("purpose must be a non-empty string")
  else if (card.purpose.length > 160) e(`purpose is ${card.purpose.length} characters: one sentence, 160 at most`)
  if (!nes(card.purpose_ar)) e("purpose_ar must be a non-empty string")
  const list = (k, min, max) => {
    const v = card[k]
    if (!Array.isArray(v) || v.length < min || v.length > max || !v.every(nes)) e(`${k} must be ${min} to ${max} non-empty strings`)
  }
  list("owns", 1, 6)
  list("accountabilities", 1, 5)
  if (!Array.isArray(card.not)) e("not must be an array")
  else {
    if (ctx.sub && !card.not.length) e("not needs at least one entry for a sub (what it is not, and who owns that)")
    card.not.forEach((n, i) => {
      if (!plainObj(n) || !nes(n.what) || !nes(n.to)) return e(`not[${i}] must be { what, to }, both non-empty strings`)
      if (n.to === ctx.unit) e(`not[${i}]: "to" is the unit itself`)
      else if (!ctx.known.has(n.to)) e(`not[${i}]: "${n.to}" is not a unit (a department, a sub or ceo)`)
    })
  }
  for (const [k, side] of [["in", "from"], ["out", "to"]]) {
    if (!Array.isArray(card[k])) e(`${k} must be an array`)
    else card[k].forEach((x, i) => { if (!plainObj(x) || !nes(x[side]) || !nes(x.what)) e(`${k}[${i}] must be { ${side}, what }, both non-empty strings`) })
  }
  const m = card.metric
  if (!plainObj(m) || !nes(m.result) || !nes(m.leading)) e("metric must be { result, leading } (non-empty strings)")
  else {
    for (const k of Object.keys(m)) if (!["result", "leading", "source"].includes(k)) e(`metric: unknown key "${k}"`)
    if (m.source !== undefined && typeof m.source !== "string") e("metric.source must be a string")
  }
  if (!Array.isArray(card.gates) || !card.gates.every(nes)) e("gates must be an array of non-empty strings")
  if (card.split_when !== undefined && typeof card.split_when !== "string") e("split_when must be a string")
  if (!Array.isArray(card.cadence)) e("cadence must be an array")
  else {
    const ids = new Set()
    card.cadence.forEach((c, i) => {
      const ce = (msg) => e(`cadence[${i}]${nes(c?.id) ? ` ${c.id}` : ""}: ${msg}`)
      if (!plainObj(c)) return ce("must be an object")
      for (const k of Object.keys(c)) if (!CADENCE_KEYS.includes(k)) ce(`unknown key "${k}"`)
      if (!nes(c.id) || !CADENCE_ID.test(c.id)) ce("id must be lowercase, kebab or dotted")
      else if (ids.has(c.id)) ce("duplicate id")
      else ids.add(c.id)
      if (!CADENCE_WHEN.test(String(c.when))) ce('when must be daily, weekly:<sun..sat> or monthly:<1..28 | -1..-7>')
      if (!nes(c.what)) ce("what must be a non-empty string")
      if (c.formula !== undefined && !ctx.formulaIds.has(c.formula)) ce(`formula "${c.formula}" is not a formula of this department`)
      if (c.job !== undefined && (!nes(c.job) || (ctx.jobKeys && !ctx.jobKeys.has(c.job)))) ce(`job "${c.job}" is no job of engine.json or of this department's settings.json`)
    })
  }
  return errs
}
// The whole unit standard on one pack. formulas: [{ id, header, file? }]. info: { dept, known: Set of units, allFormulaIds: Set (any department),
// otherQuickIds?: Map of the other packs' quick-action ids to their department, jobKeys: Set | null }. A pack with level "root" (ceo) may have no subs and needs neither sub coverage nor quick-action subs.
export function lintUnit(pack, formulas, info) {
  const errs = []
  const subs = asList(pack.subs)
  const root = pack.level === "root"
  const ids = formulas.map((f) => f.id).filter((x) => typeof x === "string")
  const idSet = new Set(ids)
  if (pack.level !== undefined && pack.level !== "root") errs.push('pack.level must be "root" when present')
  if (root) {
    const en = pack.keywords?.en
    if (!(Array.isArray(en) && en.length === 1 && en[0] === pack.name)) errs.push(`pack.keywords.en of the root unit must be exactly ["${pack.name}"]: it takes no words from the departments`)
  }
  // B. one home
  const homes = new Map(ids.map((id) => [id, []]))
  const listed = (where, list) => asList(list).forEach((id) => {
    if (!idSet.has(id)) errs.push(`${where}: formula ${id} has no file`)
    else homes.get(id).push(where === "pack.formulas" ? "pack" : where.replace(/^pack\.subs /, ""))
  })
  if (pack.formulas !== undefined && !Array.isArray(pack.formulas)) errs.push("pack.formulas must be an array")
  listed("pack.formulas", pack.formulas)
  for (const s of subs) listed(`pack.subs ${s.name}`, s.formulas)
  for (const [id, h] of homes) {
    if (!h.length) errs.push(`${id}: has no home (list it in one sub's formulas, or in pack.formulas)`)
    else if (h.length > 1) errs.push(`${id}: has two homes: ${h.join(", ")}`)
  }
  const subNames = new Set(subs.map((s) => s.name))
  for (const f of formulas) {
    const h = f.header ?? {}
    const e = (m) => errs.push(`${f.file ?? `${f.id}.md`}: ${m}`)
    // A. next
    if (h.next !== undefined) {
      if (!Array.isArray(h.next) || h.next.length > 3 || !h.next.every((x) => typeof x === "string")) e("next must be a list of up to 3 formula ids")
      else for (const n of h.next) {
        if (n === f.id) e(`next: "${n}" is the formula itself`)
        else if (!info.allFormulaIds.has(n)) e(`next: "${n}" is not a formula of any department`)
      }
    }
    // 3. the header's `subs` is a filter that has to include the home sub
    const home = homes.get(f.id) ?? []
    if (home.length === 1 && subNames.has(home[0]) && Array.isArray(h.subs) && !h.subs.includes(home[0])) e(`subs must include its home sub "${home[0]}"`)
  }
  // C. cards
  const ctx = { unit: info.dept ?? pack.name, known: info.known, formulaIds: idSet, jobKeys: info.jobKeys ?? null }
  errs.push(...lintCard(pack.card, "pack.card", ctx))
  for (const s of subs) if (s.word !== undefined && s.word !== "door") errs.push(`pack.subs ${s.name}: word must be "door" when present (its name routes only when it opens the prompt)`)
  for (const s of subs) errs.push(...lintCard(s.card, `pack.subs ${s.name} card`, { ...ctx, unit: s.name, sub: true }))
  // D. quick actions: each keeps its own id (the station log keys on it, and the board drops an action whose id is a
  // board formula), and is one kind: a formula (named by `formula`, or by an id that is itself a formula), a page or a tool
  const qs = asList(pack.quickActions)
  const seenQ = new Set()
  qs.forEach((q, i) => {
    const e = (m) => errs.push(`pack.quickActions[${i}]${nes(q?.id) ? ` ${q.id}` : ""}: ${m}`)
    if (!plainObj(q)) return e("must be an object")
    if (nes(q.id)) {
      if (seenQ.has(q.id)) e(`id ${q.id} is used twice (keep each action its own id and name the formula it runs in "formula")`)
      seenQ.add(q.id)
      // a stable slug: never positional, never another pack's id, never a formula the row does not run itself
      if (/^quick\.[a-z]+\.\d+$/.test(q.id)) e(`id ${q.id} is positional (give it a <dept>.<noun>.<verb> slug and keep the old id in "was")`)
      if (info.otherQuickIds?.has(q.id)) e(`id ${q.id} is also a quick action of ${info.otherQuickIds.get(q.id)} (ids are unique across all packs)`)
      const runsItself = idSet.has(q.id) && q.open === undefined && q.exec === undefined && (q.formula === undefined || q.formula === q.id)
      if (info.allFormulaIds?.has(q.id) && !runsItself) e(`id ${q.id} equals a formula id (give the action its own slug, e.g. ${q.id}.quick, and name the formula in "formula")`)
    }
    for (const k of ["tags", "was"]) if (q[k] !== undefined && !(Array.isArray(q[k]) && q[k].every(nes))) e(`${k} must be an array of non-empty strings`)
    const formula = q.formula !== undefined ? q.formula : nes(q.id) && idSet.has(q.id) ? q.id : undefined
    const kinds = [formula !== undefined ? "formula" : null, q.open !== undefined ? "open" : null, q.exec !== undefined ? "exec" : null].filter(Boolean)
    if (!kinds.length) e(nes(q.id) ? `id ${q.id} is not a formula (name the formula it runs in "formula", or make it a page with open or a tool with exec)` : "must be exactly one of a formula (formula, or an id that is a formula), a page (open) or a tool (exec); found none")
    if (kinds.length > 1) e(`must be exactly one of a formula, a page (open) or a tool (exec); found ${kinds.join(" + ")}`)
    if (formula !== undefined) {
      if (!nes(formula) || !idSet.has(formula)) e(`formula ${formula} is not a formula`)
      if (q.set !== undefined && !plainObj(q.set)) e("set must be an object")
      for (const k of ["prompt", "label_en", "label_ar"]) if (!nes(q[k])) e(`a formula action needs a non-empty ${k}`)
    }
    if (q.open !== undefined && typeof q.open !== "string") e("open must be a string")
    if (subs.length && !root && !(Array.isArray(q.subs) && q.subs.length && q.subs.every(nes))) e("subs must be a non-empty list of the subs it belongs to")
  })
  // E. coverage: three formulas and three quick actions per sub
  if (!root) for (const s of subs) {
    const own = [...homes.values()].filter((h) => h.length === 1 && h[0] === s.name).length
    if (own < 3) errs.push(`pack.subs ${s.name}: ${own} of its formulas ${own === 1 ? "has" : "have"} it as home, at least 3 needed`)
    const acts = qs.filter((q) => asList(q?.subs).includes(s.name)).length
    if (acts < 3) errs.push(`pack.subs ${s.name}: ${acts} quick action${acts === 1 ? "" : "s"} ${acts === 1 ? "names" : "name"} it in subs, at least 3 needed`)
  }
  // F. two formulas of one department may not claim one phrase (after the router's own folding)
  const claims = new Map()
  for (const f of formulas) for (const p of [...asList(f.header?.triggers?.en), ...asList(f.header?.triggers?.ar)]) {
    const k = norm(p)
    if (!k) continue
    if (!claims.has(k)) claims.set(k, { shown: String(p), ids: new Set() })
    claims.get(k).ids.add(f.id)
  }
  for (const { shown, ids: who } of claims.values()) if (who.size > 1) {
    const l = [...who].sort()
    errs.push(`trigger "${shown}" is claimed by ${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`)
  }
  return errs
}
// The inputs lintUnit needs from the tree: every unit name, every formula id, the jobs a cadence may name.
function unitLint(dept, pack, formulas) {
  const all = departments()
  const known = new Set(["ceo", ...all, ...all.flatMap((d) => asList(loadPack(d)?.subs).map((s) => s.name))])
  const allFormulaIds = new Set(all.flatMap((d) => loadFormulas(d).formulas.map((f) => f.id)))
  const engine = readJson(path.join(ROOT, ".claude", "engine.json"))?.jobs
  const keys = [...(engine && typeof engine === "object" ? Object.keys(engine).filter((k) => !k.startsWith("$")) : []), ...asList(deptJson(dept, "settings.json")?.jobs).map((j) => j?.key)]
  const otherQuickIds = new Map(all.filter((d) => d !== dept).flatMap((d) => asList(loadPack(d)?.quickActions).filter((q) => nes(q?.id)).map((q) => [q.id, d])))
  return lintUnit(pack, formulas, { dept, known, allFormulaIds, otherQuickIds, jobKeys: new Set(keys.filter(Boolean)) })
}
export function lint(dept, opts = {}) {
  const errors = []
  const pack = loadPack(dept)
  if (!pack) return [`departments/${dept}/pack.json missing or invalid`]
  const routes = new Set(asList(pack.routes).map((r) => r.id))
  const ledger = ledgerOf(pack)
  const { formulas, errors: parseErrors } = loadFormulas(dept)
  errors.push(...parseErrors)
  if (!formulas.length) errors.push(`${dept}: no formulas found`)
  for (const l of asList(pack.constraints)) if (typeof l !== "string" || !l.trim()) errors.push("pack.constraints must be non-empty strings")
  if (/^## Task/m.test(pack.formula?.en ?? "") === false) errors.push("pack.formula.en must be the frame (## Task first)")
  // `default: true` marks the sub the settings menu starts on: a boolean, on at most one sub
  const subList = asList(pack.subs)
  for (const x of subList) if (x?.default !== undefined && typeof x.default !== "boolean") errors.push(`pack.subs ${x.name}: default must be true or false`)
  const defaults = subList.filter((x) => x?.default === true).map((x) => x.name)
  if (defaults.length > 1) errors.push(`pack.subs: only one sub may be "default": true (found ${defaults.join(", ")})`)
  const seen = new Set()
  for (const f of formulas) {
    const h = f.header
    const e = (m) => errors.push(`${f.file}: ${m}`)
    if (typeof h.id !== "string" || !h.id.startsWith(`${dept}.`)) e(`id must start with "${dept}."`)
    else if (h.id + ".md" !== f.file) e(`id ${h.id} does not match the file name`)
    if (seen.has(h.id)) e(`duplicate id ${h.id}`)
    seen.add(h.id)
    if (!h.label?.en || !h.label?.ar) e("label needs en and ar")
    if (typeof h.icon !== "string" || !h.icon) e("icon missing")
    if (!routes.has(h.route)) e(`route "${h.route}" is not in the pack's routes (${[...routes].join(", ")})`)
    if (h.gate !== null && !ledger.gates.includes(h.gate)) e(`gate must be null${ledger.gates.length ? ` or one of ${ledger.gates.join(", ")}` : ` (the ${dept} ledger has no gates)`}`)
    if (!ROLES.includes(h.role)) e(`role must be one of ${ROLES.join(", ")}`)
    if (typeof h.board !== "boolean") e("board must be true or false")
    if (!RECORDS.includes(h.record)) e(`record must be one of ${RECORDS.join(", ")}`)
    if (typeof h.drive !== "number" || h.drive < 0 || h.drive > 1) e("drive must be a number from 0 to 1")
    if (typeof h.weight !== "number") e("weight must be a number")
    if (!h.when || typeof h.when !== "object") e("when must be an object")
    if (!asList(h.triggers?.en).length || !asList(h.triggers?.ar).length) e("triggers need en and ar lists")
    if (new RegExp("fa" + "ble", "i").test(JSON.stringify(h) + f.body)) e("never name the escalate model")
    const heads = [...f.body.matchAll(/^## (.+?)\s*$/gm)].map((m) => m[1])
    if (heads.join("|") !== HEADINGS.join("|")) e(`headings must be ${HEADINGS.join(" · ")} in that order (found: ${heads.join(" · ") || "none"})`)
    const declared = h.slots ?? {}
    const used = new Set([...(f.body + " " + JSON.stringify(h.intro ?? {})).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))
    for (const u of used) if (!declared[u]) e(`slot {{${u}}} is used but not declared`)
    const refd = new Set(used)
    for (const [n, s] of Object.entries(declared)) for (const r of slotRefs(s)) if (r !== n) refd.add(r)
    for (const [n, s] of Object.entries(declared)) {
      if (!refd.has(n) && !(Array.isArray(s.options) && s.options.some((o) => o.sets))) e(`slot "${n}" is declared but never used`)
      const k = slotKind(s)
      if (!k) e(`slot "${n}" has no known source (context, choice, options, json, argv, brand, exec, map, slug, value, ask, ref, mul, lane)`)
      for (const r of slotRefs(s)) if (!declared[r]) e(`slot "${n}" refers to undeclared slot {{${r}}}`)
      if (k === "argv" && !argvAllowed(s.argv.map((a) => (/\{\{\w+\}\}/.test(a) ? "x" : a)))) e(`slot "${n}": argv must be node + a script under the kun repo or ~/.claude`)
      if (k === "lane" && (!LANE_KINDS.includes(s.lane) || typeof s.of !== "string")) e(`slot "${n}": lane needs "lane" (${LANE_KINDS.join(" | ")}) and "of" (the type slot)`)
      if (k === "brand" && !BRAND_FIELDS.includes(s.field)) e(`slot "${n}": brand needs a field, one of ${BRAND_FIELDS.join(", ")}`)
      if (k === "exec") {
        const x = EXEC[s.exec]
        if (!x) e(`slot "${n}": exec "${s.exec}" is not allow-listed (${Object.keys(EXEC).join(", ")})`)
        else {
          const given = Object.keys(s.with ?? {})
          if (x.params.some((q) => !given.includes(q)) || given.some((q) => !x.params.includes(q))) e(`slot "${n}": exec "${s.exec}" takes exactly: ${x.params.join(", ")}`)
        }
      }
      if (k === "json" && !fs.existsSync(path.join(ROOT, s.json))) e(`slot "${n}": ${s.json} does not exist`)
      if (k === "choice" && s.default != null && !s.choice.includes(s.default)) e(`slot "${n}": default is not in the choice list`)
      if (h.record === "issue" && k === "context" && /^(project\.dir|media\.)/.test(s.context)) e(`record issue: slot "${n}" is a local path`)
    }
    for (const m of lintExtras(h, { subs: new Set(asList(pack.subs).map((x) => x.name)) })) e(m)
    for (const m of lintPrompt(h, f.body)) e(m)
    if (h.record === "issue" && LOCAL_PATH.test(f.body)) e("record issue: the body names a local path; use links")
    if (h.record === "issue") {
      // submit: "cdn" (default) = files go to work/<project>/<issue>/<file>; "comment" = the result is a reply on the issue
      if (h.submit === "comment") {
        if (!/reply on this issue/i.test(f.body.split("## Deliverable")[1] ?? "")) e('record issue: Deliverable must say "Reply on this issue" (submit: comment)')
      } else if (!/work\/\{\{project\}\}\/<issue number>\//.test(f.body)) e("record issue: Deliverable must say where to submit (work/<film>/<issue>/<file>)")
      if (h.submit !== undefined && !["cdn", "comment"].includes(h.submit)) e('submit must be "cdn" or "comment"')
      if (!declared.to) e('record issue: a work order needs a "to" slot (the assignee)')
    }
    if (ledger.adapter !== "produce") for (const [n, s] of Object.entries(declared)) if (/^project\./.test(s.context ?? "")) e(`slot "${n}": the ${dept} ledger has no projects`)
    if (h.when?.stage_in !== undefined) {
      if (!Array.isArray(h.when.stage_in) || !h.when.stage_in.length) e("when.stage_in must be a non-empty list of stage keys")
      else for (const k of unknownStages(h.when.stage_in, ledger.stages)) e(`when.stage_in: unknown stage "${k}" (${ledger.stages.join(", ")})`)
    }
    if (h.redirects) {
      for (const rr of Array.isArray(h.redirects) ? h.redirects : [h.redirects]) {
        const re = new RegExp("^" + String(rr?.to).replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace("{stage}", "[a-z]+") + "$")
        if (!formulas.some((x) => re.test(x.id))) e(`redirects.to ${rr?.to} matches no formula`)
      }
    }
  }
  errors.push(...lintData(dept, opts))
  for (const [i, q] of asList(pack.quickActions).entries()) {
    for (const m of lintExtras({ subs: q.subs, blocks: q.blocks }, { subs: new Set(asList(pack.subs).map((x) => x.name)) })) errors.push(`pack.quickActions[${i}]: ${m}`)
    if (q.triggers !== undefined && !(Array.isArray(q.triggers?.en ?? []) && Array.isArray(q.triggers?.ar ?? []))) errors.push(`pack.quickActions[${i}]: triggers must be {en: [], ar: []}`)
    if (q.open !== undefined && !(typeof q.open === "string" && q.open.startsWith("/"))) errors.push(`pack.quickActions[${i}]: open must be an app route starting with "/"`)
    if (q.exec !== undefined && !(q.exec && typeof q.exec === "object" && argvAllowed(q.exec.argv))) errors.push(`pack.quickActions[${i}]: exec.argv must be node + a script under the kun repo or ~/.claude`)
    if (q.lane !== undefined && typeof q.lane !== "string") errors.push(`pack.quickActions[${i}]: lane must be a string`)
  }
  errors.push(...lintPackExtras(pack, { formulaIds: seen, sources: new Set(asList(deptJson(dept, "settings.json")?.tabs).map((t) => t.source).filter(Boolean)) }))
  errors.push(...unitLint(dept, pack, formulas))
  const boardRoles = new Set(formulas.filter((f) => f.header.board).map((f) => f.header.role))
  for (const r of ROLES) if (!boardRoles.has(r)) errors.push(`no board formula with role "${r}"`)
  return errors
}

// ---- the formula matrix page ----------------------------------------------------------------------
export function matrix(dept) {
  const { formulas } = loadFormulas(dept)
  const rows = ["| Id | Label | Route | Role | Gate | Record | Board | Weight | Drive |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
  for (const f of formulas) {
    const h = f.header
    rows.push(`| \`${h.id}\` | ${h.label?.en} · ${h.label?.ar} | ${h.route} | ${h.role} | ${h.gate ?? "—"} | ${h.record} | ${h.board ? "yes" : "—"} | ${h.weight} | ${h.drive} |`)
  }
  return rows.join("\n")
}
// One sub-table per department that has a formulas/ folder, Video first.
export function matrixAll() {
  const depts = departments().filter((d) => fs.existsSync(path.join(ROOT, "departments", d, "formulas"))).sort((a, b) => (a === "video" ? -1 : b === "video" ? 1 : a.localeCompare(b)))
  return depts.map((d) => `### ${loadPack(d)?.title ?? d}\n\n${matrix(d)}`).join("\n\n")
}
const MARK_START = "{/* station:matrix:start */}"
const MARK_END = "{/* station:matrix:end */}"
function page() {
  const table = `${MARK_START}\n${matrixAll()}\n${MARK_END}`
  const file = path.join(ROOT, "content", "docs", "station.mdx")
  const text = readText(file)
  if (text == null || !text.includes(MARK_START) || !text.includes(MARK_END)) {
    console.log(table)
    return false
  }
  const a = text.indexOf(MARK_START)
  const b = text.indexOf(MARK_END) + MARK_END.length
  fs.writeFileSync(file, text.slice(0, a) + table + text.slice(b))
  console.log(`station: wrote the matrix into content/docs/station.mdx (${departments().filter((d) => fs.existsSync(path.join(ROOT, "departments", d, "formulas"))).length} departments)`)
  return true
}

// ---- tests ---------------------------------------------------------------------------------------
function runTests() {
  const FX = path.join(ROOT, ".claude", "scripts", "station.fixtures")
  const mk = (name) => makeCtx({ fixtures: path.join(FX, name), today: "2026-11-23" }) // a Monday
  let pass = 0
  const fails = []
  const t = (name, fn) => {
    try {
      const r = fn()
      if (r === false) throw new Error("false")
      pass++
      console.log(`  ok  ${name}`)
    } catch (e) {
      fails.push(name)
      console.log(`  FAIL ${name}: ${e.message}`)
    }
  }
  const eq = (a, b, m) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m ?? "expected"} ${JSON.stringify(b)}, got ${JSON.stringify(a)}`)
  }
  const ok = (c, m) => {
    if (!c) throw new Error(m)
  }
  const sd = JSON.parse(fs.readFileSync(path.join(FX, "none", "markets.json"), "utf8")).sd

  t("lint: every formula is valid", () => eq(lint("video"), []))
  t("lint: q, order, model, effort are validated (no escalate model)", () => {
    eq(lintExtras({ slots: { a: { ask: "x", q: { en: "A?", ar: "أ؟" } } }, order: ["a"], model: "opus", effort: "high" }), [])
    ok(lintExtras({ slots: { a: { ask: "x", q: { en: "A?" } } } }).length === 1, "q needs ar")
    ok(lintExtras({ slots: { a: { ask: "x" } }, order: ["b"] }).length === 1, "order names a known slot")
    ok(lintExtras({ slots: {}, model: "fa" + "ble" }).length === 1, "that model is refused")
    ok(lintExtras({ slots: {}, effort: "max" }).length === 1, "effort is low to xhigh")
  })
  t("questions: film.plan asks audience, market, cut in order, with the intro", () => {
    const r = questions(mk("none"), "video", "video.film.plan", { repo: "hogwarts" })
    eq(r.questions.map((x) => x.slot), ["audience", "market", "cut"])
    eq(r.questions[1].kind, "market")
    ok(r.questions.every((x) => x.q.en && x.q.ar), "q in both languages")
    eq(r.questions[0].default, "school owners and principals")
    eq(r.intro.en, "An intro film for Balqalam, made from real app screens. Three quick questions to shape it.")
    eq(r.intro.ar, r.intro.en, "the video department works in English: ar carries the English text")
    eq(r.lang, "en")
    eq(questions(mk("none"), "video", "video.order.blender", { repo: "hogwarts" }).intro, null)
  })
  t("questions: cut options carry sets; default is the one matching the slot defaults", () => {
    const c = questions(mk("none"), "video", "video.film.plan", { repo: "hogwarts" }).questions[2]
    eq(c.options.length, 4)
    eq(c.options[1].sets, { platform: "Instagram", format: "vertical 9:16, mobile", length: "about 1:00" })
    ok(c.options.every((o) => o.label.en && o.label.ar), "labels")
    eq([c.default, c.current], ["film-2min-facebook", "film-2min-facebook"])
  })
  t("fill: cut sets expand; an explicit --set beats them", () => {
    const f = fill(mk("none"), "video", "video.film.plan", { repo: "hogwarts", set: { new: "1", cut: "reel-1min-instagram" } })
    ok(/Instagram · vertical 9:16, mobile · about 1:00/.test(f.prompt), "reel sets")
    eq(f.missing.includes("cut"), false)
    const g = fill(mk("none"), "video", "video.film.plan", { repo: "hogwarts", set: { new: "1", cut: "reel-1min-instagram", length: "about 0:30" } })
    ok(/Instagram · vertical 9:16, mobile · about 0:30/.test(g.prompt), "explicit length wins")
    const q = questions(mk("none"), "video", "video.film.plan", { repo: "hogwarts", set: { cut: "film-2min-youtube" } })
    ok(!q.questions.some((x) => x.slot === "cut"), "answered cut is dropped")
  })
  t("lint: options, sets and intro are validated; a selector with sets may be unused in the body", () => {
    eq(lintExtras({ slots: { p: { choice: ["a", "b"] }, c: { options: [{ value: "x", label: { en: "X", ar: "س" }, sets: { p: "b" } }] } }, intro: { en: "i", ar: "ا" } }), [])
    ok(lintExtras({ slots: { c: { options: [{ value: "x", sets: { nope: "1" } }] } } }).length === 1, "unknown set slot")
    ok(lintExtras({ slots: { p: { choice: ["a"] }, c: { options: [{ value: "x", sets: { p: "z" } }] } } }).length === 1, "set value not in choice")
    ok(lintExtras({ slots: {}, intro: { en: "i" } }).length === 1, "intro needs ar")
  })
  t("questions: market options carry sd and sa with price; --set drops a slot", () => {
    const m = questions(mk("none"), "video", "video.film.plan", { repo: "hogwarts" }).questions[1]
    ok(m.options.some((o) => o.value === "sd") && m.options.some((o) => o.value === "sa"), "sd and sa")
    ok(/Saudi/.test(m.options.find((o) => o.value === "sa").label.en) && /SAR/.test(m.options.find((o) => o.value === "sa").label.en), "Saudi label")
    eq(m.current, "sd")
    const r = questions(mk("none"), "video", "video.film.plan", { repo: "hogwarts", set: { audience: "teachers", market: "sa" } })
    ok(!r.questions.some((x) => x.slot === "audience" || x.slot === "market"), "set slots are dropped")
  })
  t("questions: ask slots are free text; --set market re-fills price and currency", () => {
    const o = questions(mk("none"), "video", "video.order.blender", { repo: "hogwarts" }).questions
    eq(o.map((x) => [x.slot, x.kind, x.options.length]), [["scene", "ask", 0], ["to", "ask", 0]])
    const f = fill(mk("none"), "video", "video.film.plan", { repo: "hogwarts", set: { market: "sa" } })
    ok(/24 SAR/.test(f.prompt), "SAR price")
    eq([f.model, f.effort], ["opus", "high"])
  })
  t("board, no project: start is the new film; at most three options in role order", () => {
    const b = board(mk("none"), "video", { repo: "hogwarts", login: "abdout" })
    eq(b.options.find((o) => o.role === "start")?.id, "video.film.plan")
    ok(b.options.length >= 1 && b.options.length <= 3, "0-3 options")
    const order = b.options.map((o) => ROLES.indexOf(o.role))
    eq(order, [...order].sort((x, y) => x - y), "role order")
    ok(b.options.every((o) => o.id && o.label_en && o.label_ar && o.icon && o.route && o.record && Array.isArray(o.why) && o.set), "option fields")
    ok(b.ms < 2000, "under 2 s")
  })
  t("board, film waiting at the script gate: waiting is the script review", () => {
    const b = board(mk("script-gate"), "video", { repo: "hogwarts", login: "abdout" })
    eq(b.options[0].role, "waiting")
    eq(b.options[0].id, "video.gate.script")
    ok(b.options[0].score >= 5, "waiting weight")
    eq(b.options[0].set.project, "hogwarts-demo-v001")
    ok(b.options.some((o) => o.id === "video.film.continue"), "continue is offered")
  })
  t("board, a work order assigned to the login: waiting is the pickup", () => {
    const b = board(mk("assigned"), "video", { repo: "hogwarts", login: "sedon" })
    eq(b.options[0].id, "video.order.pickup")
    ok(b.options[0].set.issue_url.startsWith("https://github.com/"), "issue link")
  })
  t("board --health red: tools check holds the start slot, nothing needs tools", () => {
    const b = board(mk("script-gate"), "video", { repo: "hogwarts", login: "abdout", health: "red" })
    eq(b.options.filter((o) => o.role === "start")[0].id, "video.tools.check")
    ok(!b.options.some((o) => ["video.film.continue", "video.reel.footage", "video.versions.fanout"].includes(o.id)), "no tool formula")
  })
  t("board, the profile hides a formula", () => {
    const ctx = mk("hidden")
    const b = board(ctx, "video", { repo: "hogwarts", login: "abdout" })
    ok(!b.options.some((o) => o.id === "video.film.plan"), "hidden formula is gone")
  })
  t("fill video.film.plan, hogwarts + sd: five headings in order, price from markets.json, no token left", () => {
    const r = fill(mk("none"), "video", "video.film.plan", { repo: "hogwarts", login: "abdout", set: { market: "sd" } })
    const heads = [...r.prompt.matchAll(/^## (.+)$/gm)].map((m) => m[1])
    eq(heads, HEADINGS)
    ok(r.prompt.includes(`${sd.price} ${sd.currency}`), "price and currency")
    ok(!r.prompt.includes("{{"), "no token")
    eq(r.missing, [])
    eq(r.route, "plan")
    ok(r.prompt.includes("Stop at every human gate"), "pack constraints appended")
    ok(r.prompt.startsWith("## Task"), "starts at Task")
  })
  t("fill a work order: no local path in References, links only, record issue", () => {
    const r = fill(mk("script-gate"), "video", "video.order.blender", { repo: "hogwarts", login: "abdout", set: { to: "sedon", scene: "classroom scene" } })
    eq(r.record, "issue")
    eq(r.missing, [])
    ok(r.prompt.includes("for sedon · ordered by abdout"), "assignee and orderer")
    const refs = r.prompt.split("## References")[1].split("## Constraints")[0]
    ok(!LOCAL_PATH.test(refs), "no local path")
    ok(/https:\/\/cdn\.databayt\.org\/work\//.test(refs), "CDN links")
    ok(r.prompt.includes("work/hogwarts-demo-v001/<issue number>/"), "where to submit")
    ok(Array.isArray(r.uploads) && r.uploads.length >= 2, "uploads listed for the app")
  })
  t("fill --project pins the film for context, refs, uploads and redirects; an unknown id is missing, never another film", () => {
    const ctx = mk("two-open")
    const base = { repo: "hogwarts", login: "abdout", set: { to: "sedon", scene: "x" } }
    const open = fill(ctx, "video", "video.order.blender", base) // unpinned: the first open film
    ok(open.prompt.includes("Film: hogwarts-first-v001"), "unpinned = first open")
    for (const how of [{ project: "hogwarts-second-v002" }, { set: { ...base.set, project: "hogwarts-second-v002" } }]) {
      const r = fill(ctx, "video", "video.order.blender", { ...base, ...how })
      ok(r.prompt.includes("Film: hogwarts-second-v002"), "context value")
      ok(r.prompt.includes("work/hogwarts-second-v002/ref/03-script/script.md"), "ref link")
      ok(!r.prompt.includes("hogwarts-first-v001"), "nothing from the other film")
      ok(r.uploads.length >= 1 && r.uploads.every((u) => u.key.startsWith("work/hogwarts-second-v002/") && u.local.includes("hogwarts-second-v002")), "uploads")
      eq(r.missing, [])
    }
    const rd = fill(ctx, "video", "video.film.continue", { repo: "hogwarts", login: "abdout", project: "hogwarts-second-v002" })
    eq(rd.id, "video.stage.assets", "redirect follows the pinned film's stage")
    const bad = fill(ctx, "video", "video.order.blender", { ...base, project: "hogwarts-nope-v009" })
    ok(bad.missing.includes("project"), "unknown id reported")
    ok(!bad.prompt.includes("hogwarts-first-v001") && !bad.prompt.includes("hogwarts-second-v002"), "no other film used")
  })
  t("fill: an unfillable slot is reported, never silent", () => {
    const r = fill(mk("script-gate"), "video", "video.order.blender", { repo: "hogwarts", login: "abdout" })
    ok(r.missing.includes("scene") && r.missing.includes("to"), "scene and to are missing")
    ok(r.prompt.includes("[unfilled: scene]"), "visible marker")
  })
  t("fill video.film.continue redirects to the current stage's formula", () => {
    const r = fill(mk("script-gate"), "video", "video.film.continue", { repo: "hogwarts", login: "abdout" })
    eq(r.redirected_from, "video.film.continue")
    eq(r.id, "video.stage.storyboard")
    ok(r.prompt.includes("hogwarts-demo-v001"), "project id")
    ok(/\.mjs advance hogwarts-demo-v001 storyboard/.test(r.prompt), "advance command")
  })
  t("fill video.film.plan with a same-type film already open redirects; --set new=1 does not", () => {
    const a = fill(mk("script-gate"), "video", "video.film.plan", { repo: "hogwarts", login: "abdout" })
    eq(a.redirected_from, "video.film.plan")
    const b = fill(mk("script-gate"), "video", "video.film.plan", { repo: "hogwarts", login: "abdout", set: { new: "1" } })
    eq(b.redirected_from, null)
  })
  t("fill a gate formula without a login reports it", () => {
    const r = fill(mk("script-gate"), "video", "video.gate.script", { repo: "hogwarts" })
    ok(r.missing.includes("login"), "login missing")
  })
  t("match: Arabic request for an intro video goes to the new film", () => {
    const m = match(mk("none"), "video", "فيديو تعريفي لهوغورتس السودان", "hogwarts")
    eq(m.id, "video.film.plan")
    ok(m.confidence >= 0.7, "confidence")
    eq(m.dept, null)
  })
  t("match: a text that names another department sets dept", () => {
    const m = match(mk("none"), "video", "write a sales proposal for a school", "hogwarts")
    eq(m.dept, "sales")
    eq(m.id, "sales.proposal.write") // the other department's own formula, since 2026-11-22
    const a = match(mk("none"), "video", "اعمل عرض مبيعات لمدرسة", "hogwarts")
    eq(a.dept, "sales")
  })
  t("match: a stage word reaches its stage; nonsense matches nothing", () => {
    eq(match(mk("none"), "video", "run the qa stage please", "").id, "video.stage.qa")
    eq(match(mk("none"), "video", "zzz qqq", "").id, null)
  })
  t("argv sources: only node + a script under the kun repo or ~/.claude", () => {
    ok(argvAllowed(["node", "~/.claude/skills/produce/scripts/produce.mjs", "list"]), "produce is allowed")
    ok(!argvAllowed(["bash", "-c", "ls"]), "bash is not")
    ok(!argvAllowed(["node", "/tmp/x.mjs"]), "a script elsewhere is not")
    ok(!argvAllowed(["node", "~/.claude/../x.mjs"]), "a path out of ~/.claude is not")
  })
  t("every order names the person it is for and who ordered it", () => {
    for (const k of ["blender", "capture", "script", "voice", "review"]) {
      const r = fill(mk("script-gate"), "video", `video.order.${k}`, { repo: "hogwarts", login: "abdout", set: { to: "sedon", scene: "x", flow: "x" } })
      ok(r.prompt.includes("for sedon · ordered by abdout"), `${k}: assignee and orderer`)
      ok(!r.missing.includes("to") && !r.missing.includes("login"), `${k}: to and login filled`)
    }
  })
  t("board: the fan-out is absent while the film is at visual, present at edit", () => {
    const v = board(mk("visual"), "video", { repo: "hogwarts", login: "abdout" })
    ok(!v.options.some((o) => o.id === "video.versions.fanout"), "absent at visual")
    const e = board(mk("edit"), "video", { repo: "hogwarts", login: "abdout" })
    ok(e.options.some((o) => o.id === "video.versions.fanout"), "present at edit")
    eq(match(mk("visual"), "video", "all versions", "hogwarts").id, null)
    eq(match(mk("edit"), "video", "all versions", "hogwarts").id, "video.versions.fanout")
  })
  t("lint rejects an unknown stage key in when.stage_in", () => {
    eq(unknownStages(["audio", "nonsense"]), ["nonsense"], "unknown stage found")
    const f = loadFormulas("video").formulas.find((x) => x.id === "video.versions.fanout")
    eq(unknownStages(f.header.when.stage_in), [], "shipped keys are valid")
    ok(!f.header.when.stage_in.includes("visual"), "per-variant stages only")
  })
  t("board: no weekly tools check (a Sunday, green); orange offers it; red holds the start slot", () => {
    const sun = makeCtx({ fixtures: path.join(FX, "none"), today: "2026-11-22" })
    ok(!board(sun, "video", { repo: "hogwarts", login: "abdout" }).options.some((o) => o.id === "video.tools.check"), "not on green")
    const org = board(mk("script-gate"), "video", { repo: "hogwarts", login: "abdout", health: "orange" })
    eq(org.options.find((o) => o.role === "start")?.id, "video.tools.check")
  })
  t("board: with a film open the start option is New film carrying set.new; without one it keeps its label", () => {
    const o = board(mk("script-gate"), "video", { repo: "hogwarts", login: "abdout" }).options.find((x) => x.id === "video.film.plan")
    ok(o, "offered")
    eq(o.label_en, "New film")
    eq(o.label_ar, "New film", "the video department works in English")
    eq(o.set.new, "1")
    const n = board(mk("none"), "video", { repo: "hogwarts", login: "abdout" }).options.find((x) => x.id === "video.film.plan")
    eq(n.label_en, "Intro film")
    ok(n.set.new === undefined, "no new flag")
    eq(fill(mk("script-gate"), "video", "video.film.plan", { repo: "hogwarts", login: "abdout", set: { new: "1" } }).redirected_from, null)
  })
  // ---- sales: the second department on the contract (invented ids, no customer data) ----
  const sa = JSON.parse(fs.readFileSync(path.join(FX, "sales-none", "markets.json"), "utf8")).sa
  t("lint: both departments pass, and plain lint covers every department with formulas", () => {
    eq(lint("sales"), [])
    eq(lint("video"), [])
    const withFormulas = departments().filter((d) => fs.existsSync(path.join(ROOT, "departments", d, "formulas")))
    ok(withFormulas.includes("sales") && withFormulas.includes("video"), "both found")
  })
  t("ledger: video keeps produce, sales declares none", () => {
    eq(ledgerOf(loadPack("video")).adapter, "produce")
    eq(ledgerOf(loadPack("sales")).adapter, "funnel")
    eq(ledgerOf(loadPack("sales")).gates.length, 8)
    eq(ledgerOf({}).adapter, "none")
  })
  t("board, sales with no issues: three next/start options, best drive first within a role", () => {
    const b = board(mk("sales-none"), "sales", { login: "abdout" })
    eq(b.options.length, 3)
    ok(b.options.every((o) => o.role === "next" || o.role === "start"), "no waiting without an order")
    eq(b.options.map((o) => o.id), ["sales.followup.today", "sales.payment.collect", "sales.quote.school"])
    const order = b.options.map((o) => ROLES.indexOf(o.role))
    eq(order, [...order].sort((x, y) => x - y), "role order")
    const next = b.options.filter((o) => o.role === "next").map((o) => o.score)
    eq(next, [...next].sort((x, y) => y - x), "score order inside a role")
    ok(b.options.every((o) => o.why.some((w) => w.startsWith("drive"))), "drive explains each")
    ok(b.options.every((o) => o.id && o.label_en && o.label_ar && o.icon && o.route && o.record && Array.isArray(o.why) && o.set), "option fields")
  })
  // ---- the sprint signal reads departments/sprint.json (a fixture sprint.json here), never a milestone ----
  const hasSprint = (b, id) => b.options.find((o) => o.id === id)?.why.find((w) => w.startsWith("sprint:"))
  t("sprintTasks: this department's open tasks of the sprint holding the date, with the header", () => {
    const r = sprintTasks(mk("sprint"), "sales")
    eq(r.sprint.number, 2)
    eq([r.sprint.start, r.sprint.end, r.sprint.goal.en], ["2026-11-22", "2026-12-05", "First money."])
    eq(r.tasks.map((k) => k.id), ["s2-01", "s2-04"], "closed and other departments are out")
    eq(sprintTasks(mk("sprint"), "sales", "", { closed: true }).tasks.map((k) => k.id), ["s2-01", "s2-02", "s2-04"])
  })
  t("sprintTasks: the repo filter keeps tasks of that repo or needing it", () => {
    eq(sprintTasks(mk("sprint"), "sales", "kun").tasks.map((k) => k.id), ["s2-01"])
    eq(sprintTasks(mk("sprint"), "sales", "mkan").tasks.map((k) => k.id), ["s2-04"], "needs counts")
    eq(sprintTasks(mk("sprint"), "sales", "souq").tasks, [])
  })
  t("sprintTasks: no sprint file, or a date outside every sprint, is null and empty, no crash", () => {
    eq(sprintTasks(mk("none"), "sales"), { sprint: null, tasks: [] })
    eq(sprintTasks(makeCtx({ fixtures: path.join(FX, "sprint"), today: "2027-03-01" }), "sales"), { sprint: null, tasks: [] })
  })
  t("board sprint: a task naming the formula turns the signal on, and why says which task and issue", () => {
    const b = board(mk("sprint"), "sales", {})
    eq(hasSprint(b, "sales.proposal.write"), "sprint: s2-01 kun#77")
    ok(b.options.find((o) => o.id === "sales.proposal.write").score >= 3, "weighted")
  })
  t("board sprint: every task says whether it is private (the app keeps a private title out of a prompt)", () => {
    const tasks = board(mk("sprint"), "sales", {}).sprint.tasks
    ok(tasks.length > 0 && tasks.every((k) => typeof k.private === "boolean"), "a boolean on each")
  })
  t("board sprint: a closed task, or another department's, does not turn it on", () => {
    const b = board(mk("sprint"), "sales", {})
    ok(!b.options.some((o) => o.id === "sales.lead.qualify" && hasSprint(b, o.id)), "closed task")
    ok(!b.options.some((o) => o.id === "sales.leads.find" && hasSprint(b, o.id)), "video task naming a sales formula")
  })
  t("board sprint: a task with no formula matches by a trigger phrase in its title", () => {
    const b = board(mk("sprint"), "sales", {})
    eq(hasSprint(b, "sales.quote.school"), "sprint: s2-04")
  })
  t("board sprint: the repo filter limits the tasks that count", () => {
    const b = board(mk("sprint"), "sales", { repo: "souq" })
    ok(!b.options.some((o) => hasSprint(b, o.id)), "no souq task, no signal")
  })
  t("board sprint: no sprint file means sprint null and no signal; an out-of-range date too", () => {
    const b = board(mk("sales-none"), "sales", { login: "abdout" })
    eq(b.sprint, null)
    ok(!b.options.some((o) => hasSprint(b, o.id)), "no signal")
    eq(board(makeCtx({ fixtures: path.join(FX, "sprint"), today: "2027-03-01" }), "sales", {}).sprint, null)
  })
  t("board json carries the sprint block: header, goal in both languages, this department's tasks with the closed ones", () => {
    const s = board(mk("sprint"), "sales", {}).sprint
    eq([s.number, s.title, s.start, s.end], [2, "Sprint 2", "2026-11-22", "2026-12-05"])
    eq(s.goal, { en: "First money.", ar: "أول دخل." })
    eq(s.tasks.map((k) => [k.id, k.state]), [["s2-01", "open"], ["s2-02", "closed"], ["s2-04", "open"]])
    eq(Object.keys(s.tasks[0]), ["id", "title", "formula", "issue", "owner", "points", "due", "state", "private"])
  })
  t("board, sales with an open issue assigned to the login: waiting is the pickup", () => {
    const b = board(mk("sales-assigned"), "sales", { login: "ali" })
    eq(b.options[0].role, "waiting")
    eq(b.options[0].id, "sales.order.pickup")
    ok(b.options[0].set.issue_url.startsWith("https://github.com/"), "issue link")
    ok(b.options[0].score >= 5, "waiting weight")
    ok(b.options.length <= 3, "at most three")
  })
  t("fill sales.quote.school: 48 students in the Saudi market, total from markets.json, five headings", () => {
    const r = fill(mk("sales-none"), "sales", "sales.quote.school", { login: "abdout", set: { students: "48", market: "sa" } })
    const heads = [...r.prompt.matchAll(/^## (.+)$/gm)].map((m) => m[1])
    eq(heads, HEADINGS)
    const total = Math.round(sa.price * 48 * 100) / 100
    ok(r.prompt.includes(`Total for the year: ${total} ${sa.currency}`), "total = price x students, no minimum")
    ok(r.prompt.includes(`${sa.price} ${sa.currency} per student`), "unit price")
    ok(r.prompt.includes(`instalments of ${total * 0.25} ${sa.currency}`), "four 25% instalments")
    eq(r.missing, ["record_id"])
    ok(r.prompt.includes("[unfilled: record_id]"), "the asked slot is visible, not silent")
    ok(!r.prompt.replace("[unfilled: record_id]", "").includes("{{"), "no other token left")
    ok(r.prompt.includes("explicit yes") || r.prompt.includes("Nothing is sent"), "pack constraints appended")
    eq(r.route, "do")
    eq(r.record, "none")
  })
  t("fill sales.quote.school: the total follows the market (no hardcoded figure)", () => {
    const rw = JSON.parse(fs.readFileSync(path.join(FX, "sales-none", "markets.json"), "utf8")).rw
    const r = fill(mk("sales-none"), "sales", "sales.quote.school", { set: { students: "10", market: "rw", record_id: "crm-000" } })
    ok(r.prompt.includes(`${Math.round(rw.price * 10 * 100) / 100} ${rw.currency}`), "10 students in rw")
    eq(r.missing, [])
  })
  t("match: an Arabic follow-up phrase goes to the follow-up formula", () => {
    const m = match(mk("sales-none"), "sales", "من أتابع اليوم؟", "")
    eq(m.id, "sales.followup.today")
    ok(m.confidence >= 0.7, "confidence")
    eq(match(mk("sales-none"), "sales", "عرض سعر لمدرسة", "").id, "sales.quote.school")
    eq(match(mk("sales-none"), "sales", "اقترح مدارس نتواصل معها", "").id, "sales.leads.find")
    eq(match(mk("sales-none"), "sales", "zzz qqq", "").id, null)
  })
  t("a sales work order has no local path, names its assignee, records to an issue", () => {
    const r = fill(mk("sales-none"), "sales", "sales.order.call", { login: "abdout", set: { to: "ali", record_id: "crm-000" } })
    eq(r.record, "issue")
    eq(r.missing, [])
    ok(r.prompt.includes("for ali · ordered by abdout"), "assignee and orderer")
    ok(!LOCAL_PATH.test(r.prompt), "no local path")
    ok(!("uploads" in r), "nothing to upload")
    ok(/Reply on this issue/.test(r.prompt.split("## Deliverable")[1]), "says where to reply")
    ok(r.prompt.includes("crm-000"), "the CRM record id is the only reference to the school")
    const lacking = fill(mk("sales-none"), "sales", "sales.order.call", { login: "abdout" })
    ok(lacking.missing.includes("to") && lacking.missing.includes("record_id"), "to and record id are asked")
  })
  t("record: film is a valid record, carried by lint, board, fill and the page", () => {
    eq(RECORDS, ["none", "issue", "film"])
    eq(loadFormulas("video").formulas.find((f) => f.id === "video.film.plan").header.record, "film")
    eq(fill(mk("none"), "video", "video.film.plan", { repo: "hogwarts", login: "abdout" }).record, "film")
    eq(board(mk("none"), "video", { repo: "hogwarts", login: "abdout" }).options.find((o) => o.id === "video.film.plan").record, "film")
    ok(/video\.film\.plan` \|[^\n]*\| film \|/.test(matrix("video")), "the matrix shows film")
    eq(lint("video"), [], "film needs no to slot and no submit line")
  })
  t("orders by label: for:<login> counts like an assignee, in any department", () => {
    eq(board(mk("order-label"), "video", { repo: "hogwarts", login: "sedon" }).options[0].id, "video.order.pickup")
    ok(!board(mk("order-label"), "video", { repo: "hogwarts", login: "ali" }).options.some((o) => o.id === "video.order.pickup"), "someone else's label is not mine")
    eq(board(mk("order-assignee"), "video", { repo: "hogwarts", login: "sedon" }).options[0].id, "video.order.pickup")
    const b = board(mk("sales-label"), "sales", { login: "ali" })
    eq(b.options[0].id, "sales.order.pickup")
    ok(b.options[0].set.issue_url.endsWith("/issues/51"), "the labelled issue")
    eq(pickAssigned([{ number: 1, labels: ["for:sedon"] }, { number: 2, assignees: [{ login: "SEDON" }] }, { number: 3, labels: ["for:ali"] }], "sedon").map((i) => i.number), [1, 2])
  })
  t("look gate: a film with the visual stage done and no look approval shows the look review waiting", () => {
    const b = board(mk("look-gate"), "video", { repo: "hogwarts", login: "abdout" })
    eq(b.options[0].role, "waiting")
    eq(b.options[0].id, "video.gate.look")
    eq(b.options[0].set.gate, "look")
    ok(!board(mk("edit"), "video", { repo: "hogwarts", login: "abdout" }).options.some((o) => o.id === "video.gate.look"), "an approved look is not waiting")
    const r = fill(mk("look-gate"), "video", "video.gate.look", { repo: "hogwarts", login: "abdout" })
    ok(r.prompt.includes("approve hogwarts-demo-v001 --gate look"), "the look approve command")
    eq(r.missing, [])
  })
  t("match: a hand-over sentence picks the work order and returns the captured values", () => {
    const m = match(mk("none"), "video", "give the classroom scene to sedon", "hogwarts")
    eq(m.id, "video.order.blender")
    eq(m.set, { to: "sedon", scene: "the classroom scene" })
    ok(m.confidence >= 0.9, "confidence")
    eq(match(mk("none"), "video", "assign the voiceover to Ali", "hogwarts").id, "video.order.voice")
    eq(match(mk("none"), "video", "hand the script for scene two to ali", "hogwarts").id, "video.order.script")
    const c = match(mk("none"), "video", "send the phone capture of attendance to sedon", "hogwarts")
    eq(c.id, "video.order.capture")
    eq(c.set.flow, "the phone capture of attendance")
    eq(match(mk("none"), "video", "give the review of the render to ali", "hogwarts").id, "video.order.review")
    const ar = match(mk("none"), "video", "اعط مشهد الفصل لـsedon", "hogwarts")
    eq(ar.id, "video.order.blender")
    eq(ar.set.to, "sedon")
    eq(ar.set.scene, "مشهد الفصل")
    eq(match(mk("none"), "video", "سلّم السكربت إلى ali", "hogwarts").id, "video.order.script")
    const call = match(mk("sales-none"), "sales", "give the visit to ali", "")
    eq(call.id, "sales.order.call")
    eq(call.set, { to: "ali", action: "visit" })
    eq(match(mk("none"), "video", "send someone to visit", "").id, null, "no piece, no hand-over")
  })
  t("match: text naming another department is matched in that department, with dept set", () => {
    const m = match(mk("none"), "video", "sales quote a school for 48 students", "")
    eq(m.dept, "sales")
    eq(m.id, "sales.quote.school")
    ok(m.confidence > 0.5, "confidence")
    const n = match(mk("none"), "video", "sales zzz qqq", "")
    eq(n.dept, "sales")
    eq(n.id, null)
    eq(match(mk("none"), "video", "فيديو تعريفي", "").dept, null)
  })
  t("match: a sub whose name is an everyday word routes by it only when the prompt is addressed to it", () => {
    const to = (dept, text) => match(mk("none"), dept, text, "").dept
    eq(to("tech", "run this script and tell me what it prints"), null, "mid-sentence the name is an ordinary word")
    eq(to("tech", "script fails on line three"), null, "a plain opening word is not an address")
    eq(to("tech", "script-based check of the login page"), null, "a hyphenated word is not an address")
    eq(to("tech", "script - the words for the intro"), "video", "a hyphen with a space after it is")
    eq(to("tech", "شغّل هذا السكربت الآن"), null, "the Arabic title too")
    eq(to("tech", "script: the words for the intro"), "video", "the name and a separator")
    eq(to("tech", "script"), "video", "the name alone")
    eq(to("tech", "السكربت، اكتب المقدمة"), "video", "the Arabic title and a separator")
    eq(to("tech", "write the film script for the intro"), "video", "a keyword of the sub routes anywhere")
    eq(to("video", "script: the words for the intro"), null, "addressed to a sub of the department it was typed in")
  })
  t("match: the root unit is reached by address, and a prompt typed in it never leaves", () => {
    const m = (dept, text) => match(mk("none"), dept, text, "")
    eq(m("business", "ceo, what next?").dept, "ceo", "addressed, even past the words of the department it was typed in")
    eq(m("tech", "ceo: allocate the week across departments").id, "ceo.week.allocate", "the address, then its formula")
    ok(m("sales", "the school's CEO asked for a quote").dept !== "ceo", "its name mid-sentence is an ordinary word")
    ok(m("sales", "CEO of the school asked for a quote").dept !== "ceo", "a plain opening word is not an address")
    const inside = m("ceo", "split this order across sales and tech")
    eq([inside.id, inside.dept], ["ceo.order.split", null], "typed in the root unit, department words do not move it")
  })
  t("--page: one sub-table per department that has formulas", () => {
    const all = matrixAll()
    ok(/### Video/.test(all) && /### Sales/.test(all), "a heading per department")
    for (const d of ["video", "sales"]) for (const f of loadFormulas(d).formulas) ok(all.includes("`" + f.id + "`"), `${f.id} in the page`)
    ok(all.indexOf("### Video") < all.indexOf("### Sales"), "Video first")
  })
  t("exec: the plan formula reads the open projects at fill time, from a fixed allow-listed command", () => {
    const r = fill(mk("script-gate"), "video", "video.film.plan", { repo: "hogwarts", login: "abdout", set: { new: "1" } })
    ok(r.prompt.includes("Open projects (hogwarts line): hogwarts-demo-v001 (intro, in-production, next storyboard, sd-ar+sd-en)"), "compact projects line")
    eq(r.missing, [])
    ok(fill(mk("none"), "video", "video.film.plan", { repo: "hogwarts", login: "abdout" }).prompt.includes("Open projects (hogwarts line): none open"), "no projects, no output: the default")
    const ctx = mk("script-gate")
    eq(execSlot(ctx, { exec: "projects" }, { line: "hogwarts" })?.startsWith("hogwarts-demo-v001"), true)
    eq(execSlot(ctx, { exec: "rm" }, { line: "hogwarts" }), null, "an id that is not allow-listed never runs")
    eq(execSlot(ctx, { exec: "projects" }, { line: "x; rm -rf ~" }), null, "a parameter with shell characters never runs")
    eq(execSlot(ctx, { exec: "projects" }, {}), null, "a missing parameter never runs")
    eq(Object.keys(EXEC), ["projects", "status"])
    eq(compactProjects("[]"), "none open")
    eq(compactProjects("not json"), "none open")
    eq(compactProjects(JSON.stringify([{ id: "a", status: "done" }, { id: "b", category: "intro", status: "draft", next: "brief", variants: ["sd-ar"] }])), "b (intro, draft, next brief, sd-ar)")
    eq(compactStatus(JSON.stringify({ id: "a", next: "script", stage_list: [{ key: "request", done: true }, { key: "script", done: false }] })), "a: 1/14 stages done (request); next script")
  })
  t("lint: an exec slot must name an allow-listed id with exactly its parameters; a brand slot needs a known field", () => {
    const f = loadFormulas("video").formulas.find((x) => x.id === "video.film.plan")
    eq(f.header.slots.projects, { exec: "projects", with: { line: "{{line}}" }, default: "none open" })
    ok(!Object.keys(EXEC).includes("sh"), "no shell entry")
    eq(BRAND_FIELDS, ["logo", "fonts", "palette", "voice", "direction"])
  })
  t("brand: logo, fonts, palette, voice fill from brand-kit.json production.<identity>; links in an order, a path elsewhere", () => {
    const kit = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "media", "brand-kit.json"), "utf8"))
    const b = kit.production.balqalam.video
    eq(brandField(kit, "balqalam", "palette"), `canvas ${b.canvas} · ink ${b.ink} · accent ${b.accent} · soft accent ${b.accentSoft} · caption background ${b.captionBg} · caption ink ${b.captionInk}`)
    ok(/^Arabic headline thmanyah-serif-display-900 · Arabic body thmanyah-sans-500 · Latin Geist$/.test(brandField(kit, "balqalam", "fonts")), "fonts without the file extension")
    eq(brandField(kit, "balqalam", "voice"), "house-ar")
    eq(brandField(kit, "balqalam", "logo", { link: true }), "https://github.com/databayt/kun/blob/main/public/brands/hogwarts.png")
    eq(brandField(kit, "balqalam", "logo"), path.join(ROOT, "public/brands/hogwarts.png"))
    ok(!/TODO/.test(brandField(kit, "hogwarts", "voice") + brandField(kit, "hogwarts", "direction")), "TODO text is never passed on")
    eq(brandField(kit, "nobody", "palette"), null)
    eq(brandField({ production: { x: { status: "draft", logo: "a.png" } } }, "x", "logo"), null, "a draft identity is never guessed")
    const o = fill(mk("script-gate"), "video", "video.order.blender", { repo: "hogwarts", login: "abdout", set: { to: "sedon", scene: "classroom scene" } })
    eq(o.missing, [])
    ok(o.prompt.includes("- Palette: canvas #faf9f5") && o.prompt.includes("accent #d97757"), "palette in the order")
    ok(o.prompt.includes("- Logo: https://github.com/databayt/kun/blob/main/public/brands/hogwarts.png"), "a link, not a local path, in an issue")
    ok(!LOCAL_PATH.test(o.prompt.split("## References")[1].split("## Constraints")[0]), "no local path")
    ok(/Per shot, set the camera, the lens/.test(o.prompt), "camera, lens, light per shot")
    eq([o.model, o.effort], ["sonnet", "medium"])
    eq(fill(mk("none"), "video", "video.order.blender", { repo: "hogwarts", set: { brand: "Mkan", to: "x", scene: "y" } }).prompt.includes("accent #e05638"), true, "the brand slot follows the identity")
  })
  t("video.order.filmcraft: assembles over the source voiceover, brand slots filled, an issue order on sonnet", () => {
    const r = fill(mk("script-gate"), "video", "video.order.filmcraft", { repo: "hogwarts", login: "abdout", set: { to: "sedon", scene: "the whole film" } })
    eq(r.record, "issue")
    eq(r.missing, [])
    eq([r.model, r.effort], ["sonnet", "medium"])
    ok(r.prompt.includes("Voiceover (the timing master): https://cdn.databayt.org/work/hogwarts-demo-v001/ref/07-audio/voiceover/sd-ar.wav"), "the focus variant's voiceover")
    ok(/`filmcraft` MCP/.test(r.prompt) && r.prompt.includes("Voice: house-ar"), "mcp + voice")
    ok(r.uploads.some((u) => u.key.endsWith("07-audio/voiceover/sd-ar.wav")), "the voiceover is uploaded for the person")
    ok(r.prompt.includes("work/hogwarts-demo-v001/<issue number>/"), "where to submit")
  })
  t("video.order.image: a ChatGPT-seat prompt with the palette and a 1088x1920 size, saved to 05-assets/images", () => {
    const r = fill(mk("script-gate"), "video", "video.order.image", { repo: "hogwarts", login: "abdout", set: { to: "sedon", scene: "the principal's desk at 7 am", style: "cinematic" } })
    eq(r.record, "issue")
    eq(r.missing, [])
    eq([r.model, r.effort], ["sonnet", "medium"])
    ok(r.prompt.includes("1088×1920") && r.prompt.includes("Documentary photography"), "size and style")
    ok(/Palette \(use these hex values\): canvas #faf9f5/.test(r.prompt), "palette hex in the prompt")
    ok(r.prompt.includes("05-assets/images/the-principal-s-desk-at-7-am.png"), "the save path")
    ok(/human-in-the-loop/.test(r.prompt), "the seat is a person")
    eq(questions(mk("script-gate"), "video", "video.order.image", { repo: "hogwarts" }).questions.map((x) => x.slot), ["scene", "to", "style"])
  })
  t("match: a hand-over of an image or an assembly picks the new orders", () => {
    eq(match(mk("none"), "video", "give the picture of the principal's desk to sedon", "hogwarts").id, "video.order.image")
    eq(match(mk("none"), "video", "give the filmcraft assembly to sedon", "hogwarts").id, "video.order.filmcraft")
    eq(match(mk("none"), "video", "give the classroom scene to sedon", "hogwarts").id, "video.order.blender", "blender still wins its own words")
  })
  t("company: the plan's Why this film comes from departments/_shared/company.md, within 40 lines", () => {
    const text = fs.readFileSync(path.join(ROOT, "departments", "_shared", "company.md"), "utf8")
    ok(text.trimEnd().split("\n").length <= 40, "40 lines or fewer")
    for (const k of ["Drive", "North Star", "Sprint", "Pilot", "Price"]) ok(text.includes(`## ${k === "Drive" ? "The Drive" : k}`), k)
    ok(/Al-Ibda/.test(text) && /24 SAR/.test(text) && /6\.4 USD/.test(text), "pilot and price")
    const r = fill(mk("none"), "video", "video.film.plan", { repo: "hogwarts" })
    ok(r.prompt.includes("- Why this film: A film earns its place"), "context line")
    eq(companySection(mk("none"), "nothing"), null)
  })
  t("English only: the video pack asks, labels and fills in English; other departments keep ar", () => {
    eq(loadPack("video").lang, "en")
    const q = questions(mk("none"), "video", "video.film.plan", { repo: "hogwarts" })
    eq(q.lang, "en")
    ok(q.questions.every((x) => x.q.ar === x.q.en && x.options.every((o) => o.label.ar === o.label.en)), "ar carries the English text")
    eq(board(mk("none"), "video", { repo: "hogwarts", login: "abdout" }).options.every((o) => o.label_ar === o.label_en), true)
    eq(fill(mk("none"), "video", "video.film.plan", { repo: "hogwarts" }).lang, "en")
    const forbidden = /person's (own )?language|in their (own )?language|if they wrote Arabic/i
    for (const f of loadFormulas("video").formulas) ok(!forbidden.test(f.body), `${f.id} still says the person's language`)
    for (const file of ["departments/video/prompt.md", "departments/_shared/ask.md"]) ok(!forbidden.test(fs.readFileSync(path.join(ROOT, file), "utf8")), file)
    ok(/Reply in English/.test(loadFormulas("video").formulas.find((x) => x.id === "video.film.plan").body), "plan constraint")
    ok(!/[\u0600-\u06FF]/.test(fs.readFileSync(path.join(ROOT, "departments/_shared/ask.md"), "utf8")), "ask.md is English")
    ok(questions(mk("sales-none"), "sales", "sales.quote.school", {}).lang === undefined, "sales is untouched")
  })
  t("source: the plan formula takes a source video and plans over its timing", () => {
    const body = loadFormulas("video").formulas.find((x) => x.id === "video.film.plan").body
    ok(body.includes("If a source video is given, it is the script and the voiceover; plan the picture over its timing."), "reference line")
    ok(body.includes("Write the plan in your reply only; do not write a plan file."), "no plan file")
    ok(/from-reference <ID> \{\{source\}\} --voiceover/.test(body), "turn 2 first step")
    const r = fill(mk("none"), "video", "video.film.plan", { repo: "hogwarts", set: { source: "/tmp/a.mp4" } })
    ok(r.prompt.includes("- Source video: /tmp/a.mp4") && r.prompt.includes("from-reference <ID> /tmp/a.mp4 --voiceover"), "source filled")
    ok(fill(mk("none"), "video", "video.film.plan", { repo: "hogwarts" }).prompt.includes("- Source video: none"), "optional: none by default")
    eq(fill(mk("none"), "video", "video.film.plan", { repo: "hogwarts", project: "hogwarts-nope-v009" }).missing, ["project"], "a pinned project that is unknown is reported")
  })
  // ---- settings, compose, stage, the new lint ----
  t("settings: tabs in file order, ar mirrors en, current is the default without a film", () => {
    const r = settings(mk("none"), "video", { repo: "hogwarts", sources: ["video-queue", "video-tools", "team-jobs"] })
    eq(r.tabs.map((x) => x.id), ["film", "queue", "stages", "network", "kind", "format", "style", "tools", "jobs"])
    eq(r.tabs.map((x) => x.source ?? null), ["ledger", "video-queue", "ledger", "network", null, null, null, "video-tools", "team-jobs"])
    eq(r.open, "film")
    eq(r.project, null)
    for (const g of r.tabs.flatMap((x) => x.groups ?? [])) {
      eq(g.current, g.default, g.key)
      ok(g.label.ar === g.label.en && g.q.ar === g.q.en && g.options.every((o) => o.label.ar === o.label.en && o.say.ar === o.say.en), `${g.key} mirrors en`)
    }
    eq(r.sentence.ar, r.sentence.en)
    eq(r.tabs[4].groups[0].options[0].when, "new")
    eq(r.tabs[5].groups[0].options[0].hint === null || typeof r.tabs[5].groups[0].options[0].hint === "object", true)
    // sales has a settings.json now, so it returns tabs; the no-settings shape is asserted on the mini department below
    ok(settings(mk("none"), "sales", {}).tabs.length > 0, "sales returns tabs")
  })
  t("settings: a new film opens on its kind's defaults, and sending the whole menu orders the same film", () => {
    const groups = settings(mk("none"), "video", { repo: "sajiyah" }).tabs.flatMap((x) => x.groups ?? [])
    const menu = Object.fromEntries(groups.map((g) => [g.key, g.current]))
    eq([menu.kind, menu.length, menu.platform, menu.voice, menu.music, menu.captions, menu.resolution], ["music", "source", "Instagram", "none", "source track", "off", "draft-4K"])
    eq(compose(mk("none"), "video", { repo: "sajiyah", set: menu }).picks, compose(mk("none"), "video", { repo: "sajiyah", set: {} }).picks)
  })
  t("settings --project reads the film's locked decisions", () => {
    const r = settings(mk("locked"), "video", { project: "hogwarts-locked-v001", sources: ["video-queue", "video-tools", "team-jobs"] })
    eq(r.project, "hogwarts-locked-v001")
    eq(r.tabs[6].groups.find((g) => g.key === "look").current, "3D")
    eq(r.tabs[6].groups.find((g) => g.key === "voice").current, "stock")
    ok(settings(mk("locked"), "video", { project: "nope" }).error, "unknown film")
  })
  t("compose: the defaults give the film plan, the exact settings line and the sentence", () => {
    const r = compose(mk("none"), "video", { repo: "hogwarts" })
    eq([r.formula, r.route, r.record, r.set.new], ["video.film.plan", "plan", "film", "1"])
    eq(r.set.settings, "1080p · 30 fps · version sd-ar · look mixed · voice stock voice · captions burned in · music brand bed")
    eq(r.sentence.en, "Introduction film · school owners · Sudan Arabic · Facebook 9:16 · 2:00 · real screens + 3D · stock voice")
    eq(r.sentence.ar, r.sentence.en)
    eq([r.workflow, r.unknown], ["film-line", []])
    eq(r.missing, [])
  })
  t("compose: kind, ratio and bad keys", () => {
    const ctx = mk("none")
    eq(compose(ctx, "video", { repo: "hogwarts", set: { kind: "reel" } }).formula, "video.reel.footage")
    eq(compose(ctx, "video", { repo: "hogwarts", set: { ratio: "16:9" } }).set.format, "horizontal 16:9, desktop")
    const bad = compose(ctx, "video", { repo: "hogwarts", set: { nope: "1", ratio: "7:7", kind: "versions" } })
    eq(bad.unknown.length, 3)
    eq([bad.picks.ratio, bad.formula], ["9:16", "video.film.plan"], "defaults apply; a film kind is not eligible without a film")
  })
  t("compose --project: no kind means no formula; versions fan out", () => {
    const ctx = mk("locked")
    const a = compose(ctx, "video", { repo: "hogwarts", project: "hogwarts-locked-v001" })
    eq([a.formula, a.set.project, a.record, a.route], [null, "hogwarts-locked-v001", null, null])
    eq(a.missing, [])
    ok(a.picks.kind === undefined && a.set.new === undefined, "no kind, no new")
    const b = compose(ctx, "video", { repo: "hogwarts", project: "hogwarts-locked-v001", set: { kind: "versions" } })
    eq(b.formula, "video.versions.fanout")
    eq(compose(ctx, "video", { project: "hogwarts-locked-v001", set: { kind: "reel" } }).unknown, ["kind=reel"])
  })
  t("fill: new=1 skips redirects even with a same-type film open; without it the redirect fires", () => {
    const a = fill(mk("script-gate"), "video", "video.film.plan", { repo: "hogwarts", login: "abdout" })
    eq(a.redirected_from, "video.film.plan")
    const b = fill(mk("script-gate"), "video", "video.film.plan", { repo: "hogwarts", login: "abdout", set: { new: "1" } })
    eq([b.redirected_from, b.id], [null, "video.film.plan"])
    ok(!b.prompt.includes('"new"') && !b.missing.includes("new"), "new is never a slot")
  })
  t("kind: generated from types.json per brand, then reel, script, versions", () => {
    const kinds = (repo) => settings(mk("none"), "video", { repo, sources: ["video-queue", "video-tools", "team-jobs"] }).tabs[4].groups[0].options.map((o) => o.value)
    eq(kinds("hogwarts").slice(0, 5), ["introduction", "spotlight", "tutorial", "support", "course"])
    eq(kinds("hogwarts").slice(-3), ["reel", "script", "versions"])
    ok(kinds("mkan").includes("listing") && !kinds("mkan").includes("feature"), "mkan has listing, not feature")
    ok(kinds("kun").includes("howto") && kinds("kun").includes("behind") && !kinds("kun").includes("case-study"), "kun has its own brand now (types.json repos.kun)")
    ok(kinds("sajiyah").includes("music") && !kinds("sajiyah").includes("introduction"), "sajiyah offers its own types, never the Hogwarts ones")
    ok(kinds("marketing").includes("case-study"), "marketing maps to the databayt brand")
    eq(settings(mk("none"), "video", { repo: "hogwarts", sources: ["video-queue", "video-tools", "team-jobs"] }).tabs[4].groups[0].default, "introduction")
  })
  t("audience: each repo has its own options; the default falls to the first that fits; a pick from another repo is unknown", () => {
    const groups = (repo) => settings(mk("none"), "video", { repo, sources: ["video-queue", "video-tools", "team-jobs"] }).tabs.find((x) => x.id === "kind").groups
    const aud = (repo) => groups(repo).find((g) => g.key === "audience")
    eq(aud("hogwarts").options.map((o) => o.value), ["owners", "teachers", "parents"])
    eq(aud("mkan").options.map((o) => o.value), ["hosts", "guests"])
    eq(aud("kun").options.map((o) => o.value), ["founders", "teams"])
    eq([aud("sajiyah").options.map((o) => o.value), aud("sajiyah").default], [["families"], "families"])
    eq([aud("hogwarts").default, aud("mkan").default, aud("mkan").current, aud("kun").default], ["owners", "hosts", "hosts", "founders"])
    eq(groups("mkan").find((g) => g.key === "version").options.length, 7, "a choice with no `repos` is unchanged")
    const c = compose(mk("none"), "video", { repo: "mkan" })
    eq([c.picks.audience, c.set.audience, c.unknown], ["hosts", "home owners and brokers who list homes", []])
    eq(compose(mk("none"), "video", { repo: "mkan", set: { audience: "guests" } }).picks.audience, "guests")
    eq(compose(mk("none"), "video", { repo: "mkan", set: { audience: "owners" } }).unknown, ["audience=owners"], "owners are hogwarts'")
    eq(compose(mk("none"), "video", { repo: "kun" }).picks.audience, "founders")
    eq(compose(mk("none"), "video", {}).picks.audience, "owners", "no repo, no filter: the file's default")
  })
  t("settings --all (video): open film, nine tabs with their `when`, the jobs; the four orphan choices sit on Style", () => {
    const r = settings(mk("none"), "video", { repo: "mkan", all: true, sources: ["video-queue", "video-tools", "team-jobs"] })
    eq([r.open, r.tabs.map((x) => x.id)], ["film", ["film", "queue", "stages", "network", "kind", "format", "style", "tools", "jobs"]])
    eq(r.tabs.find((x) => x.id === "jobs").when, { subs: ["production"], repos: ["hogwarts", "mkan", "kun"] })
    eq(r.tabs.find((x) => x.id === "kind").when, { subs: ["production", "script"] })
    eq(r.tabs.find((x) => x.id === "style").groups.map((g) => g.key), ["look", "voice", "captions", "music", "structure", "stills", "threed", "editor"])
    eq(r.jobs.map((j) => j.key).slice(0, 4), ["video-gates", "video-ready", "video-cdn", "video-prune"])
    const prune = r.jobs.find((j) => j.key === "video-prune")
    ok(prune.confirm === null, "video-prune only lists (the scheduled run is a dry run), so it asks nothing; deleting is a person's command")
    ok(r.jobs.every((j) => j.label.en && j.label.ar && j.subs?.includes("production")), "every row has both labels and the production sub")
    eq(r.jobs.filter((j) => j.repos?.[0] === "mkan").length, 7, "the mkan TikTok rows")
    eq(r.jobs.filter((j) => j.repos === null).length, 4, "the four video jobs are for every repo")
    // the bare answer keeps its shape: no jobs, no `when`
    const old = settings(mk("none"), "video", { repo: "mkan", sources: ["video-queue", "video-tools", "team-jobs"] })
    ok(!("jobs" in old) && old.tabs.every((x) => !("when" in x)), "without --all: no jobs, no when")
    eq(Object.keys(old).sort(), Object.keys(r).filter((k) => k !== "jobs").sort())
    // each sub sees at most six tabs, the production sub all nine
    for (const [sub, n] of [["production", 9], ["script", 6], ["voiceover", 5], ["edit", 6], ["capture", 5]]) eq(settings(mk("none"), "video", { repo: "kun", sub, sources: ["video-queue", "video-tools", "team-jobs"] }).tabs.length, n, sub)
  })
  t("settings --sources: `opt` tabs come back only for a caller that names their source; others never change", () => {
    const ids = (o) => settings(mk("none"), "video", { repo: "hogwarts", all: true, ...o }).tabs.map((x) => x.id)
    eq(ids({}), ["film", "stages", "network", "kind", "format", "style"])
    eq(ids({ sources: ["video-queue", "video-tools", "team-jobs"] }), ["film", "queue", "stages", "network", "kind", "format", "style", "tools", "jobs"])
    eq(ids({ sources: ["video-queue"] }), ["film", "queue", "stages", "network", "kind", "format", "style"])
    eq(settings(mk("none"), "video", { repo: "hogwarts", sub: "production" }).tabs.length, 6, "no flag, no --all: the six old tabs")
    eq(settings(mk("none"), "video", { repo: "hogwarts", all: true }).jobs.length, 11, "jobs stay in --all")
    for (const dept of ["sales", "marketing"]) for (const all of [false, true]) eq(JSON.stringify(settings(mk("none"), dept, { repo: "mkan", all, sources: ["video-queue", "team-jobs", "sales-jobs"] })), JSON.stringify(settings(mk("none"), dept, { repo: "mkan", all })), `${dept} all=${all}`)
  })
  t("compose: the four choices on Style count with their defaults and add no slot of their own", () => {
    const r = compose(mk("none"), "video", { repo: "hogwarts" })
    eq([r.picks.structure, r.picks.stills, r.picks.threed, r.picks.editor], ["problem-proof-cta", "gemini", "blender", "filmcraft"])
    eq(compose(mk("none"), "video", { repo: "hogwarts", set: { kind: "tutorial" } }).picks.structure, "walkthrough", "the type's default still wins")
  })
  t("lintSettings (video): a source, key, tab id or open that does not exist, a job without both labels, a repo with no option", () => {
    const doc0 = readJson(path.join(ROOT, "departments", "video", "settings.json"))
    const info = { formulas: loadFormulas("video").formulas, sources: new Set(TAB_SOURCES.video), repos: new Set(["kun", "hogwarts", "mkan", "sajiyah"]), subs: new Set(["production", "script", "voiceover", "edit", "capture"]), jobKeys: null }
    eq(lintSettings(withTypes(doc0, "video", null), info), [])
    const d = (fn) => { const x = JSON.parse(JSON.stringify(withTypes(doc0, "video", null))); fn(x); return lintSettings(x, info) }
    const one = (errs, re, why) => ok(errs.length === 1 && re.test(errs[0]), `${why}: ${JSON.stringify(errs)}`)
    one(d((x) => (x.tabs[1].source = "video-queu")), /source "video-queu" is not one of/, "a source nobody draws")
    one(d((x) => (x.tabs[4].keys = ["kind", "ghost"])), /key "ghost" is not a choice/, "a key that is no choice")
    one(d((x) => (x.open = "films")), /open "films" is not a tab id/, "open names no tab")
    one(d((x) => delete x.jobs[1].label.ar), /jobs\[1\] video-ready: label needs en and ar/, "a job without its Arabic label")
    one(d((x) => (x.jobs[0].label = { en: "Gates" })), /label needs en and ar/, "a job with one label")
    one(d((x) => x.tabs.push({ ...x.tabs[0] })), /duplicate tab id/, "two tabs with one id")
    one(d((x) => (x.choices.audience.options[0].repos = ["nope"])), /repos: "nope" is not a repo of the pack/, "an option for an unknown repo")
    const left = d((x) => x.choices.audience.options.forEach((o) => (o.repos = ["hogwarts"])))
    ok(left.length === 3 && left.every((m) => /no option fits repo (kun|mkan|sajiyah)/.test(m)), `a repo left with no option: ${JSON.stringify(left)}`)
  })
  t("fill: a formula that prints brackets and has every slot is not refused", () => {
    const c = compose(mk("none"), "video", { repo: "hogwarts" })
    const r = fill(mk("none"), "video", "video.film.plan", { repo: "hogwarts", set: c.set })
    ok(r.prompt.includes("["), "the plan prints square brackets")
    eq([r.missing, "refuse" in r], [[], false])
  })
  t("fill (order): says whether the order's stage is locked on the film, from the same lock `stage` reads", () => {
    const set = { to: "sedon", scene: "the classroom" }
    const open = fill(mk("script-gate"), "video", "video.order.blender", { repo: "hogwarts", login: "abdout", set })
    eq(open.locked, false)
    ok(/visual is not locked on hogwarts-.*produce lock/.test(open.why), open.why)
    eq(stage(mk("script-gate"), "video", "visual", { project: open.prompt.match(/Film: (\S+)/)[1] }).locked, false, "stage reads the same")
    const lockd = fill(mk("locked"), "video", "video.order.blender", { repo: "hogwarts", login: "abdout", set, project: "hogwarts-locked-v001" })
    eq([lockd.locked, "why" in lockd], [true, false])
    eq(fill(mk("locked"), "video", "video.order.capture", { repo: "hogwarts", login: "abdout", set, project: "hogwarts-locked-v001" }).locked, true, "an order of two stages is locked when one is")
    eq("locked" in fill(mk("locked"), "video", "video.film.plan", { repo: "hogwarts", project: "hogwarts-locked-v001", set: { new: "1" } }), false, "only orders say it")
    eq(orderStages(readJson(path.join(ROOT, "departments", "video", "stages.json")), "video.order.script"), ["script"])
    eq(orderStages(readJson(path.join(ROOT, "departments", "video", "stages.json")), "video.order.voice"), ["audio"])
    ok(orderStages(readJson(path.join(ROOT, "departments", "video", "stages.json")), "video.order.motion").includes("visual"), "motion")
  })
  t("compose: a film type sets film_type and applies its defaults unless picked", () => {
    const r = compose(mk("none"), "video", { repo: "hogwarts", set: { kind: "spotlight" } })
    eq([r.formula, r.set.film_type, r.set.length, r.picks.length], ["video.film.plan", "spotlight", "about 0:30", "0:30"])
    eq(compose(mk("none"), "video", { repo: "hogwarts", set: { kind: "tutorial" } }).set.format, "horizontal 16:9, desktop")
    eq(compose(mk("none"), "video", { repo: "hogwarts", set: { kind: "spotlight", length: "1:00" } }).set.length, "about 1:00")
    eq(compose(mk("none"), "video", { repo: "hogwarts", set: { kind: "listing" } }).unknown, ["kind=listing"], "a brand's type is not another brand's")
  })
  t("lintStages sub: every stage names a sub of the pack, every sub owns a stage, a ladder rung must be a tool", () => {
    const stagesDoc = readJson(path.join(ROOT, "departments", "video", "stages.json"))
    const pack = readJson(path.join(ROOT, "departments", "video", "pack.json"))
    const subs = new Set(pack.subs.map((x) => x.name))
    const info = { settings: readJson(path.join(ROOT, "departments", "video", "settings.json")), subs }
    eq(lintStages(stagesDoc, info), [])
    const d = (fn, over = info) => { const x = JSON.parse(JSON.stringify(stagesDoc)); fn(x); return lintStages(x, over) }
    ok(d((x) => (x.stages[3].sub = "ghost")).some((m) => m.includes('sub "ghost" is not a sub of pack.json')), "a stage names no sub")
    ok(d((x) => delete x.stages[3].sub).some((m) => m.includes("needs a sub")), "a stage with no sub")
    ok(d((x) => x.stages.forEach((st) => st.sub === "voiceover" && (st.sub = "edit"))).some((m) => m.includes('sub "voiceover" owns no stage')), "a sub that owns nothing")
    ok(d((x) => (x.stages[8].pieces.edit = ["filmcraft", "ghost-tool"])).some((m) => m.includes('pieces: "ghost-tool" is not in tools')), "a ladder rung that is no tool")
    eq(["script", "capture", "voiceover", "edit", "production"].every((n) => subs.has(n)), true)
  })
  t("lintToolkit: the shipped file is clean; a missing state, an unnamed or unknown tool, and a banned entry each fail", () => {
    const stagesDoc = readJson(path.join(ROOT, "departments", "video", "stages.json"))
    const kit = readJson(path.join(ROOT, "departments", "video", "toolkit.json"))
    const info = { stages: stagesDoc }
    eq(lintToolkit(kit, info), [])
    const d = (fn) => { const x = JSON.parse(JSON.stringify(kit)); fn(x); return lintToolkit(x, info) }
    const item = (x, id) => x.items.find((i) => i.id === id)
    ok(d((x) => delete item(x, "video.tool.filmcraft").state).some((m) => m.includes("state must be one of")), "an item with no state")
    ok(d((x) => (item(x, "video.tool.filmcraft").state = "maybe")).some((m) => m.includes("state must be one of")), "a state that is no state")
    ok(d((x) => delete item(x, "video.tool.filmcraft").tools).some((m) => m.includes("must name the stages.json tool id")), "used with no tool")
    ok(d((x) => (item(x, "video.tool.filmcraft").tools = ["ghost"])).some((m) => m.includes('"ghost" is not in stages.json tools')), "used naming a tool that does not exist")
    ok(d((x) => (item(x, "video.tool.c2patool").tools = ["ghost"])).some((m) => m.includes('"ghost" is not in stages.json tools')), "staged naming a tool that does not exist")
    ok(d((x) => x.items.push({ id: "video.tool.remotion", kind: "tool", title: "Remotion", state: "reference" })).some((m) => m.includes("banned")), "Remotion in the toolkit")
    ok(d((x) => x.items.push({ id: "video.tool.premiere", kind: "tool", title: "Adobe Premiere", state: "staged" })).some((m) => m.includes("Adobe")), "Premiere in the toolkit")
    ok(d((x) => x.items.push({ ...item(x, "video.tool.filmcraft") })).some((m) => m.includes("repeated")), "a repeated id")
    ok(d((x) => (item(x, "video.doc.edit").state = "used")).some((m) => m.includes("carries no state")), "a doc with a state")
    const n = (st) => kit.items.filter((i) => i.state === st).length
    eq([n("used"), n("staged"), n("reference")], [10, 10, 6])
  })
  t("match: a lane word names the film type, the verb picks the formula (\"continue the intro film\" continues, \"plan the intro film\" plans)", () => {
    const m = (text) => match(mk("none"), "video", text, "hogwarts")
    eq([m("continue the intro film").id, m("continue the intro film").set.film_type], ["video.film.continue", "introduction"])
    eq(m("plan the intro film for hogwarts").id, "video.film.plan")
    eq(m("what is stalled").id, "video.film.stalled")
    eq(m("are the video tools ready").id, "video.tools.check")
    eq(m("كمّل فيلم المقدمة").id, "video.film.continue")
  })
  t("lintTypes: the shipped file is clean; each break is caught", () => {
    const types = readJson(path.join(ROOT, "departments", "video", "types.json"))
    const settingsDoc = readJson(path.join(ROOT, "departments", "video", "settings.json"))
    const stagesDoc = readJson(path.join(ROOT, "departments", "video", "stages.json"))
    const lanes = new Set(Object.keys(readJson(path.join(ROOT, ".claude", "engine.json"))?.lanes ?? {}).filter((k) => !k.startsWith("$")))
    const info = { formulas: loadFormulas("video").formulas, settings: settingsDoc, stages: stagesDoc, lanes }
    eq(lintTypes(types, info), [])
    const d = (fn) => { const x = JSON.parse(JSON.stringify(types)); fn(x); return lintTypes(x, info) }
    const ghost = d((x) => x.brands.mkan.push("ghost"))
    ok(ghost.length >= 1 && ghost.every((m) => m.includes("ghost")), "brand type that is undefined: named in every message (the brand and the type rule both say it)")
    ok(d((x) => delete x.types.pitch.hint.ar).length === 1, "missing ar")
    ok(d((x) => (x.types.pitch.say.en = "Make something")).length === 1, "say misses a trigger")
    ok(d((x) => (x.types.pitch.defaults.length = "9:99")).length === 1, "default is no option")
    ok(d((x) => (x.aliases.old = "ghost")).length === 1, "alias to nothing")
  })
  t("stage: a locked stage shows current decisions, questions and a summary", () => {
    const r = stage(mk("locked"), "video", "visual", { project: "hogwarts-locked-v001" })
    eq([r.locked, r.current.look, r.current.threed, r.n, r.ask, r.gate], [true, "3D", "order", 7, "agent", "look"])
    const q = r.questions.find((x) => x.key === "look")
    eq([q.options[0].value, q.options[0].label, q.header, q.multiSelect], ["3D", "3D", "Look", false])
    ok(r.summary.some((l) => l.startsWith("Look:")), "Look: line")
    ok(r.summary.some((l) => l.startsWith("Tool:")) && r.summary.at(-1) === "Output: 06-production/visual-manifest.json", "tool and output")
    eq(r.spec_url, "https://cdn.databayt.org/work/hogwarts-locked-v001/ref/00-plan/07-visual.spec.json")
    eq(r.file_url, "https://cdn.databayt.org/work/hogwarts-locked-v001/ref/06-production/visual-manifest.json")
    ok(r.spec && r.spec.endsWith("07-visual.spec.json"), "spec path")
  })
  t("stage: more than four options is a summary line, not a question; unknown stage is an error", () => {
    const r = stage(mk("locked"), "video", "request", { project: "hogwarts-locked-v001", repo: "hogwarts" })
    ok(!r.questions.some((x) => x.key === "version"), "no version question")
    ok(r.summary.some((l) => l.startsWith("Version:") && l.endsWith("(change it in the New tab)")), "summary line")
    ok(r.questions.some((x) => x.key === "audience"), "audience is a question")
    eq([r.spec, r.spec_url], [null, null])
    ok(stage(mk("locked"), "video", "nope", { project: "hogwarts-locked-v001" }).error, "unknown stage")
    ok(stage(mk("locked"), "video", "visual", { project: "nope" }).error, "unknown film")
    eq(stage(mk("locked"), "video", "approval", { project: "hogwarts-locked-v001" }).file_url, null)
  })
  t("stage: an unlocked film reports defaults", () => {
    const r = stage(mk("script-gate"), "video", "visual", { project: "hogwarts-demo-v001" })
    eq([r.locked, r.lock, r.current.look], [false, null, "mixed"])
  })
  t("redirect list: all_locked hands over to the run formula, otherwise to the stage formula", () => {
    const { formulas } = loadFormulas("video")
    const cont = formulas.find((x) => x.id === "video.film.continue")
    const hasList = Array.isArray(cont?.header.redirects) && cont.header.redirects.some((r) => r.if === "all_locked") && formulas.some((x) => x.id === "video.film.run")
    if (!hasList) console.log("  skip redirect list: video.film.continue / video.film.run are not on disk yet")
    else {
      eq(fill(mk("locked"), "video", "video.film.continue", { repo: "hogwarts", login: "abdout" }).id, "video.film.run")
      eq(fill(mk("script-gate"), "video", "video.film.continue", { repo: "hogwarts", login: "abdout" }).id, "video.stage.storyboard")
    }
    ok(mk("locked") && loadProduceProjects(mk("locked"), "hogwarts")[0].locked_all === true, "locked_all")
    eq(loadProduceProjects(mk("script-gate"), "hogwarts")[0].locks, {})
  })
  const miniFormulas = [{ id: "video.a", header: { triggers: { en: ["make a thing"] }, slots: { s1: {} } } }]
  const miniSettings = () => ({
    tabs: [{ id: "k", label: { en: "K", ar: "ك" }, keys: ["kind"] }],
    sentence: { en: "{kind}", ar: "{kind}" },
    line: { slot: "settings", keys: ["kind"] },
    choices: { kind: { label: { en: "K", ar: "ك" }, q: { en: "?", ar: "؟" }, stage: "request", default: "a", options: [{ value: "a", label: { en: "A", ar: "أ" }, say: { en: "Make a thing now", ar: "أ" }, formula: "video.a", sets: { s1: "x" } }] } },
  })
  t("lintSettings: a clean doc passes; unknown formula, stray sets key, bad stage, bad default are caught", () => {
    const info = { formulas: miniFormulas, vocab: new Set(["produce"]), skills: new Set(["shoot"]), tools: new Set(["t1"]) }
    eq(lintSettings(miniSettings(), info), [])
    const d = (fn) => { const x = miniSettings(); fn(x.choices.kind); return lintSettings(x, info) }
    ok(d((c) => (c.options[0].formula = "video.zzz")).length === 1, "unknown formula")
    ok(d((c) => (c.options[0].sets = { typo: "1" })).length === 1, "sets key is no slot")
    ok(d((c) => (c.options[0].sets = { new: "1" })).length === 0, "new is allowed")
    ok(d((c) => (c.options[0].say.en = "unrelated")).length === 1, "say must contain a trigger")
    ok(d((c) => (c.stage = "nope")).length === 1, "bad stage")
    ok(d((c) => (c.default = "z")).length === 1, "bad default")
    ok(d((c) => (c.options[0].keywords = ["nothing"])).length === 1, "unknown keyword")
    ok(d((c) => (c.options[0].tools = ["nothing"])).length === 1, "unknown tool")
    ok(d((c) => (c.options[0].when = "later")).length === 1, "bad when")
    ok(d((c) => c.options.push({ ...c.options[0] })).length >= 1, "duplicate value")
    const x = miniSettings()
    x.tabs[0].keys = ["ghost"]
    ok(lintSettings(x, info).length === 1, "tab key that is no choice")
  })
  // ---- plus rows, data class, departments without a production ledger ----
  // the smallest valid card of the unit standard; fixtures spread it and override one key per test
  const CARD = { purpose: "Do the mini thing.", purpose_ar: "افعل الشيء.", owns: ["the mini queue"], not: [{ what: "the bare thing", to: "bare" }], accountabilities: ["Do the thing"], in: [], out: [], metric: { result: "things done", leading: "things started" }, cadence: [], gates: [] }
  const withMini = (fn, { settings: withSettings = true, pack: packOver = {}, doc: docOver = {} } = {}) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "station-mini-"))
    const prev = DEPT_DIR
    const wr = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true })
      fs.writeFileSync(path.join(tmp, rel), text)
    }
    const formula = (id, extra) => {
      const h = { id, label: { en: id, ar: id }, icon: "Star", when: { intent: "x" }, route: "plan", gate: null, slots: { who: { ask: "Who?" } }, drive: 0.5, weight: 1, role: "next", board: true, record: "none", triggers: { en: ["make a thing"], ar: ["اصنع شيئا"] }, ...extra }
      return "---\n" + JSON.stringify(h, null, 2) + "\n---\n\n## Task\nDo it for {{who}}.\n\n## Context\n- x\n\n## References\n- x\n\n## Constraints\n- x\n\n## Deliverable\n- x\n\nDone when: x is there.\n"
    }
    const pack = {
      name: "mini", title: "Mini", routes: [{ id: "plan" }], formula: { en: "## Task" }, data: "private", card: CARD, formulas: ["mini.a", "mini.b"],
      plus: [
        { kind: "attach", id: "image" },
        { kind: "action", id: "mini.a" },
        { kind: "action", id: "mini.b", label: { en: "Custom", ar: "مخصص" }, icon: "Wand" },
        { kind: "source", id: "leads", label: { en: "Leads", ar: "العملاء" }, icon: "Users" },
        { kind: "attach", id: "link" },
      ],
      ...packOver,
    }
    const doc = {
      tabs: [{ id: "tone", label: { en: "Tone", ar: "النبرة" }, keys: ["tone"] }, { id: "leads", label: { en: "Leads", ar: "العملاء" }, source: "leads" }],
      sentence: { en: "{tone}", ar: "{tone}" },
      choices: { tone: { label: { en: "Tone", ar: "النبرة" }, q: { en: "Tone?", ar: "النبرة؟" }, default: "warm", options: [
        { value: "warm", label: { en: "Warm", ar: "دافئ" }, say: { en: "Make a thing warmly", ar: "دافئ" }, formula: "mini.a", sets: { who: "Ali" }, keywords: ["produce"], tools: ["Read"] },
        { value: "cold", label: { en: "Cold", ar: "بارد" }, say: { en: "cold", ar: "بارد" }, sets: { who: "Sam" } },
      ] } },
      ...docOver,
    }
    try {
      wr("mini/pack.json", JSON.stringify(pack))
      wr("mini/formulas/mini.a.md", formula("mini.a", { label: { en: "Do A", ar: "افعل أ" }, icon: "Phone", role: "next" }))
      wr("mini/formulas/mini.b.md", formula("mini.b", { role: "start", data: "own", triggers: { en: ["start another"], ar: ["ابدا اخر"] } }))
      if (withSettings) wr("mini/settings.json", JSON.stringify(doc))
      wr("bare/pack.json", JSON.stringify({ name: "bare", title: "Bare", routes: [{ id: "plan" }], formula: { en: "## Task" } }))
      DEPT_DIR = tmp
      return fn({ pack, doc })
    } finally {
      DEPT_DIR = prev
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }
  t("mini department: lint passes (only the board-role rule, which needs a third formula, is open)", () =>
    withMini(() => eq(lint("mini").filter((x) => !/board formula with role/.test(x)), [])))
  t("compose: an Arabic sentence may join its clauses with the Arabic comma", () =>
    withMini(() => {
      const r = compose(mk("none"), "mini", {})
      eq([r.sentence.en, r.sentence.ar], ["Make a thing warmly · 3 cm", "دافئ، حجم 3 سم"])
    }, {
      doc: {
        tabs: [{ id: "tone", label: { en: "Tone", ar: "النبرة" }, keys: ["tone", "size"] }],
        sentence: { en: "{tone} · {size}", ar: "{tone}، حجم {size}" },
        choices: {
          tone: { label: { en: "Tone", ar: "النبرة" }, q: { en: "Tone?", ar: "النبرة؟" }, default: "warm", options: [{ value: "warm", label: { en: "Warm", ar: "دافئ" }, say: { en: "Make a thing warmly", ar: "دافئ" }, formula: "mini.a", sets: { who: "Ali" } }] },
          size: { label: { en: "Size", ar: "الحجم" }, q: { en: "Size?", ar: "الحجم؟" }, default: "s", options: [{ value: "s", label: { en: "S", ar: "ص" }, say: { en: "3 cm", ar: "3 سم" } }] },
        },
      },
    }))
  t("fill: a slot left open is named in missing, in unfilled, and the answer says refuse; brackets of a formula are not slots", () =>
    withMini(() => {
      const open = fill(mk("none"), "mini", "mini.a", {})
      eq([open.missing, open.unfilled, open.refuse], [["who"], ["who"], true])
      ok(open.prompt.includes("[unfilled: who]"), "the marker stays")
      const done = fill(mk("none"), "mini", "mini.a", { set: { who: "[Ali]" } })
      eq([done.missing, "unfilled" in done, "refuse" in done], [[], false, false], "a value with brackets is not an open slot")
    }))
  const quicks = [
    { id: "q.prompt", label_en: "Say hi to {repo}", label_ar: "قل مرحبا", prompt: "Hello {repo} {block}", triggers: { en: ["greet"], ar: ["حيي"] }, repos: ["kun"] },
    { id: "q.open", label_en: "Open sales", label_ar: "افتح المبيعات", open: "/sales", icon: "Users", lane: "work" },
    { id: "q.run", label_en: "Run produce", label_ar: "شغل", exec: { argv: ["node", "~/.claude/skills/produce/scripts/produce.mjs", "list"] } },
  ]
  t("board --all: weights + candidates (formulas with base+why, quick actions with no focus); without --all nothing changes", () =>
    withMini(() => {
      const ctx = mk("sales-none")
      const plain = board(ctx, "mini", { repo: "kun" })
      ok(!("candidates" in plain) && !("weights" in plain), "no --all, no extras")
      const b = board(ctx, "mini", { repo: "kun", all: true })
      eq(JSON.stringify({ ...b, candidates: undefined, weights: undefined, ms: 0 }), JSON.stringify({ ...plain, ms: 0 }), "options unchanged")
      eq([b.weights.repo, b.weights.block, b.weights.issue, b.weights.dismiss], [2, 3, 3, -2])
      const f = b.candidates.find((c) => c.id === "mini.a")
      eq([f.kind, f.action, f.role, f.lane], ["formula", "fill", "next", "judge"])
      eq(Object.keys(f.base), ["waiting", "continue", "sprint", "drive", "due", "habit", "repo"])
      eq(f.base.drive, 0.5)
      ok(f.why.includes("drive 0.5"), "why carries the drive")
      const q = b.candidates.find((c) => c.id === "q.prompt")
      eq([q.kind, q.action, q.prompt, q.base.repo, q.why, q.icon], ["quick", "prompt", "Hello {repo} {block}", 1, ["repo: kun"], null])
      ok(q.terms.includes("greet") && q.terms.includes("حيي"), "terms carry triggers")
      eq([b.candidates.find((c) => c.id === "q.open").action, b.candidates.find((c) => c.id === "q.open").open, b.candidates.find((c) => c.id === "q.open").lane], ["open", "/sales", "work"])
      eq(b.candidates.find((c) => c.id === "q.run").action, "run")
      // a repo the quick action is not for filters it out
      ok(!board(ctx, "mini", { repo: "souq", all: true }).candidates.some((c) => c.id === "q.prompt"), "repo mismatch filters")
    }, { pack: { quickActions: quicks } }))
  // ---- quick actions as a stable, tagged, scorable ledger ----
  const slugged = [{ id: "mini.one.make", label_en: "Make one", label_ar: "اصنع", prompt: "Make one", formula: "mini.a", tags: ["bug", "deploy"], was: ["quick.mini.0"], subs: ["x"] }]
  t("board --all: a quick candidate carries formula, tags and was; a formula candidate has the same shape, empty", () =>
    withMini(() => {
      const b = board(mk("sales-none"), "mini", { repo: "kun", all: true })
      const q = b.candidates.find((c) => c.id === "mini.one.make")
      eq([q.formula, q.tags, q.was], ["mini.a", ["bug", "deploy"], ["quick.mini.0"]])
      ok(q.terms.includes("bug") && q.terms.includes("deploy"), "tags are search terms")
      const f = b.candidates.find((c) => c.id === "mini.a")
      eq([f.formula, f.tags, f.was], ["mini.a", [], []])
      const bare = b.candidates.find((c) => c.id === "q.bare")
      eq([bare.formula, bare.tags, bare.was], [null, [], []])
      eq(q.base.habit, 0, "no habit signal for a quick action")
    }, { pack: { quickActions: [...slugged, { id: "q.bare", label_en: "Bare", label_ar: "ب", open: "/x" }] } }))
  t("board --all: a quick action named by a sprint task's formula (or a trigger phrase in its title) gets sprint = 1", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "station-qsprint-"))
    try {
      const doc = JSON.parse(fs.readFileSync(path.join(FX, "sprint", "sprint.json"), "utf8"))
      const base = doc.sprints[0].tasks[0]
      doc.sprints[0].tasks = [
        { ...base, id: "s2-q1", dept: "mini", repo: "kun", formula: "mini.a", title: "Anything", issue: "kun#9", state: "open" },
        { ...base, id: "s2-q2", dept: "mini", repo: "kun", formula: null, title: "please nudge the thing", issue: null, state: "open" },
      ]
      fs.writeFileSync(path.join(tmp, "sprint.json"), JSON.stringify(doc))
      withMini(() => {
        const b = board(makeCtx({ fixtures: tmp, today: "2026-11-23" }), "mini", { repo: "kun", all: true })
        const q = b.candidates.find((c) => c.id === "mini.one.make")
        eq(q.base.sprint, 1)
        ok(q.why.includes("sprint: s2-q1 kun#9"), `why: ${JSON.stringify(q.why)}`)
        const n = b.candidates.find((c) => c.id === "q.nudge")
        eq([n.base.sprint, n.why], [1, ["sprint: s2-q2"]])
        const none = b.candidates.find((c) => c.id === "q.none")
        eq([none.base.sprint, none.why], [0, []])
      }, { pack: { quickActions: [...slugged, { id: "q.nudge", label_en: "Nudge", label_ar: "ن", open: "/x", triggers: { en: ["nudge the thing"], ar: [] } }, { id: "q.none", label_en: "None", label_ar: "ل", open: "/y" }] } })
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
  t("quick ledger: picks count the id and every `was` alias, lastPick is the newest, other events do not count", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "station-qledger-"))
    try {
      const lines = [
        { ts: "2026-11-20T09:00:00Z", dept: "mini", id: "quick.mini.0", event: "pick" },
        { ts: "2026-11-22T09:00:00Z", dept: "mini", id: "mini.one.make", event: "pick" },
        { ts: "2026-11-21T09:00:00Z", dept: "mini", id: "mini.one.make", event: "dismiss" },
        { ts: "2026-11-21T10:00:00Z", dept: "mini", id: "", event: "shown", ids: ["mini.one.make"] },
        { ts: "2026-11-19T09:00:00Z", dept: "mini", id: "q.bare", event: "pick" },
      ]
      fs.writeFileSync(path.join(tmp, "log.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\n")
      withMini(() => {
        const rows = quickLedger(makeCtx({ fixtures: tmp, today: "2026-11-23" }), "mini")
        eq(rows.map((r) => r.id), ["mini.one.make", "q.bare"])
        const r = rows[0]
        eq([r.picks, r.lastPick, r.tags, r.formula, r.dept], [2, "2026-11-22T09:00:00.000Z", ["bug", "deploy"], "mini.a", "mini"])
        eq([rows[1].picks, rows[1].lastPick, rows[1].formula], [1, "2026-11-19T09:00:00.000Z", null])
        ok(quickLedger(makeCtx({ fixtures: tmp }), "bare").length === 0, "a department with no actions has no rows")
        ok(ledgerLines(rows).split("\n").length === 3, "one aligned line per row plus a header")
      }, { pack: { quickActions: [...slugged, { id: "q.bare", label_en: "Bare", label_ar: "ب", open: "/x" }] } })
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
  t("lint: a quick action's open must be an app route and exec.argv must pass argvAllowed", () => {
    const run = (q) => withMini(() => lint("mini").filter((x) => /quickActions/.test(x) && !/is not a formula/.test(x)), { pack: { quickActions: [q] } })
    eq(run({ label_en: "a", open: "/sales" }), [])
    eq(run({ label_en: "a", exec: { argv: ["node", "~/.claude/skills/produce/scripts/produce.mjs", "list"] } }), [])
    eq(run({ label_en: "a", open: "sales" }).length, 1, "open without a slash")
    eq(run({ label_en: "a", exec: { argv: ["bash", "-c", "ls"] } }).length, 1, "exec bash")
    eq(run({ label_en: "a", exec: { argv: ["node", "/tmp/x.mjs"] } }).length, 1, "exec elsewhere")
  })
  // ---- the unit standard: each rule has a passing and a failing case (plain objects on lintUnit / lintCard) ----
  const UF = (id, h = {}) => ({ id, file: `${id}.md`, header: { triggers: { en: [`${id} now`], ar: [`${id} الان`] }, ...h } })
  const UIDS = ["d.x", "d.y", "d.z"]
  const UINFO = { dept: "d", known: new Set(["ceo", "d", "a", "b", "bare"]), allFormulaIds: new Set([...UIDS, "e.out"]), jobKeys: new Set(["job.one"]) }
  const qa = (id, subs) => ({ id, prompt: "p", label_en: "L", label_ar: "ل", ...(subs ? { subs } : {}) })
  const UQ = (sub) => UIDS.map((id) => qa(id, [sub]))
  // a valid department with one sub "a" that owns d.x d.y d.z and has three quick actions
  const UP = (over = {}) => ({ name: "d", card: { ...CARD }, subs: [{ name: "a", formulas: [...UIDS], card: { ...CARD } }], quickActions: UQ("a"), ...over })
  const UFS = (hs = {}) => UIDS.map((id) => UF(id, hs[id]))
  const unit = (pack, formulas = UFS(), info = {}) => lintUnit(pack, formulas, { ...UINFO, ...info })
  const hit = (list, re, msg) => ok(list.some((m) => re.test(m)), `${msg}: ${JSON.stringify(list)}`)
  t("unit: a valid department passes every rule", () => eq(unit(UP()), []))
  t("lint: a positional quick id, another pack's id, a formula's id and a bad tags/was are errors", () => {
    const pg = (q, info) => unit(UP({ quickActions: [...UQ("a"), { subs: ["a"], open: "/x", ...q }] }), UFS(), info)
    hit(pg({ id: "quick.d.3" }), /positional/, "positional id")
    eq(pg({ id: "d.page.open" }), [], "a slug is fine")
    hit(pg({ id: "d.x" }), /equals a formula id/, "a page that takes a formula's id")
    hit(pg({ id: "e.out" }), /equals a formula id/, "another department's formula id")
    hit(pg({ id: "d.y", open: undefined, formula: "d.x", prompt: "p", label_en: "L", label_ar: "ل" }), /equals a formula id/, "an id that names another formula")
    hit(pg({ id: "d.page.open" }, { otherQuickIds: new Map([["d.page.open", "e"]]) }), /also a quick action of e/, "same id in another pack")
    hit(pg({ id: "d.page.open", tags: "bug" }), /tags must be an array of non-empty strings/, "tags a string")
    hit(pg({ id: "d.page.open", tags: ["bug", ""] }), /tags must be/, "an empty tag")
    hit(pg({ id: "d.page.open", was: [3] }), /was must be/, "was not strings")
    eq(pg({ id: "d.page.open", tags: ["bug"], was: ["quick.d.9"] }), [], "good tags and was")
  })
  t("unit A: next is up to 3 formula ids of any department, never the formula itself", () => {
    eq(unit(UP(), UFS({ "d.x": { next: ["d.y", "e.out"] }, "d.y": { next: [] } })), [])
    hit(unit(UP(), UFS({ "d.x": { next: ["d.y", "d.z", "e.out", "d.y"] } })), /next must be a list of up to 3/, "four ids")
    hit(unit(UP(), UFS({ "d.x": { next: "d.y" } })), /next must be a list/, "not an array")
    hit(unit(UP(), UFS({ "d.x": { next: ["d.x"] } })), /the formula itself/, "own id")
    hit(unit(UP(), UFS({ "d.x": { next: ["ghost.a"] } })), /not a formula of any department/, "unknown id")
  })
  t("unit B: every formula on disk has exactly one home, and a listed id has a file", () => {
    eq(unit(UP({ formulas: ["d.x"], subs: [{ name: "a", formulas: ["d.y", "d.z"], card: CARD }] }), UFS(), {}).filter((m) => /has no home|two homes|no file/.test(m)), [])
    hit(unit(UP({ subs: [{ name: "a", formulas: ["d.y", "d.z"], card: CARD }] })), /d\.x: has no home/, "no home")
    hit(unit(UP({ formulas: ["d.x"] })), /d\.x: has two homes: pack, a/, "two homes")
    hit(unit(UP({ subs: [{ name: "a", formulas: [...UIDS, "d.ghost"], card: CARD }] })), /d\.ghost has no file/, "no file")
  })
  t("unit B: a header's subs list has to include the home sub", () => {
    eq(unit(UP(), UFS({ "d.x": { subs: ["a", "b"] } })), [])
    hit(unit(UP(), UFS({ "d.x": { subs: ["b"] } })), /subs must include its home sub "a"/, "home missing")
    eq(unit(UP({ formulas: ["d.x"], subs: [{ name: "a", formulas: ["d.y", "d.z"], card: CARD }] }), UFS({ "d.x": { subs: ["b"] } })).filter((m) => /home sub/.test(m)), [], "a pack-level home has no sub to include")
  })
  t("unit C: a card is required on the pack and on every sub, with its keys", () => {
    const card = (c, over = {}) => lintCard({ ...CARD, ...c }, "card", { unit: "d", known: UINFO.known, formulaIds: new Set(UIDS), jobKeys: null, ...over })
    eq(card({}), [])
    hit(unit(UP({ card: undefined })), /^pack\.card is missing/, "pack card")
    hit(unit(UP({ subs: [{ name: "a", formulas: UIDS }] })), /^pack\.subs a card is missing/, "sub card")
    hit(card({ purpose: "" }), /purpose must be/, "empty purpose")
    hit(card({ purpose: "x".repeat(161) }), /161 characters/, "long purpose")
    eq(card({ purpose: "x".repeat(160) }), [])
    hit(card({ purpose_ar: undefined }), /purpose_ar/, "no purpose_ar")
    hit(card({ owns: [] }), /owns must be 1 to 6/, "no owns")
    hit(card({ owns: Array(7).fill("x") }), /owns must be 1 to 6/, "seven owns")
    hit(card({ accountabilities: Array(6).fill("x") }), /accountabilities must be 1 to 5/, "six accountabilities")
    hit(card({ not: "x" }), /not must be an array/, "not not an array")
    hit(card({ not: [{ what: "x" }] }), /not\[0\] must be/, "not entry without to")
    hit(card({ in: [{ what: "x" }] }), /in\[0\] must be \{ from, what \}/, "in without from")
    hit(card({ out: [{ to: "x" }] }), /out\[0\] must be \{ to, what \}/, "out without what")
    eq(card({ in: [{ from: "a school", what: "a request" }], out: [{ to: "anyone", what: "a quote" }] }), [], "in and out are free text")
    hit(card({ metric: { result: "x" } }), /metric must be/, "metric without leading")
    eq(card({ metric: { result: "x", leading: "y", source: "a file" } }), [])
    hit(card({ metric: { result: "x", leading: "y", source: 3 } }), /metric\.source/, "source not a string")
    hit(card({ gates: [""] }), /gates must be/, "empty gate")
    hit(card({ cadence: undefined }), /cadence must be an array/, "no cadence")
    hit(card({ split_when: 3 }), /split_when must be a string/, "split_when")
    eq(card({ split_when: "one more head" }), [])
    hit(card({ purpse: "typo" }), /unknown key "purpse"/, "typo key")
    hit(card({ not: [] }, { sub: true }), /not needs at least one entry for a sub/, "a sub needs a not")
    eq(card({ not: [] }), [], "a department may have an empty not")
  })
  t("unit C: not.to is a known unit and not the unit itself", () => {
    const card = (to, unit2 = "d") => lintCard({ ...CARD, not: [{ what: "x", to }] }, "card", { unit: unit2, known: UINFO.known, formulaIds: new Set(), jobKeys: null })
    eq(card("ceo"), [])
    eq(card("b"), [], "a sub of another pack")
    eq(card("bare"), [], "a department folder")
    hit(card("ghost"), /"ghost" is not a unit/, "unknown unit")
    hit(card("d"), /the unit itself/, "itself")
    hit(card("a", "a"), /the unit itself/, "a sub itself")
  })
  t("unit C: a cadence entry has a unique id, a valid when, and real formula and job", () => {
    const cad = (c, extra = {}) => lintCard({ ...CARD, cadence: c }, "card", { unit: "d", known: UINFO.known, formulaIds: new Set(UIDS), jobKeys: new Set(["job.one"]), ...extra })
    const e1 = { id: "weekly-review", when: "weekly:sun", what: "Review" }
    eq(cad([e1, { id: "d.daily", when: "daily", what: "x", formula: "d.x", job: "job.one" }, { id: "m", when: "monthly:1", what: "x" }, { id: "m2", when: "monthly:-7", what: "x" }, { id: "m3", when: "monthly:28", what: "x" }]), [])
    hit(cad([e1, e1]), /duplicate id/, "duplicate id")
    hit(cad([{ ...e1, id: "Weekly" }]), /id must be lowercase/, "uppercase id")
    for (const w of ["weekly:xyz", "monthly:29", "monthly:0", "monthly:-8", "hourly", "weekly"]) hit(cad([{ ...e1, when: w }]), /when must be/, w)
    hit(cad([{ ...e1, what: "" }]), /what must be/, "empty what")
    hit(cad([{ ...e1, formula: "d.ghost" }]), /formula "d\.ghost" is not a formula of this department/, "unknown formula")
    hit(cad([{ ...e1, job: "job.two" }]), /job "job\.two" is no job/, "unknown job")
    hit(cad([{ ...e1, extra: 1 }]), /unknown key "extra"/, "stray key")
    // a department's settings.json jobs count, and so do the real engine jobs
    withMini(() => {
      const withJob = (job) => {
        fs.writeFileSync(path.join(DEPT_DIR, "mini", "pack.json"), JSON.stringify({ ...loadPack("mini"), card: { ...CARD, cadence: [{ id: "c", when: "daily", what: "x", job }] } }))
        return lint("mini").filter((m) => /cadence/.test(m))
      }
      eq(withJob("hermes:mini"), [], "settings.json lists hermes:mini")
      eq(withJob("job.nothing").length, 1)
      const real = Object.keys(readJson(path.join(ROOT, ".claude", "engine.json"))?.jobs ?? {}).find((k) => !k.startsWith("$"))
      if (real) eq(withJob(real), [], `engine.json job ${real}`)
    }, { doc: { jobs: [{ key: "hermes:mini", label: { en: "J", ar: "ج" } }] } })
  })
  t("unit D: a quick action has its own id and is exactly one of a formula, a page or a tool", () => {
    const run = (q) => unit(UP({ quickActions: [...UQ("a"), { subs: ["a"], ...q }] }))
    const F = { prompt: "p", label_en: "L", label_ar: "ل" }
    eq(run({ open: "/x" }), [])
    eq(run({ id: "d.page", open: "/x" }), [], "a page may carry its own id")
    eq(run({ exec: { argv: ["node", "~/.claude/skills/produce/scripts/produce.mjs"] } }), [])
    eq(run({ id: "d.x.mine", formula: "d.x", ...F, set: { who: "me" } }), [], "a second action on one formula: its own id plus formula")
    hit(run({}), /exactly one of/, "none")
    hit(run({ id: "d.x", ...F }), /id d\.x is used twice/, "two actions may not share an id")
    hit(run({ id: "d.q", formula: "d.x", ...F, open: "/x" }), /found formula \+ open/, "two kinds")
    hit(run({ open: "/x", exec: {} }), /found open \+ exec/, "open and exec")
    hit(run({ id: "d.ghost", ...F }), /id d\.ghost is not a formula/, "id is not a formula and names none")
    hit(run({ id: "d.q", formula: "d.ghost", ...F }), /formula d\.ghost is not a formula/, "formula does not exist")
    hit(run({ id: "d.q", formula: "d.x", ...F, set: "no" }), /set must be an object/, "set not an object")
    hit(run({ prompt: "only a prompt" }), /exactly one of/, "a bare prompt is no kind")
  })
  t("unit D: every quick action names its subs, in packs that have subs", () => {
    const run = (q, pack = {}) => unit(UP({ quickActions: [...UQ("a"), q], ...pack }))
    eq(run({ open: "/x", subs: ["a"] }), [])
    hit(run({ open: "/x" }), /subs must be a non-empty list/, "missing subs")
    hit(run({ open: "/x", subs: [] }), /subs must be a non-empty list/, "empty subs")
    // a pack without subs does not need the key
    eq(unit({ name: "d", card: CARD, formulas: UIDS, quickActions: [{ open: "/x" }] }), [])
    // the sub name is checked against the pack by lintExtras, in lint()
    withMini(() => hit(lint("mini"), /quickActions\[0\]: subs: "ghost" is not a sub-department/, "unknown sub"), { pack: { quickActions: [{ open: "/x", subs: ["ghost"] }] } })
  })
  t("unit D: a formula action keeps prompt, label_en and label_ar", () => {
    const run = (over) => unit(UP({ quickActions: [...UQ("a"), { ...qa("d.x.again", ["a"]), formula: "d.x", ...over }] }))
    eq(run({}), [])
    for (const k of ["prompt", "label_en", "label_ar"]) {
      hit(run({ [k]: "" }), new RegExp(`non-empty ${k}`), `empty ${k}`)
      hit(run({ [k]: undefined }), new RegExp(`non-empty ${k}`), `no ${k}`)
    }
    eq(unit(UP({ quickActions: [...UQ("a"), { open: "/x", subs: ["a"] }] })), [], "a page needs no prompt")
  })
  t("unit E: a sub has three formulas of its own and three quick actions", () => {
    eq(unit(UP()), [])
    hit(unit(UP({ subs: [{ name: "a", formulas: ["d.x", "d.y"], card: CARD }], formulas: ["d.z"] })), /pack\.subs a: 2 of its formulas have it as home, at least 3/, "two formulas")
    hit(unit(UP({ subs: [{ name: "a", formulas: [], card: CARD }], formulas: UIDS })), /pack\.subs a: 0 of its formulas/, "none")
    hit(unit(UP({ quickActions: UQ("a").slice(0, 2) })), /pack\.subs a: 2 quick actions name it in subs, at least 3/, "two actions")
    hit(unit(UP({ quickActions: UQ("a").slice(0, 1) })), /1 quick action names it/, "one action")
    eq(unit({ name: "d", card: CARD, formulas: UIDS }), [], "a pack with no subs has nothing to cover")
  })
  t("unit F: two formulas of a department may not claim one trigger phrase", () => {
    const fs3 = (a, b) => [UF("d.x", { triggers: { en: a, ar: ["اول"] } }), UF("d.y", { triggers: { en: b, ar: ["ثان"] } }), UF("d.z")]
    eq(unit(UP(), fs3(["make it"], ["build it"])), [])
    hit(unit(UP(), fs3(["Make  it!"], ["make it"])), /^trigger "Make {2}it!" is claimed by d\.x and d\.y$/, "folded by norm")
    const arabic = [UF("d.x", { triggers: { en: ["a1"], ar: ["أنشئ"] } }), UF("d.y", { triggers: { en: ["a2"], ar: ["انشئ"] } }), UF("d.z")]
    hit(unit(UP(), arabic), /is claimed by d\.x and d\.y/, "Arabic folds too")
    const both = [UF("d.x", { triggers: { en: ["same", "other"], ar: ["اول"] } }), UF("d.y", { triggers: { en: ["same", "other"], ar: ["ثان"] } }), UF("d.z")]
    eq(unit(UP(), both).filter((m) => /claimed/.test(m)).length, 2, "one message per phrase")
    eq(unit(UP(), [UF("d.x", { triggers: { en: ["same", "same"], ar: ["اول"] } }), UF("d.y"), UF("d.z")]), [], "one formula repeating itself is no collision")
  })
  t("unit G: a root pack may have no subs, and takes only its own name as keywords.en", () => {
    const root = { name: "ceo", level: "root", card: CARD, formulas: UIDS, keywords: { en: ["ceo"], ar: ["المدير"] } }
    eq(unit(root), [])
    eq(unit({ ...root, subs: [{ name: "x", formulas: [], card: CARD }], quickActions: [{ open: "/x" }] }), [], "no coverage or quick-action subs for a root")
    hit(unit({ ...root, keywords: { en: ["ceo", "sales"] } }), /keywords\.en of the root unit must be exactly \["ceo"\]/, "extra word")
    hit(unit({ ...root, keywords: { en: [] } }), /exactly \["ceo"\]/, "no word")
    hit(unit({ ...root, keywords: undefined }), /exactly \["ceo"\]/, "no keywords")
    hit(unit({ ...root, level: "department" }), /pack\.level must be "root"/, "bad level")
    hit(unit({ ...UP(), level: "sub" }), /pack\.level must be "root"/, "bad level on a department")
    eq(unit({ ...root, quickActions: [{ open: "/x", subs: ["a"] }] }).filter((m) => /subs must be/.test(m)), [])
    hit(unit({ ...root, card: undefined }), /pack\.card is missing/, "a root still needs a card")
  })
  t("unit: lint(dept) carries the unit rules; a throw-away department with a card and homes is clean", () =>
    withMini(() => {
      eq(lint("mini").filter((x) => !/board formula with role/.test(x)), [])
      fs.writeFileSync(path.join(DEPT_DIR, "mini", "pack.json"), JSON.stringify({ ...loadPack("mini"), card: undefined, formulas: ["mini.a"] }))
      const m = lint("mini")
      hit(m, /^pack\.card is missing/, "card")
      hit(m, /mini\.b: has no home/, "home")
    }))
  t("lintPackExtras: each plus and data rule has a failing case", () => {
    const info = { formulaIds: new Set(["mini.a"]), sources: new Set(["leads"]) }
    const src = { kind: "source", id: "leads", label: { en: "L", ar: "ل" } }
    const bad = (plus, n = 1) => eq(lintPackExtras({ plus }, info).length, n, JSON.stringify(plus))
    eq(lintPackExtras({ data: "own", plus: [{ kind: "attach", id: "link" }, { kind: "action", id: "mini.a" }, src] }, info), [])
    eq(lintPackExtras({}, info), [])
    ok(lintPackExtras({ plus: {} }, info)[0].includes("must be an array"), "plus must be an array")
    bad([{ kind: "menu", id: "x" }])
    bad([{ kind: "attach", id: "camera" }])
    bad([{ kind: "action", id: "mini.zzz" }])
    bad([{ kind: "source", id: "nope", label: { en: "N" } }])
    bad([{ kind: "source", id: "leads" }])
    bad([{ kind: "attach", id: "image" }, { kind: "attach", id: "image" }])
    bad([{ kind: "action", id: "mini.a", icon: 3 }])
    eq(lintPackExtras({ data: "public" }, info).length, 1)
    ok(lintExtras({ slots: {}, data: "private" }).length === 0 && lintExtras({ slots: {}, data: "own" }).length === 0, "header data ok")
    eq(lintExtras({ slots: {}, data: "shared" }).length, 1)
  })
  t("plusOf: action rows are completed from the formula; default rows when the pack has no plus", () => {
    withMini(() => {
      const rows = plusOf("mini")
      eq(rows[0], { kind: "attach", id: "image" })
      eq(rows[1], { kind: "action", id: "mini.a", label: { en: "Do A", ar: "افعل أ" }, icon: "Phone" })
      eq(rows[2], { kind: "action", id: "mini.b", label: { en: "Custom", ar: "مخصص" }, icon: "Wand" })
      eq(rows[3], { kind: "source", id: "leads", label: { en: "Leads", ar: "العملاء" }, icon: "Users" })
      eq(rows.length, 5)
      eq(plusOf("bare").map((r) => r.id), ["image", "video", "audio", "document", "whatsapp"])
      ok(plusOf("bare").every((r) => r.kind === "attach"), "defaults are attach rows")
    })
  })
  t("fill and board carry data: the formula's value, else the pack's, else own; a redirect decides by the target", () => {
    withMini(() => {
      const ctx = mk("sales-none")
      eq(fill(ctx, "mini", "mini.a", {}).data, "private")
      eq(fill(ctx, "mini", "mini.b", {}).data, "own")
      eq(board(ctx, "mini", { login: "abdout" }).options.map((o) => [o.id, o.data]).sort(), [["mini.a", "private"], ["mini.b", "own"]])
      eq(dataOf({}, {}), "own")
      eq(fill(ctx, "video", "video.film.plan", { repo: "hogwarts" }).data, "own")
    })
  })
  t("settings: a department with no settings.json (bare) keeps the error and the plus rows", () =>
    withMini(() => {
      const r = settings(mk("none"), "bare", {})
      eq(r.error, "no settings")
      ok(Array.isArray(r.plus), "plus rows still come back")
    }))
  t("settings without a ledger: groups, passed-through source tab, project null, plus; no settings.json keeps the error and adds plus", () => {
    withMini(() => {
      const ctx = mk("sales-none")
      const r = settings(ctx, "mini", {})
      eq(Object.keys(r), ["dept", "lang", "project", "tabs", "sentence", "open", "plus"])
      eq(r.open, null)
      eq([r.dept, r.lang, r.project], ["mini", null, null])
      eq(r.tabs[1], { id: "leads", label: { en: "Leads", ar: "العملاء" }, source: "leads" })
      const g = r.tabs[0].groups[0]
      eq([g.key, g.default, g.current, g.options.map((o) => o.value)], ["tone", "warm", "warm", ["warm", "cold"]])
      eq(r.plus.length, 5)
      const b = settings(ctx, "bare", {})
      eq(b.error, "no settings")
      eq(b.plus.length, 5)
    })
  })
  t("compose without a ledger: any tab's formula decides; no formula still returns set, sentence, keywords, tools", () => {
    withMini(() => {
      const ctx = mk("sales-none")
      const a = compose(ctx, "mini", {})
      eq([a.formula, a.route, a.set, a.workflow], ["mini.a", "plan", { who: "Ali" }, null])
      eq([a.keywords, a.tools, a.sentence.en], [["produce"], ["Read"], "Make a thing warmly"])
      const c = compose(ctx, "mini", { set: { tone: "cold" } })
      eq([c.formula, c.route, c.record, c.set, c.sentence.en, c.keywords, c.tools, c.unknown], [null, null, null, { who: "Sam" }, "cold", [], [], []])
    })
  })
  // ---- tab conditions (`when`), --all, jobs and the default sub ----
  const sh = (repo, extra = {}) => settings(mk("none"), "sales", { repo, ...extra })
  const tabIds = (r) => r.tabs.map((x) => x.id)
  t("settings (sales): the default sub is outreach, so each repo gets only the tabs that fit it, bare of `when` and `jobs`", () => {
    eq(tabIds(sh("hogwarts")), ["wave", "out", "today", "funnel", "doors", "new", "line", "words", "jobs"])
    eq(tabIds(sh("mkan")), ["wave", "out", "mkan-funnel", "viewings", "new", "words", "jobs"])
    eq(tabIds(sh("kun")), ["wave", "out", "new", "words", "jobs"])
    eq(tabIds(sh("hogwarts", { sub: "deals" })), ["board", "today", "funnel", "jobs"])
    eq(tabIds(sh("mkan", { sub: "deals" })), ["board", "mkan-funnel", "viewings", "jobs"])
    eq(tabIds(sh("kun", { sub: "deals" })), ["board", "jobs"])
    eq(tabIds(sh("hogwarts", { sub: "chat" })), ["chats", "words", "jobs"])
    eq(tabIds(sh("hogwarts", { sub: "leads" })), ["schools", "new", "jobs"])
    eq(tabIds(sh("mkan", { sub: "leads" })), ["tenants", "brokers", "new", "jobs"])
    eq(tabIds(sh("kun", { sub: "leads" })), ["businesses", "new", "jobs"])
    eq(tabIds(sh("hogwarts", { sub: "payments" })), ["due", "jobs"])
    eq(tabIds(sh("mkan", { sub: "payments" })), ["money", "jobs"])
    const r = sh("hogwarts")
    ok(!("jobs" in r) && r.tabs.every((x) => !("when" in x)), "no when, no jobs without --all")
    eq(Object.keys(r), ["dept", "lang", "project", "tabs", "sentence", "open", "plus"])
  })
  t("settings (sales): open falls to the first visible tab when its own is hidden", () => {
    eq(sh("hogwarts").open, "wave")
    eq(sh("hogwarts", { sub: "leads" }).open, "schools")
    eq(sh("hogwarts", { sub: "chat" }).open, "chats")
    eq(sh("hogwarts", { sub: "deals" }).open, "board")
    eq(sh("mkan").open, "wave", "the Queue shows for every repo, so Mkan opens on it too")
    eq(sh("hogwarts", { sub: "payments" }).open, "due")
  })
  t("settings (sales): blocks any shows Pitch only when a block is picked, and only for leads, outreach and deals", () => {
    ok(!tabIds(sh("hogwarts")).includes("pitch"), "no block, no pitch")
    eq(tabIds(sh("hogwarts", { block: "attendance" })), ["wave", "out", "today", "funnel", "doors", "new", "line", "words", "pitch", "jobs"])
    eq(tabIds(sh("hogwarts", { sub: "deals", block: "attendance" })), ["board", "today", "funnel", "pitch", "jobs"])
    eq(tabIds(sh("hogwarts", { sub: "leads", block: "attendance" })), ["schools", "new", "pitch", "jobs"])
    ok(!tabIds(sh("hogwarts", { sub: "chat", block: "attendance" })).includes("pitch"), "chat has no pitch")
    eq(tabIds(sh("mkan", { block: "listing" })), ["wave", "out", "mkan-funnel", "viewings", "new", "words", "pitch", "jobs"])
    ok(!tabIds(sh("hogwarts", { sub: "payments", block: "attendance" })).includes("pitch"), "payments has no pitch")
    const g = sh("hogwarts", { block: "attendance" }).tabs.find((x) => x.id === "pitch").groups[0]
    eq([g.key, g.default, g.options.map((o) => o.value)], ["pitch", "message", ["message", "demo"]])
  })
  t("settings: a `plain` tab stays for an app that asks without a sub, and follows its `when` once a sub is given", () => {
    const ids = (input) => settings(mk("none"), "marketing", { repo: "hogwarts", ...input }).tabs.map((x) => x.id)
    ok(ids({}).includes("measure"), "asked without a sub")
    ok(!ids({ sub: "content" }).includes("measure"), "content")
    ok(ids({ sub: "social" }).includes("measure"), "social carries analytics")
  })
  t("settings (marketing): the tabs of each sub, and Publish (`legacy`) only for the released app", () => {
    const ids = (input) => settings(mk("none"), "marketing", { repo: "hogwarts", ...input }).tabs.map((x) => x.id)
    eq(ids({ sub: "social" }), ["queue", "post", "calendar", "media", "measure", "jobs"])
    eq(ids({ sub: "content" }), ["draft", "kind", "jobs"])
    eq(ids({ sub: "campaigns" }), ["calendar", "kind", "jobs"])
    eq(ids({ sub: "brand" }), ["kind", "jobs"])
    eq(ids({}), ["queue", "post", "calendar", "media", "draft", "publish", "measure", "kind", "jobs"], "the released app: no sub, no --all")
    ok(!ids({ all: true }).includes("publish"), "never under --all")
    ok(!ids({ sub: "social" }).includes("publish"), "never once a sub is asked")
    eq(settings(mk("none"), "marketing", { repo: "hogwarts", sub: "social" }).open, "queue")
  })
  t("settings (marketing): the Post tab is a choice tab with a source; a hidden option composes but is never offered", () => {
    const r = settings(mk("none"), "marketing", { repo: "hogwarts", sub: "social" })
    const post = r.tabs.find((x) => x.id === "post")
    eq([post.source, post.groups.map((g) => g.key)], ["social-post", ["brand", "channel", "format"]])
    eq(post.groups[2].options.map((o) => o.value), ["text", "image", "gallery", "video", "imageOnly", "videoOnly", "carousel", "story", "reel"])
    eq(post.groups[1].options.map((o) => o.value), ["Facebook", "Instagram", "LinkedIn", "TikTok", "WhatsApp", "X", "Snapchat"])
    ok(!JSON.stringify(r).includes('"hidden"'), "the flag is not sent")
    const c = compose(mk("none"), "marketing", { repo: "hogwarts", sub: "social", set: { brand: "Mkan", channel: "X", format: "reel" } })
    eq([c.picks, c.set.format, c.unknown], [{ brand: "Mkan", channel: "X", format: "reel" }, "reel", []])
    const old = compose(mk("none"), "marketing", { repo: "hogwarts", sub: "content", set: { format: "post" } })
    eq([old.picks.format, old.set.format, old.unknown], ["post", "post", []], "a saved `post` still composes")
  })
  t("compose (marketing): a conditional choice tab counts when it fits, given picks or not; a plain tab counts for an app with no sub", () => {
    const m = (input) => compose(mk("none"), "marketing", { repo: "hogwarts", ...input })
    eq(Object.keys(m({ sub: "social" }).picks), ["brand", "channel", "format"], "social: Post only")
    eq(m({ sub: "social", set: { brand: "Mkan" } }).formula, null, "no New in social, no kind")
    eq(m({ sub: "content", set: { brand: "Mkan" } }).formula, "marketing.feature.post", "New still counts its defaults next to a given pick")
    eq(m({ set: { brand: "Mkan" } }).formula, "marketing.feature.post", "the released app (no sub) composes the New tab it was shown")
  })
  t("settings: every department follows the Sales menu: a default sub, at most six tabs per sub and repo (Video's production sub shows its nine), work before New, no choice tab conditioned on a block", () => {
    for (const dept of ["business", "image", "marketing", "rnd", "support", "tech", "video"]) {
      const pack = loadPack(dept)
      const doc = deptJson(dept, "settings.json")
      ok(defaultSubOf(pack), `${dept}: a default sub`)
      ok(doc.tabs.every((x) => !x.keys || !x.when?.blocks), `${dept}: a choice tab conditioned on a block would drop its slots from compose`)
      for (const sub of pack.subs.map((x) => x.name)) for (const repo of pack.repos) {
        const ids = settings(mk("none"), dept, { repo, sub }).tabs.map((x) => x.id)
        ok(ids.length >= 2 && ids.length <= (dept === "video" && sub === "production" ? 9 : 6), `${dept}/${sub}/${repo}: ${ids.length} tabs`)
        ok(ids.indexOf("kind") > 0 || !ids.includes("kind") || ids.length === 2, `${dept}/${sub}/${repo}: New comes after the work (or the sub has none)`)
      }
    }
  })
  t("lintSettings: `within` names another tab, one level deep, and only a source tab has it", () => {
    const L = { en: "x", ar: "س" }
    const lint = (tabs) => lintSettings({ tabs: tabs.map((x) => ({ label: L, source: "crm", ...x })), choices: {} }, {}).filter((m) => m.includes("within"))
    eq(lint([{ id: "a" }, { id: "b", within: ["a"] }]), [])
    eq(lint([{ id: "a", within: ["a"] }]).length, 1, "itself")
    eq(lint([{ id: "a", within: ["z"] }]).length, 1, "no such tab")
    eq(lint([{ id: "a", within: [] }]).length, 1, "empty")
    eq(lint([{ id: "a" }, { id: "b", within: ["a"] }, { id: "c", within: ["b"] }]).length, 1, "two deep")
  })
  t("settings --all (sales): every tab with its `when`, and the jobs with label, subs, repos and confirm", () => {
    const r = sh("mkan", { all: true })
    eq(tabIds(r), ["wave", "out", "board", "today", "funnel", "mkan-funnel", "viewings", "chats", "schools", "tenants", "brokers", "businesses", "doors", "new", "line", "words", "due", "money", "pitch", "jobs"])
    eq(r.tabs.find((x) => x.id === "pitch").when, { subs: ["leads", "outreach", "deals"], blocks: "any" })
    eq(r.tabs.find((x) => x.id === "line").when, { subs: ["outreach"], repos: ["hogwarts"] })
    eq(["line", "doors", "new", "wave"].map((id) => r.tabs.find((x) => x.id === id).within), [["out"], ["today"], ["today", "viewings"], undefined], "a held tab names its hosts")
    eq(r.tabs.find((x) => x.id === "chats").when, { subs: ["chat"], repos: ["hogwarts"] })
    eq(r.tabs.find((x) => x.id === "money").when, { subs: ["payments"], repos: ["mkan", "kun"] })
    eq(r.tabs.find((x) => x.id === "jobs").when, { repos: ["hogwarts", "mkan", "kun"] })
    eq(r.open, "wave")
    eq(r.jobs.length, 18)
    const w = r.jobs.find((j) => j.key === "sales-weekly")
    eq([w.subs, w.repos, Object.keys(w.label), w.confirm], [["outreach"], ["hogwarts"], ["en", "ar"], null])
    eq(r.jobs.find((j) => j.key === "funnel").confirm, null)
    ok(r.jobs.every((j) => j.label.en && j.label.ar), "labels in both languages")
  })
  t("compose (sales): nothing counts without a tab that fits or a given pick; a given pick next to a block keeps pitch out", () => {
    eq(compose(mk("none"), "sales", { repo: "hogwarts" }).formula, null)
    const p = compose(mk("none"), "sales", { repo: "hogwarts", block: "attendance" })
    eq([p.formula, p.picks, p.set.pitch_kind], ["sales.block.pitch", { pitch: "message" }, "message"])
    eq(compose(mk("none"), "sales", { repo: "hogwarts", block: "attendance", set: { pitch: "demo" } }).set.pitch_kind, "demo")
    const k = compose(mk("none"), "sales", { repo: "hogwarts", block: "attendance", set: { kind: "proposal" } })
    eq([k.formula, k.picks], ["sales.proposal.write", { kind: "proposal" }], "pitch is not dragged in by its default")
    eq(compose(mk("none"), "sales", { repo: "hogwarts", set: { kind: "proposal" } }).formula, "sales.proposal.write", "the lanes still compose")
    eq(compose(mk("none"), "sales", { repo: "hogwarts", sub: "leads", block: "x" }).picks, { pitch: "message" })
  })
  t("tabFits: missing lists mean no condition; blocks any needs a block; a list needs one of its blocks", () => {
    ok(tabFits(null, {}) && tabFits({}, { sub: "x", repo: "y", block: "z" }), "none")
    ok(tabFits({ subs: ["a"] }, { sub: "a" }) && !tabFits({ subs: ["a"] }, { sub: "b" }), "subs")
    ok(tabFits({ repos: ["r"] }, { repo: "r" }) && !tabFits({ repos: ["r"] }, { repo: "q" }), "repos")
    ok(!tabFits({ blocks: "any" }, {}) && tabFits({ blocks: "any" }, { block: "b" }), "any")
    ok(tabFits({ blocks: ["b"] }, { block: "b" }) && !tabFits({ blocks: ["b"] }, { block: "c" }) && !tabFits({ blocks: ["b"] }, {}), "list")
    ok(tabFits({ subs: ["a"], repos: ["r"] }, {}), "an unpicked sub or repo is not filtered")
  })
  t("a department with no `when` is unchanged: --all adds when null and jobs [], the plain answer is as before", () =>
    withMini(() => {
      const r = settings(mk("none"), "mini", { all: true })
      eq(r.tabs.map((x) => x.when), [null, null])
      eq(r.jobs, [])
      eq(Object.keys(settings(mk("none"), "mini", {})), ["dept", "lang", "project", "tabs", "sentence", "open", "plus"])
    }))
  t("the default sub: a pack's `default: true` picks the sub the menu filters on; none means no sub filter", () => {
    const tabs = [
      { id: "a", label: { en: "A", ar: "أ" }, source: "xa", when: { subs: ["one"] } },
      { id: "b", label: { en: "B", ar: "ب" }, source: "xb", when: { subs: ["two"] } },
      { id: "c", label: { en: "C", ar: "ج" }, source: "xc" },
    ]
    const subs = (d1, d2) => [{ name: "one", ...(d1 ? { default: true } : {}) }, { name: "two", ...(d2 ? { default: true } : {}) }]
    const ids = (pack) => withMini(() => settings(mk("none"), "mini", { ...{} }).tabs.map((x) => x.id), { pack: { plus: undefined, subs: pack }, doc: { tabs, open: "b" } })
    eq(ids(subs(true, false)), ["a", "c"])
    eq(ids(subs(false, true)), ["b", "c"])
    eq(ids(subs(false, false)), ["a", "b", "c"], "no default, no sub filter")
    eq(withMini(() => settings(mk("none"), "mini", {}).open, { pack: { subs: subs(true, false) }, doc: { tabs, open: "b" } }), "a", "open b is hidden: the first visible tab")
    eq(defaultSubOf({ subs: subs(false, true) }), "two")
    eq(defaultSubOf({}), null)
  })
  t("lint: a second default sub, a non-boolean default, bad when and bad jobs are each caught", () => {
    const tab = { id: "a", label: { en: "A", ar: "أ" }, source: "xa" }
    // the unit standard (cards, coverage of the sub fixtures) has its own tests: leave its messages out here
    const run = (pack, doc) => withMini(() => { const u = unitLint("mini", loadPack("mini"), loadFormulas("mini").formulas); return lint("mini").filter((m) => !u.includes(m)) }, { pack: { plus: undefined, ...pack }, doc: { tabs: [tab], ...doc } }).filter((m) => !/board formula with role/.test(m))
    const subs = [{ name: "one", default: true }, { name: "two" }]
    eq(run({ subs }, {}), [])
    ok(run({ subs: [{ name: "one", default: true }, { name: "two", default: true }] }, {}).some((m) => /only one sub/.test(m)), "two defaults")
    ok(run({ subs: [{ name: "one", default: "yes" }] }, {}).some((m) => /default must be true or false/.test(m)), "not a boolean")
    const when = (w) => run({ subs, repos: ["r1"] }, { tabs: [{ ...tab, when: w }] })
    eq(when({ subs: ["one"], repos: ["r1"], blocks: "any" }), [])
    eq(when({ blocks: ["b1", "b2"] }), [])
    ok(when({ subs: ["ghost"] }).some((m) => /not a sub-department/.test(m)), "unknown sub")
    ok(when({ repos: ["ghost"] }).some((m) => /not a repo/.test(m)), "unknown repo")
    ok(when({ blocks: "some" }).some((m) => /blocks must be/.test(m)), "blocks string")
    ok(when({ blocks: [] }).some((m) => /blocks must be/.test(m)), "blocks empty")
    ok(when({ subs: [] }).some((m) => /subs must be/.test(m)), "subs empty")
    ok(when({ nope: 1 }).some((m) => /not a condition/.test(m)), "stray key")
    ok(when("any").some((m) => /must be an object/.test(m)), "not an object")
  })
  t("lintJobs: label en+ar, unique key, a job of engine.json or a hermes:/gh: job, known subs and repos, confirm shape", () => {
    const run = (jobs, info = { subs: new Set(["leads"]), repos: new Set(["hogwarts"]), jobKeys: new Set(["funnel"]) }) => { const errs = []; lintJobs(jobs, info, (m) => errs.push(m)); return errs }
    const L = { en: "A", ar: "أ" }
    eq(run([{ key: "funnel", label: L, subs: null, repos: ["hogwarts"], confirm: null }, { key: "hermes:any-job", label: L, subs: ["leads"], repos: null, confirm: L }, { key: "gh:databayt/kun/x.yml", label: L }]), [])
    eq(run(undefined), [])
    ok(run({}).length === 1, "not an array")
    ok(run([{ key: "funnel", label: { en: "A" } }]).length === 1, "label needs ar")
    ok(run([{ key: "funnel", label: L }, { key: "funnel", label: L }]).some((m) => /duplicate/.test(m)), "duplicate key")
    ok(run([{ key: "ghost", label: L }]).some((m) => /no job of engine.json \(and not a hermes: or gh: job\)/.test(m)), "key not in engine.json")
    ok(run([{ key: "funnel", label: L, subs: ["ghost"] }]).some((m) => /subs: "ghost"/.test(m)), "unknown sub")
    ok(run([{ key: "funnel", label: L, repos: ["ghost"] }]).some((m) => /repos: "ghost"/.test(m)), "unknown repo")
    ok(run([{ key: "funnel", label: L, repos: [] }]).length === 1, "empty list")
    ok(run([{ key: "funnel", label: L, confirm: { en: "x" } }]).length === 1, "confirm needs ar")
    ok(run([{ label: L }]).length === 1, "no key")
    eq(run([{ key: "anything", label: L }], {}), [], "no engine.json known: a key is just a string")
  })
  t("lintSettings: no stages.json makes stage optional and an error when given; any lowercase source id passes", () => {
    const info = { formulas: miniFormulas, hasStages: false }
    const x = miniSettings()
    delete x.choices.kind.stage
    x.tabs.push({ id: "s", label: { en: "S", ar: "س" }, source: "my-leads2" })
    eq(lintSettings(x, info), [])
    x.choices.kind.stage = "request"
    ok(lintSettings(x, info).some((m) => m.includes("but the department has no stages.json")), "stage given without stages.json")
    delete x.choices.kind.stage
    x.tabs[1].source = "Leads"
    eq(lintSettings(x, info).length, 1, "uppercase source id")
    ok(lintSettings(miniSettings(), { formulas: miniFormulas }).length === 0, "with stages the stage is still required and checked")
    const y = miniSettings()
    delete y.choices.kind.stage
    ok(lintSettings(y, { formulas: miniFormulas }).length === 1, "stage missing with stages.json")
    const z = miniSettings()
    delete z.line
    eq(lintSettings(z, { formulas: miniFormulas }), [], "line is optional")
  })
  const miniStages = () => ({
    stages: STAGE_KEYS.map((k, i) => ({ key: k, n: i + 1, ask: "script", gate: null, lane: "script", tool: "produce", owns: k === "request" ? ["kind"] : [] })),
    tools: { produce: { lane: "script" } },
  })
  const stageInfo = { settings: miniSettings(), lanes: new Set(["script", "build", "escalate"]), formulaIds: new Set(["video.a"]) }
  t("lintStages: a clean doc passes; missing stage, escalate lane, paid tool without price or signup are caught", () => {
    eq(lintStages(miniStages(), stageInfo), [])
    const d = (fn) => { const x = miniStages(); fn(x); return lintStages(x, stageInfo) }
    ok(d((x) => x.stages.pop()).length >= 1, "missing stage key")
    ok(d((x) => (x.stages[1].lane = "escalate")).length === 1, "escalate lane")
    ok(d((x) => (x.tools.produce.lane = "escalate")).length === 1, "escalate tool lane")
    ok(d((x) => (x.tools.produce.paid = true)).length === 2, "paid without price and without setup.signup")
    ok(d((x) => Object.assign(x.tools.produce, { paid: true, price: "$1" })).length === 1, "paid without setup.signup")
    eq(d((x) => Object.assign(x.tools.produce, { paid: true, price: "$1", setup: { signup: "https://example.com" } })), [])
    ok(d((x) => (x.tools.produce.staged = true)).length === 1, "staged is retired")
    ok(d((x) => (x.tools.produce.order = "video.nope")).length === 1, "order is no formula")
    ok(d((x) => (x.stages[0].owns = [])).length === 1, "a choice nobody owns")
    ok(d((x) => (x.stages[2].tool = "ghost")).length === 1, "unknown tool")
    ok(d((x) => (x.stages[0].ask = "model")).length === 1, "bad ask")
    ok(d((x) => (x.stages[0].gate = "maybe")).length === 1, "bad gate")
    ok(d((x) => (x.stages[3].n = 9)).length === 1, "n out of order")
  })
  t("parity: the stage copy in produce.mjs is stages.json, and a drift is found and rewritten", () => {
    const text = fs.readFileSync(PRODUCE_MJS, "utf8")
    const st = readJson(path.join(ROOT, "departments", "video", "stages.json"))
    eq(st.stages.map((x) => x.key), STAGE_KEYS)
    eq(fallbackDrift(text, st.stages).same, true, "the copy in the repo is in step")
    const moved = st.stages.map((x) => (x.key === "research" ? { ...x, file: "02-research/notes.md" } : x))
    const r = fallbackDrift(text, moved)
    eq(r.same, false, "a changed deliverable is a drift")
    ok(r.text.includes('  ["research", "02-research/notes.md"],'), "the rewrite carries the new deliverable")
    eq(fallbackDrift(r.text, moved).same, true, "the rewritten file is in step")
    eq(r.text.length - text.length, "02-research/notes.md".length - "02-research/product-research.md".length, "nothing outside the block changed")
    ok(fallbackBlock(st.stages).includes('  ["approval", null],'), "a stage with no deliverable is null")
    eq(fallbackDrift("no markers here", st.stages).error, "produce.mjs has no stages:fallback block")
  })
  // ---- plan: the formula as an execution plan ----
  t("plan: header steps win; else the Deliverable bullets; unknown formula answers an error; data, route, agents, items", () => {
    withMini(({ pack }) => {
      const ctx = mk("sales-none")
      const put = (id, extra, deliverable) => {
        const h = { id, label: { en: id, ar: id }, icon: "Star", when: { intent: "do it" }, route: "plan", gate: null, slots: { who: { ask: "Who?" } }, drive: 0.5, weight: 1, role: "next", board: true, record: "none", triggers: { en: ["a", "b", "c", "d", "e", "f", "g"], ar: ["أ"] }, ...extra }
        fs.writeFileSync(path.join(DEPT_DIR, "mini", "formulas", id + ".md"), "---\n" + JSON.stringify(h) + "\n---\n\n## Task\nDo it for {{who}}.\n\n## Context\n- x\n\n## References\n- x\n\n## Constraints\n- x\n\n## Deliverable\n" + deliverable)
      }
      put("mini.c", { steps: ["First", { en: "Second", ar: "ثانيا" }], skills: ["scrape"], tools: ["Read"], workflow: "wf" }, "- ignored bullet\n")
      put("mini.d", {}, "- Draft for {{who}}\n- A table of {{limit}} rows\n\nnot a bullet\n")
      const a = plan(ctx, "mini", "mini.c", {})
      eq(a.steps, [{ text: "First" }, { text: "Second" }])
      eq([a.steps_from, a.skills, a.tools, a.workflow, a.stages], ["steps", ["scrape"], ["Read"], "wf", []])
      eq(a.keywords, { en: ["a", "b", "c", "d", "e", "f"], ar: ["أ"] })
      eq([a.data, a.intent, a.record, a.gate, a.route.id, a.dept], ["private", "do it", "none", null, "plan", "mini"])
      const b = plan(ctx, "mini", "mini.d", { set: { who: "Ali" } })
      eq([b.steps_from, b.steps], ["deliverable", [{ text: "Draft for Ali" }, { text: "A table of limit rows" }]])
      eq(plan(ctx, "mini", "mini.a", {}).data, "private")
      eq(plan(ctx, "mini", "mini.b", {}).data, "own")
      eq(plan(ctx, "mini", "nope.nope", {}), { error: "unknown formula nope.nope in mini" })
      eq(plan(ctx, "nodept", "x.y", {}).error, "unknown formula x.y in nodept")
      // the pack's route object, lead, guard and items come through
      fs.writeFileSync(path.join(DEPT_DIR, "mini", "pack.json"), JSON.stringify({ ...pack, lead: "lead1", guard: "plan-agent", items: ["skill:funnel", "agent:lead"], repos: ["kun"], routes: [{ id: "plan", mode: "plan", lane: "judge", agent: "plan-agent", label_en: "Plan first", label_ar: "خطة" }] }))
      const c = plan(ctx, "mini", "mini.c", {})
      const judge = readJson(path.join(ROOT, ".claude", "engine.json"))?.lanes?.judge ?? {}
      eq(c.route, { id: "plan", mode: "plan", lane: "judge", agent: "plan-agent", model: judge.model ?? null, effort: judge.effort ?? null, label: { en: "Plan first", ar: "خطة" } })
      eq([c.agents, c.skills, c.items, c.repos], [["plan-agent", "lead1"], ["scrape", "funnel"], ["skill:funnel", "agent:lead"], ["kun"]])
    })
  })
  t("plan: a department with stages returns them all, or the one stage the header names", () => {
    withMini(() => {
      const ctx = mk("sales-none")
      const base = { id: "st.a", label: { en: "A", ar: "أ" }, icon: "Star", when: { intent: "x" }, route: "plan", gate: null, slots: {}, drive: 0.5, weight: 1, role: "next", board: true, record: "none", triggers: { en: ["a"], ar: ["أ"] } }
      const body = "\n---\n\n## Task\nGo.\n\n## Context\n- x\n\n## References\n- x\n\n## Constraints\n- x\n\n## Deliverable\n- One\n"
      fs.mkdirSync(path.join(DEPT_DIR, "st", "formulas"), { recursive: true })
      fs.writeFileSync(path.join(DEPT_DIR, "st", "pack.json"), JSON.stringify({ name: "st", title: "St", routes: [{ id: "plan" }], formula: { en: "## Task" } }))
      fs.writeFileSync(path.join(DEPT_DIR, "st", "stages.json"), JSON.stringify(miniStages()))
      fs.writeFileSync(path.join(DEPT_DIR, "st", "formulas", "st.a.md"), "---\n" + JSON.stringify(base) + body)
      fs.writeFileSync(path.join(DEPT_DIR, "st", "formulas", "st.b.md"), "---\n" + JSON.stringify({ ...base, id: "st.b", when: { intent: "x", stage: "script" } }) + body)
      const all = plan(ctx, "st", "st.a", {})
      eq(all.stages.length, STAGE_KEYS.length)
      eq(all.stages[0], { n: 1, key: "request", label: null, tool: "produce", lane: "script", gate: null })
      eq(all.tools, ["produce"])
      const one = plan(ctx, "st", "st.b", {})
      eq(one.stages.map((s) => s.key), ["script"])
      eq(one.steps, [{ text: "One" }])
    })
  })
  t("plan: lintExtras checks header steps", () => {
    eq(lintExtras({ slots: {}, steps: ["a", { en: "b", ar: "ب" }] }), [])
    eq(lintExtras({ slots: {}, steps: [] }).length, 1)
    eq(lintExtras({ slots: {}, steps: "a" }).length, 1)
    eq(lintExtras({ slots: {}, steps: ["", { en: "b" }, 3] }).length, 3)
  })
  t("settings: open passes through and lint names a tab that does not exist", () => {
    withMini(({ doc }) => {
      eq(settings(mk("sales-none"), "mini", {}).open, null)
      fs.writeFileSync(path.join(DEPT_DIR, "mini", "settings.json"), JSON.stringify({ ...doc, open: "leads" }))
      eq(settings(mk("sales-none"), "mini", {}).open, "leads")
      eq(lint("mini").filter((x) => /open/.test(x)), [])
      fs.writeFileSync(path.join(DEPT_DIR, "mini", "settings.json"), JSON.stringify({ ...doc, open: "ghost" }))
      eq(lint("mini").filter((x) => /open/.test(x)).length, 1)
    })
    eq(settings(mk("sales-none"), "support", {}).open, "waiting")
  })
  // ---- lanes: a department's types.json is a generic contract (formula, slot, any choice in defaults, recipe) ----
  const withLane = (fn) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "station-lane-"))
    const prev = DEPT_DIR
    const wr = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true })
      fs.writeFileSync(path.join(tmp, rel), typeof text === "string" ? text : JSON.stringify(text))
    }
    const header = { id: "lane.make", label: { en: "Make", ar: "اصنع" }, icon: "Star", when: { intent: "x" }, route: "plan", gate: null, drive: 0.5, weight: 1, role: "next", board: true, record: "none", triggers: { en: ["make a thing"], ar: ["اصنع شيئا"] },
      slots: { lane_type: { choice: ["a", "b"], default: "a" }, recipe: { lane: "recipe", of: "lane_type", default: "no recipe" }, lane_questions: { lane: "questions", of: "lane_type", default: "none" } } }
    const formula = "---\n" + JSON.stringify(header, null, 2) + "\n---\n\n## Task\nMake {{lane_type}}.\n\n## Context\n- The lane:\n\n{{recipe}}\n\n- Lane questions: {{lane_questions}}\n\n## References\n- x\n\n## Constraints\n- x\n\n## Deliverable\n- x\n\nDone when: x is there.\n"
    const bil = (en, ar) => ({ en, ar })
    const settingsDoc = {
      tabs: [{ id: "kind", label: bil("Kind", "النوع"), keys: ["kind"] }, { id: "tone", label: bil("Tone", "النبرة"), keys: ["tone"] }],
      sentence: bil("{kind} · {tone}", "{kind} · {tone}"),
      choices: {
        kind: { label: bil("Kind", "النوع"), q: bil("Which?", "أيهما؟"), default: "a", options: [] },
        tone: { label: bil("Tone", "النبرة"), q: bil("Tone?", "النبرة؟"), default: "warm", options: [{ value: "warm", label: bil("Warm", "دافئ"), say: bil("warm", "دافئ") }, { value: "cold", label: bil("Cold", "بارد"), say: bil("cold", "بارد") }] },
      },
    }
    const typesDoc = {
      formula: "lane.make", slot: "lane_type",
      types: {
        a: { label: bil("Alpha", "ألفا"), say: bil("Make a thing for alpha", "اصنع شيئا"), hint: bil("h", "ه"), subject: { default: "main", hint: "who" }, defaults: { tone: "cold" },
          recipe: { tools: ["scrape"], models: { draft: "build", review: "judge" }, effort: "low", gates: ["the owner reads the draft"],
            questions: [{ id: "depth", q: bil("How deep?", "ما العمق؟"), options: [{ value: "short", label: bil("Short", "قصير") }, { value: "long", label: bil("Long", "طويل"), hint: bil("Takes longer", "أطول") }], default: "long" }] } },
        b: { label: bil("Beta", "بيتا"), say: bil("Make a thing for beta", "اصنع شيئا"), hint: bil("h", "ه"), subject: { default: "main", hint: "who" } },
      },
    }
    try {
      wr("lane/pack.json", { name: "lane", title: "Lane", routes: [{ id: "plan" }], formula: { en: "## Task" }, card: { purpose: "Make lanes.", purpose_ar: "اصنع.", owns: ["lanes"], not: [], accountabilities: ["Make"], in: [], out: [], metric: { result: "a", leading: "b" }, cadence: [], gates: [] }, formulas: ["lane.make"] })
      wr("lane/formulas/lane.make.md", formula)
      wr("lane/settings.json", settingsDoc)
      wr("lane/types.json", typesDoc)
      DEPT_DIR = tmp
      return fn({ typesDoc, settingsDoc, wr })
    } finally {
      DEPT_DIR = prev
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }
  const SKILLS_OK = new Set(["scrape"])
  const LANES_OK = new Set(["build", "judge", "script", "escalate"])
  t("lanes: a non-video department's types.json lints clean and withTypes injects its options with its formula and slot", () => {
    withLane(() => {
      eq(lint("lane").filter((x) => !/board formula with role/.test(x)), [])
      const o = withTypes(readJson(path.join(DEPT_DIR, "lane", "settings.json")), "lane", "anyrepo").choices.kind.options
      eq(o.map((x) => x.value), ["a", "b"])
      eq([o[0].formula, o[0].sets, o[0].workflow, o[0].recipe.effort, o[1].recipe], ["lane.make", { lane_type: "a" }, undefined, "low", undefined])
      eq(settings(mk("sales-none"), "lane", {}).tabs[0].groups[0].options.map((x) => x.value), ["a", "b"])
      const c = compose(mk("sales-none"), "lane", { set: { kind: "a" } })
      eq([c.formula, c.set.lane_type, c.picks.tone, c.unknown], ["lane.make", "a", "cold", []])
      eq(compose(mk("sales-none"), "lane", { set: { kind: "b" } }).set.lane_type, "b")
    })
  })
  t("lintTypes: defaults, models, questions, formula, skip, tools and effort each have a failing case", () => {
    withLane(({ typesDoc, settingsDoc }) => {
      const { formulas } = loadFormulas("lane")
      const info = { formulas, settings: settingsDoc, stages: null, lanes: LANES_OK, skills: SKILLS_OK, agents: new Set(["video"]) }
      eq(lintTypes(typesDoc, info), [])
      const d = (fn, over = {}) => { const x = JSON.parse(JSON.stringify(typesDoc)); fn(x); return lintTypes(x, { ...info, ...over }) }
      const one = (errs, re, label) => (eq(errs.length, 1, `${label}: ${errs.join(" | ")}`), ok(re.test(errs[0]), `${label}: ${errs[0]}`))
      one(d((x) => (x.types.a.defaults.tone = "lukewarm")), /defaults\.tone "lukewarm" is not an option/, "bad default value")
      one(d((x) => (x.types.a.defaults = { mood: "x" })), /defaults\.mood is not a choice/, "bad default key")
      one(d((x) => (x.types.a.recipe.models.draft = "nope")), /models\.draft: "nope"/, "bad model lane")
      one(d((x) => (x.types.a.recipe.models.draft = "escalate")), /models\.draft: "escalate"/, "escalate lane")
      one(d((x) => { const q = x.types.a.recipe.questions[0]; x.types.a.recipe.questions = [q, { ...q, id: "q2" }, { ...q, id: "q3" }, { ...q, id: "q4" }] }), /at most 3/, "four questions")
      one(d((x) => { const q = x.types.a.recipe.questions[0]; q.options = [q.options[0]]; q.default = q.options[0].value }), /at least 2 options/, "one option")
      one(d((x) => (x.types.a.recipe.questions[0].default = "zzz")), /default "zzz"/, "default not an option")
      one(d((x) => delete x.types.a.recipe.questions[0].q.ar), /q needs en and ar/, "question not bilingual")
      one(d((x) => (x.types.a.formula = "lane.ghost")), /formula lane\.ghost is not a formula/, "missing formula")
      one(d((x) => { delete x.formula; x.types.b.formula = "lane.make" }), /type a: no formula/, "no formula resolvable")
      one(d((x) => (x.types.a.say.en = "Do something")), /say\.en must contain a trigger of lane\.make/, "say misses a trigger")
      const gs = d((x) => (x.slot = "ghost"))
      ok(gs.length === 2 && gs.every((m) => /no slot "ghost"/.test(m)), `slot the formula lacks (one error per type): ${gs.join(" | ")}`)
      one(d((x) => (x.types.a.recipe.skip = ["research"])), /skip needs the department's stages\.json/, "skip without stages")
      one(d((x) => { x.types.a.recipe.tools = ["produce"]; x.types.a.recipe.skip = ["ghost"] }, { stages: miniStages() }), /skip: "ghost"/, "unknown stage")
      eq(d((x) => { x.types.a.recipe.tools = ["produce"]; x.types.a.recipe.skip = ["research"] }, { stages: miniStages() }), [], "a real stage and a stage tool")
      one(d((x) => (x.types.a.recipe.tools = ["nothing"])), /"nothing" is neither a skill nor an agent/, "unknown tool")
      eq(d((x) => (x.types.a.recipe.tools = ["video"])), [], "an agent is a tool too")
      one(d((x) => (x.types.a.recipe.tools = ["scrape"]), { stages: miniStages() }), /"scrape" is not in stages\.json tools/, "with stages the tool must be a stage tool")
      one(d((x) => (x.types.a.recipe.effort = "max")), /effort must be one of/, "bad effort")
      one(d((x) => (x.types.a.recipe.extra = 1)), /extra is not a recipe field/, "unknown recipe field")
      one(d((x) => (x.types.a.hint.en = "Fable")), /never name the escalate model/, "escalate model name")
    })
  })
  t("fill: {{recipe}} renders the table, {{lane_questions}} the kun-questions objects; a type without a recipe shows the defaults", () => {
    withLane(() => {
      const a = fill(mk("sales-none"), "lane", "lane.make", { set: { lane_type: "a" } })
      eq(a.missing, [])
      ok(a.prompt.includes("| Step | Tool | Model lane | Effort | Gate |"), "table head")
      ok(a.prompt.includes("| draft | scrape | build | low | - |") && a.prompt.includes("| review | scrape | judge | low | - |"), `rows: ${a.prompt}`)
      ok(a.prompt.includes("Tools allowed: scrape.") && a.prompt.includes("Gates: the owner reads the draft."), "tools and gates lines")
      const line = a.prompt.split("\n").find((l) => l.startsWith('{"question"'))
      const q = JSON.parse(line)
      eq([q.question, q.header, q.multiSelect, q.options.map((o) => o.label), q.options.map((o) => o.description)], ["How deep?", "Depth", false, ["Long (Recommended)", "Short"], ["Takes longer", "short"]])
      ok(a.prompt.includes("Put these 1 lane question first in the `kun-questions` block"), "instruction line")
      const b = fill(mk("sales-none"), "lane", "lane.make", { set: { lane_type: "b" } })
      ok(b.prompt.includes("no recipe") && b.prompt.includes("Lane questions: none"), "defaults")
      eq(b.missing, [])
      eq(fill(mk("sales-none"), "lane", "lane.make", {}).prompt.includes("| draft |"), true, "the slot default type is a")
    })
  })
  t("recipeTable: skipped stages, a model-less recipe and the stage's own tool and gate", () => {
    const stages = { stages: [{ key: "script", tool: "agent", gate: "script" }, { key: "assets", tool: "shoot", gate: null }] }
    const t1 = recipeTable({ tools: ["agent", "shoot"], models: { script: "judge", assets: "build" }, effort: "high", gates: ["script gate: owner"], skip: ["visual", "audio"] }, stages)
    ok(t1.includes("| script | agent | judge | high | script |") && t1.includes("| assets | shoot | build | high | - |"), t1)
    ok(t1.includes("Skipped stages (not needed for this lane): visual, audio."), "skip line")
    ok(recipeTable({ tools: ["a", "b"], effort: "low" }, null).includes("| all steps | a, b | - | low | - |"), "no models")
    eq(laneQuestionObjects({}), [])
  })
  t("lanes command: the catalogue in order, per repo, empty for a department without types.json", () => {
    withLane(() => {
      const l = lanesOf("lane", null)
      eq(l.map((x) => x.id), ["a", "b"])
      eq([l[0].formula, l[0].slot, l[0].defaults, l[0].recipe.effort, l[1].recipe], ["lane.make", "lane_type", { tone: "cold" }, "low", null])
      ok(laneLine(l[0]).includes("a ") && laneLine(l[0]).includes("→ lane.make") && laneLine(l[0]).includes("tone=cold") && laneLine(l[0]).includes("[tools scrape · models draft:build+review:judge · effort low · gates 1 · 1 question]"), laneLine(l[0]))
    })
    eq(lanesOf("no-such-dept", null), [])
    eq(lanesOf("video", "mkan").map((x) => x.id).includes("listing"), true)
    eq(lanesOf("video", "mkan").map((x) => x.id).includes("spotlight"), false, "per repo")
    const r = spawnSync(process.execPath, [SELF, "lanes", "--dept", "no-such-dept", "--json"], { encoding: "utf8" })
    eq([r.status, JSON.parse(r.stdout).lanes], [0, []])
    const v = spawnSync(process.execPath, [SELF, "lanes", "--dept", "video", "--repo", "hogwarts"], { encoding: "utf8" })
    eq(v.status, 0)
    ok(v.stdout.split("\n")[0].startsWith("introduction") && v.stdout.includes("→ video.film.plan"), v.stdout)
  })
  t("match: the words name a lane and set its slot", () => {
    const m = match(mk("none"), "video", "make an academy video for teachers", "hogwarts")
    eq([m.id, m.set.film_type, m.lane], ["video.film.plan", "academy", "academy"])
    const a = match(mk("none"), "video", "فيديو درس للرياضيات", "hogwarts")
    eq(a.set.film_type, "course")
    eq(match(mk("none"), "tech", "fix a bug on the login page", "hogwarts").set.lane, "bug")
    eq(laneIn("video", "a listing video", "hogwarts"), null, "per repo")
  })
  // ---- the sentence reader: word overlap in a throw-away department, never the real banks ----
  const withReader = (fn) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "station-reader-"))
    const prev = DEPT_DIR
    const put = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true })
      fs.writeFileSync(path.join(tmp, rel), text)
    }
    const f = (id, en, ar) => put(`rd/formulas/${id}.md`, "---\n" + JSON.stringify({ id, label: { en: id, ar: id }, when: { intent: "x" }, triggers: { en, ar } }) + "\n---\n\n## Task\nx\n")
    f("rd.one", ["make a widget"], [])
    f("rd.two", ["open the vault"], [])
    f("rd.three", ["call the ghost"], [])
    put("rd/pack.json", JSON.stringify({ name: "rd" }))
    const q = (id, formula, prompt, split) => JSON.stringify({ id, prompt, lang: "en", formula, kind: "paraphrase", split })
    put("rd/bank.jsonl", [q("q.rd.1", "rd.one", "reticulate splines for the gizmo", "train"), q("q.rd.2", "rd.two", "polish brass doorknobs nightly", "train"), q("q.rd.h", "rd.three", "wibble wobble quuxify", "holdout")].join("\n") + "\n")
    put("_shared/bank.jsonl", "")
    try {
      DEPT_DIR = tmp
      fn(makeCtx({ fixtures: tmp, today: "2026-11-23" }))
    } finally {
      DEPT_DIR = prev
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }
  t("match: a whole trigger phrase still wins as before, now marked by phrase", () =>
    withReader((ctx) => {
      const m = match(ctx, "rd", "please make a widget now", "")
      eq([m.id, m.by, m.confidence], ["rd.one", "phrase", 0.99])
    }))
  t("match: a paraphrase with no phrase reaches its formula by the sentence, under the 0.6 bar", () =>
    withReader((ctx) => {
      const m = match(ctx, "rd", "reticulate the splines of that gizmo please", "")
      eq([m.id, m.by], ["rd.one", "sentence"])
      ok(m.confidence <= 0.59 && m.confidence >= 0.3, `confidence ${m.confidence}`)
      eq(m.set, {})
      eq(match(ctx, "rd", "reticulate the splines of that gizmo please", "").dept, null)
    }))
  t("match: an unrelated sentence returns no formula, and the reader can be switched off", () =>
    withReader((ctx) => {
      eq(match(ctx, "rd", "what is the weather like in Kigali tomorrow", "").id, null)
      eq(match({ ...ctx, reader: false }, "rd", "reticulate the splines of that gizmo please", "").id, null)
    }))
  t("sentenceIn: `without` removes one question from the index; a holdout question is never in it", () =>
    withReader((ctx) => {
      const top = (text, without) => sentenceIn(ctx, "rd", text, { without })[0]?.id ?? null
      eq(top("reticulate splines gizmo"), "rd.one")
      eq(top("reticulate splines gizmo", "q.rd.1"), null, "left out, no other line holds those words")
      eq(top("polish brass doorknobs", "q.rd.1"), "rd.two", "another question stays")
      eq(top("wibble wobble quuxify"), null, "the holdout line is not read")
      ok(!JSON.stringify([...readerIndex("rd", loadFormulas("rd").formulas, { stem: 0 }).fs]).includes("quuxify"), "its words are nowhere in the index")
    }))
  t("read: the reader's list, best first, no threshold; [] when off or nothing shares a word", () =>
    withReader((ctx) => {
      const r = read(ctx, "rd", "reticulate splines gizmo")
      eq(r[0].id, "rd.one")
      ok(r.length <= READ_MAX && r.every((x) => x.score > 0 && x.score <= 1) && r.every((x, i) => i === 0 || r[i - 1].score >= x.score), JSON.stringify(r))
      ok(read(ctx, "rd", "reticulate").length > 0, "a weak read still lists (the ranker decides)")
      eq(read(ctx, "rd", "reticulate splines gizmo", { without: "q.rd.1" }), [], "leave-one-out")
      eq(read({ ...ctx, reader: false }, "rd", "reticulate splines gizmo"), [])
      eq(read(ctx, "rd", "wibble wobble quuxify"), [], "the holdout line is not read")
    }))
  t("match: carries the read of its department, and changes nothing else", () =>
    withReader((ctx) => {
      const m = match(ctx, "rd", "reticulate the splines of that gizmo please", "")
      eq([m.id, m.by, m.dept, m.set], ["rd.one", "sentence", null, {}])
      eq(m.read, read(ctx, "rd", "reticulate the splines of that gizmo please"))
      eq(match({ ...ctx, reader: false }, "rd", "reticulate the splines of that gizmo please", "").read, [])
      eq(match(ctx, "rd", "please make a widget now", "").by, "phrase")
    }))
  t("match: a prompt sent to another department carries no read", () => {
    const m = match(mk("none"), "tech", "video make an academy video for teachers", "")
    eq([m.dept, m.read], ["video", []])
  })
  t("log: a shown line (empty id, ids, pos) is no pick, no dismissal, no run, and breaks nothing", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "station-shown-"))
    try {
      const ts = "2026-11-22T09:30:00Z"
      const lines = [
        { ts, dept: "video", id: "a.b", event: "pick", pos: 1 },
        { ts, dept: "video", id: "", event: "shown", ids: ["a.b", "", "c.d"] },
        { ts, dept: "video", id: "", event: "shown", ids: "x", pos: "y" },
        { ts, dept: "video", id: "c.d", event: "dismiss" },
        { ts, dept: "video", id: null, event: "run", ok: true },
      ]
      fs.writeFileSync(path.join(tmp, "log.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\n")
      eq(loadLog(makeCtx({ fixtures: tmp, today: "2026-11-23" }), "video"), { "a.b": 1, "c.d": -1 })
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
  t("norm: Arabic forms fold together", () => eq(norm("إنتاج  فيديو"), norm("انتاج فيديو")))
  console.log(`station: ${pass} passed, ${fails.length} failed`)
  return fails.length === 0
}

// ---- cli -------------------------------------------------------------------------------------------
function parseArgs(argv) {
  const a = { _: [], set: {} }
  const val = new Set(["dept", "repo", "login", "health", "lang", "project", "sub", "block", "issue", "issue-title", "issue-labels", "sources"])
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i]
    if (x === "--set") {
      const kv = argv[++i] ?? ""
      const k = kv.indexOf("=")
      if (k > 0) a.set[kv.slice(0, k)] = kv.slice(k + 1)
    } else if (x.startsWith("--") && val.has(x.slice(2))) a[x.slice(2)] = argv[++i]
    else if (x.startsWith("--")) a[x.slice(2)] = true
    else a._.push(x)
  }
  return a
}
const focusArgs = (a) => ({ sub: a.sub, block: a.block, issue: a.issue, issueTitle: a["issue-title"], issueLabels: a["issue-labels"] })
function out(a, obj, human) {
  if (a.json) console.log(JSON.stringify(obj, null, 2))
  else console.log(human(obj))
}
function main() {
  const a = parseArgs(process.argv.slice(2))
  const cmd = a._[0]
  const ctx = makeCtx()
  const dept = a.dept || "video"
  if (a.test || cmd === "selftest" || cmd === "test") process.exit(runTests() ? 0 : 1)
  if (a.page) return void page()
  if (cmd === "refresh-issues") {
    const data = fetchIssues(dept, a.repo || "", a.login || "")
    const file = cacheFile(dept, a.repo, a.login)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ ts: Date.now(), tried: Date.now(), data }))
    return
  }
  if (cmd === "lint") {
    const only = a.dept || a._[1]
    const depts = only ? [only] : departments().filter((d) => fs.existsSync(path.join(ROOT, "departments", d, "formulas")))
    let bad = 0
    for (const d of depts) {
      const errs = lint(d, { write: a.write === true })
      bad += errs.length
      for (const e of errs) console.error(`station lint (${d}): ${e}`)
      if (!errs.length) console.log(`station lint (${d}): ${loadFormulas(d).formulas.length} formulas ok`)
    }
    process.exit(bad ? 1 : 0)
  }
  if (cmd === "quick") {
    if (a._[1] !== "ledger") {
      console.error("usage: station.mjs quick ledger [--dept d] [--json]")
      process.exit(2)
    }
    const rows = quickLedger(ctx, a.dept || "")
    return console.log(a.json ? JSON.stringify(rows, null, 2) : ledgerLines(rows))
  }
  try {
    if (cmd === "board") return out(a, board(ctx, dept, { repo: a.repo, login: a.login, health: a.health, lang: a.lang, all: a.all === true, ...focusArgs(a) }), (r) => r.options.map((o) => `${o.role.padEnd(8)}${o.id.padEnd(26)}${o.score}  ${o.why.join(", ")}`).join("\n"))
    if (cmd === "fill") return out(a, fill(ctx, dept, a._[1], { repo: a.repo, login: a.login, set: a.set, project: a.project, ...focusArgs(a) }), (r) => r.prompt + (r.missing.length ? `\n\n(missing: ${r.missing.join(", ")})` : ""))
    if (cmd === "questions") return out(a, questions(ctx, dept, a._[1], { repo: a.repo, login: a.login, set: a.set, project: a.project }), (r) => r.questions.map((x) => `${x.slot} [${x.kind}] ${x.q.en} (current: ${x.current ?? "-"})`).join("\n"))
    if (cmd === "plan") return out(a, plan(ctx, dept, a._[1], { repo: a.repo, login: a.login, set: a.set }), (r) => (r.error ? r.error : r.steps.map((s, i) => `${i + 1}. ${s.text}`).join("\n")))
    if (cmd === "settings") return out(a, settings(ctx, dept, { repo: a.repo, project: a.project, sub: a.sub, block: a.block, all: a.all === true, sources: typeof a.sources === "string" ? a.sources.split(",").map((x) => x.trim()).filter(Boolean) : [] }), (r) => (r.error ? r.error : r.tabs.map((t) => t.id).join(" · ")))
    if (cmd === "compose") return out(a, compose(ctx, dept, { repo: a.repo, login: a.login, set: a.set, project: a.project, sub: a.sub, block: a.block }), (r) => (r.error ? r.error : `${r.formula ?? "no formula"}\n${r.sentence.en}`))
    if (cmd === "stage") return out(a, stage(ctx, dept, a._[1], { repo: a.repo, project: a.project }), (r) => (r.error ? r.error : r.summary.join("\n")))
    if (cmd === "lanes") return out(a, { department: dept, repo: a.repo || null, lanes: lanesOf(dept, a.repo) }, (r) => r.lanes.map(laneLine).join("\n"))
    if (cmd === "match") return out(a, match(ctx, dept, a._.slice(1).join(" "), a.repo, { sub: a.sub, block: a.block }), (r) => `${r.id ?? "none"} (${r.confidence})${r.dept ? ` dept=${r.dept}` : ""}`)
  } catch (e) {
    // never fail loudly: the app reads JSON and treats an empty answer as "nothing to show"
    console.log(JSON.stringify({ error: String(e?.message ?? e), department: dept, options: [] }))
    return
  }
  console.error("usage: station.mjs board|fill|questions|match|settings|compose|stage|lanes|quick|lint|selftest|--page  (see the header of this file)")
  process.exit(2)
}
if (process.argv[1] && path.resolve(process.argv[1]) === SELF) main()
