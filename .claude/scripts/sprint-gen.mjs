#!/usr/bin/env node
// sprint-gen.mjs — sprints and issues write themselves (databayt/kun#267). Judgment by Claude, rules by Node.
//
//   node .claude/scripts/sprint-gen.mjs plan --sprint N|next [--rebalance] [--dry-run] [--json]
//       Gathers state at zero tokens (open and closed issues per repo/dept, aware.md, the North Star, formulas,
//       team, toolkit catalogs, departments/sprint-policy.json), then makes ONE headless Claude call for the
//       sprint's tasks. Node checks quotas, lint, the public guard and inline links; on a violation it re-asks
//       once with the errors. Then it appends the tasks to departments/sprint.json and mirrors the sprint.
//       `next` is a no-op unless the next sprint starts within 2 days and has no tasks yet (the daily launchd tick).
//       --rebalance counts the sprint's open tasks and fills the gap to the policy mix; nothing is ever removed.
//       When sub-sprints (entries with `sub: "<dept>.<sub>"`) are seeded for the next period and enrolled
//       (engine.json -> jobs.sub-tick.subs), `next` writes their tasks instead of a flat company sprint;
//       with none seeded it behaves exactly as above.
//   node .claude/scripts/sprint-gen.mjs plan --sub <dept.sub> (--from-talk <notes file> | --from-json <file>) [--sprint N|next] [--dry-run]
//       One sub-department's sprint (databayt/kun#376): goal, dod, metrics, epics -> stories -> tasks, sharing the
//       company sprint's number and dates. --from-talk makes ONE headless Claude call on the notes; --from-json takes a
//       sub-sprint already written (no model call). Both are validated, then appended to departments/sprint.json. The
//       issues come from `sprint.mjs mirror --sub <dept.sub> --create`.
//   node .claude/scripts/sprint-gen.mjs join --from-json <file> [--dry-run] [--json]
//       Issues that are already filed join the running sprint of their sub (kun#626): [{sub, issue, title, owner, points,
//       priority, human}]. They go under one story, "Agreed in meetings". No model call, nothing is filed. An issue already in
//       a sprint, or a sub with no sprint today, is reported and left out. The label that holds a task back from the
//       automatic queue (needs:human) is on the issue, put there by whoever filed it.
//   node .claude/scripts/sprint-gen.mjs follow [--since ISO] [--dry-run]
//       A task closed as completed AND accepted gets at most one next task in the same line (id <closed>-next,
//       after=<closed>). Default window: since the last tick (~/.claude/state/sprint-follow.json).
//   node .claude/scripts/sprint-gen.mjs restyle --sprint N [--dry-run]
//       Rewrites an issue body into the standard ONLY when the live body is byte for byte the old generated one.
//   node .claude/scripts/sprint-gen.mjs --test
//       golden cases with a fake gh and a fake claude (SPRINT_GEN_FAKE_CLAUDE=<file>), no network
//
// The model call: `KUN_JOB=sprint:<cmd> bash ~/.claude/bin/kun-claude.sh -p --model opus --max-turns 1 --tools ""
// --no-session-persistence --output-format json`, the prompt on stdin. Subscription only: ANTHROPIC_API_KEY is
// removed from the child's environment, and no SDK is used. Exit 75 (plan limit or daily cap) is passed on as a
// deferral. Every real run is one ledger row (job-run.sh from launchd; runs_record when run by hand) and kun-claude.sh
// adds its own row per model call. Node built-ins only.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { spawnSync } from "node:child_process"
import { refusePublic } from "./lib/public-guard.mjs"
import { buildBody, loadCatalog, resolveToolkit, titleFor } from "../../scripts/issues/body.mjs"
import { loadSprints, saveSprints, makeCtx, lintSprints, runMirror, makeGh, bodyFor, legacyBodyFor, issueTitle, isRich, parseBlock, hasTaskBlock, currentSprint, nextSprint, today as todayStr, fakeGh, isSub, subSprintFor, currentSubSprints } from "./sprint.mjs"

const SELF = fileURLToPath(import.meta.url)
const ROOT = path.resolve(path.dirname(SELF), "../..")
const HOME = os.homedir()
const PRIORITIES = ["P0", "P1", "P2", "P3"]
const DAY = 86400000

const readJson = (p, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"))
  } catch {
    return d
  }
}
const readText = (p, max = 0) => {
  try {
    const t = fs.readFileSync(p, "utf8")
    return max ? t.slice(0, max) : t
  } catch {
    return ""
  }
}
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim()
const str = (v) => (typeof v === "string" ? v.trim() : "")
const dayNum = (iso) => Math.round(Date.parse(iso + "T00:00:00Z") / DAY)

// ── policy ─────────────────────────────────────────────────────────────────
export const DEFAULT_POLICY = {
  repo_mix: { hogwarts: 0.55, mkan: 0.35, other: 0.1 },
  dept_mix: { sales: 0.35, support: 0.2, marketing: 0.2, video: 0.15, other: 0.1 },
  tolerance: 0.1,
  points_per_person: 8,
  avg_points: 2.5,
  max_tasks: 60,
  focus_repos: ["hogwarts", "mkan"],
  toolkit: { min: 3, max: 7, max_inline: 1 },
  next_sprint_within_days: 2,
}
export const loadPolicy = (root = ROOT) => ({ ...DEFAULT_POLICY, ...(readJson(path.join(root, "departments", "sprint-policy.json"), {}) ?? {}) })
// Points one sprint can carry: the sum over people of people[].points, else the policy default.
export const capacityOf = (team, policy) => (team.people ?? []).reduce((n, p) => n + (Number(p.points) > 0 ? Number(p.points) : policy.points_per_person), 0)

// ── quotas ─────────────────────────────────────────────────────────────────
// A key the mix does not name counts as `other`.
export const bucketOf = (mix, key) => (key !== "other" && Object.prototype.hasOwnProperty.call(mix, key) ? key : "other")
const pct = (x) => Math.round(x * 100) + "%"
// rows: [{repo, dept}]. One line per share that sits farther from its target than the tolerance.
export function quotaErrors(rows, policy) {
  const errs = []
  if (!rows.length) return errs
  for (const [field, mix] of [["repo", policy.repo_mix], ["dept", policy.dept_mix]]) {
    const n = {}
    for (const r of rows) n[bucketOf(mix, r[field])] = (n[bucketOf(mix, r[field])] ?? 0) + 1
    for (const [k, target] of Object.entries(mix)) {
      const share = (n[k] ?? 0) / rows.length
      if (Math.abs(share - target) > policy.tolerance + 1e-9) errs.push(field + " " + k + " is " + pct(share) + " of the sprint's tasks (" + (n[k] ?? 0) + " of " + rows.length + "), target " + pct(target) + " ± " + pct(policy.tolerance))
    }
  }
  return errs
}
// The (repo bucket, dept bucket) pairs a run must add. count = a fixed number (a fresh plan); null = as few as it takes
// to bring every share inside the tolerance, never more than cap (a rebalance: existing tasks stay).
export function planSlots(existing, policy, { count = null, cap = policy.max_tasks } = {}) {
  const rows = existing.map((e) => ({ repo: e.repo, dept: e.dept }))
  const nR = {}
  const nD = {}
  for (const r of rows) {
    nR[bucketOf(policy.repo_mix, r.repo)] = (nR[bucketOf(policy.repo_mix, r.repo)] ?? 0) + 1
    nD[bucketOf(policy.dept_mix, r.dept)] = (nD[bucketOf(policy.dept_mix, r.dept)] ?? 0) + 1
  }
  // the bucket farthest under its target share, given one more task
  const pick = (mix, n) => {
    let best = null
    for (const [k, target] of Object.entries(mix)) {
      const deficit = target * (rows.length + 1) - (n[k] ?? 0)
      if (!best || deficit > best.deficit + 1e-12) best = { k, deficit }
    }
    return best.k
  }
  const slots = []
  while (count != null ? slots.length < count : slots.length < cap && (rows.length === 0 || quotaErrors(rows, policy).length > 0)) {
    const repo = pick(policy.repo_mix, nR)
    const dept = pick(policy.dept_mix, nD)
    nR[repo] = (nR[repo] ?? 0) + 1
    nD[dept] = (nD[dept] ?? 0) + 1
    slots.push({ repo, dept })
    rows.push({ repo, dept })
  }
  return slots
}
const slotText = (slots, policy) => {
  const n = {}
  for (const s of slots) n[s.repo + "|" + s.dept] = (n[s.repo + "|" + s.dept] ?? 0) + 1
  const repoWord = (r) => (r === "other" ? "any repo except " + policy.focus_repos.join(" and ") + " (kun, marketing, machine, ...)" : r)
  const deptWord = (d) => (d === "other" ? "tech, business, image or rnd" : d)
  return Object.entries(n).map(([k, c]) => "- " + c + " x repo " + repoWord(k.split("|")[0]) + ", department " + deptWord(k.split("|")[1])).join("\n")
}

// ── model output ───────────────────────────────────────────────────────────
// Strict JSON out of a reply that may carry fences or a sentence around it. null when there is none.
export function extractJson(text) {
  const raw = String(text ?? "").trim()
  const tries = [raw]
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  if (fence) tries.push(fence[1].trim())
  const a = raw.search(/[[{]/)
  if (a >= 0) {
    const close = raw[a] === "[" ? "]" : "}"
    const b = raw.lastIndexOf(close)
    if (b > a) tries.push(raw.slice(a, b + 1))
  }
  for (const t of tries)
    try {
      return JSON.parse(t)
    } catch {
      /* next */
    }
  return null
}
const asTasks = (v) => (Array.isArray(v) ? v : Array.isArray(v?.tasks) ? v.tasks : null)

class Deferred extends Error {}

// One headless Claude call. Fake in tests (SPRINT_GEN_FAKE_CLAUDE=<file>: a JSON array, one reply per call, the last repeats).
let fakeCalls = 0
export function callClaude(prompt, job) {
  const fake = process.env.SPRINT_GEN_FAKE_CLAUDE
  if (fake) {
    const list = readJson(fake, [])
    const r = list[Math.min(fakeCalls++, list.length - 1)]
    return typeof r === "string" ? r : JSON.stringify(r)
  }
  const bin = path.join(HOME, ".claude", "bin", "kun-claude.sh")
  const env = { ...process.env, KUN_JOB: job }
  delete env.ANTHROPIC_API_KEY // the Max subscription only: never an API key
  const r = spawnSync("bash", [bin, "-p", "--model", "opus", "--max-turns", "1", "--tools", "", "--no-session-persistence", "--output-format", "json"], { input: prompt, env, encoding: "utf8", timeout: 20 * 60_000, maxBuffer: 64 * 1024 * 1024 })
  if (r.status === 75) throw new Deferred("kun-claude.sh exit 75: the plan limit or this job's daily cap; nothing was written")
  if (r.error || r.status !== 0) throw new Error("claude: " + String(r.stderr || r.error?.message || "exit " + r.status).trim().split("\n").slice(-1)[0])
  let out = extractJson(r.stdout)
  if (Array.isArray(out)) out = [...out].reverse().find((x) => x?.type === "result") ?? {}
  if (!out || out.is_error || typeof out.result !== "string" || !out.result.trim()) throw new Error("claude: empty or error result" + (out?.subtype ? " (" + out.subtype + ")" : ""))
  return out.result
}

// ── context ────────────────────────────────────────────────────────────────
// Every side effect goes through ctx, so the tests stub it.
export function makeContext(root = ROOT) {
  const stateDir = process.env.SPRINT_GEN_STATE || path.join(HOME, ".claude", "state")
  return {
    root,
    mctx: makeCtx(root),
    gh: makeGh(),
    today: todayStr,
    nowMs: () => Date.now(),
    claude: callClaude,
    linkOk: realLinkOk,
    search: (query, fields, extra = []) => {
      const r = spawnSync("gh", ["search", "issues", ...query, ...extra, "--json", fields, "--limit", "100"], { encoding: "utf8", timeout: 60000, maxBuffer: 32 * 1024 * 1024 })
      if (r.status !== 0) throw new Error("gh search issues: " + String(r.stderr || r.error?.message || "failed").trim().split("\n")[0])
      return JSON.parse(r.stdout || "[]")
    },
    aware: () => readText(path.join(stateDir, "aware.md"), 2500),
    stateFile: path.join(stateDir, "sprint-follow.json"),
    ledger: recordRun,
  }
}
// Reachable: a status under 400 (HEAD, then GET for the servers that refuse HEAD). 429 counts as alive.
async function realLinkOk(url) {
  for (const method of ["HEAD", "GET"]) {
    try {
      const res = await fetch(url, { method, redirect: "follow", signal: AbortSignal.timeout(10_000), headers: { "user-agent": "kun-sprint-gen" } })
      if (res.status < 400 || res.status === 429) return true
    } catch {
      /* try GET, then fail */
    }
  }
  return false
}
// One row in the run ledger for a run by hand. Under job-run.sh (RUNS_JOB set) the wrapper already records it.
function recordRun(job, state, summary) {
  if (process.env.RUNS_JOB || process.env.SPRINT_GEN_NO_LEDGER) return
  const lib = path.join(HOME, ".claude", "scripts", "lib", "runs.sh")
  if (!fs.existsSync(lib)) return
  spawnSync("bash", ["-c", '. "$1"; shift; runs_record "$@"', "_", lib, job, state, oneLine(summary).slice(0, 300)], { encoding: "utf8", timeout: 20000 })
}

// ── state, zero tokens ─────────────────────────────────────────────────────
function formulaList(root) {
  const out = []
  let depts = []
  try {
    depts = fs.readdirSync(path.join(root, "departments"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  } catch {
    return out
  }
  for (const d of depts) {
    let files = []
    try {
      files = fs.readdirSync(path.join(root, "departments", d, "formulas")).filter((f) => f.endsWith(".md"))
    } catch {
      continue
    }
    for (const f of files) {
      const id = f.replace(/\.md$/, "")
      const head = /^---\s*\n([\s\S]*?)\n---/.exec(readText(path.join(root, "departments", d, "formulas", f), 4000))
      let label = ""
      try {
        label = JSON.parse(head?.[1] ?? "{}")?.label?.en ?? ""
      } catch {
        /* id only */
      }
      out.push({ id, label })
    }
  }
  return out
}
function issueSummary(ctx, policy, sinceDay) {
  const lines = []
  for (const repo of policy.focus_repos) {
    for (const [state, extra] of [["open", []], ["closed", ["--closed", ">=" + sinceDay]]]) {
      try {
        const rows = ctx.search(["--repo", "databayt/" + repo, "--state", state], "number,title,labels", extra)
        const by = {}
        for (const i of rows) {
          const d = (i.labels ?? []).map((l) => l.name ?? l).find((l) => /^dept:/.test(l))?.slice(5) ?? "none"
          ;(by[d] ??= []).push(oneLine(i.title).slice(0, 90))
        }
        for (const [d, titles] of Object.entries(by)) lines.push(repo + "/" + d + ": " + state + " " + titles.length + (titles.length ? " — e.g. " + titles.slice(0, 4).map((t) => '"' + t + '"').join("; ") : ""))
        if (!rows.length) lines.push(repo + ": no " + state + " issues")
      } catch (e) {
        lines.push(repo + ": " + state + " issues unavailable (" + e.message + ")")
      }
    }
  }
  return lines.join("\n")
}
export function gatherState(ctx, doc, sprint) {
  const policy = loadPolicy(ctx.root)
  const team = readJson(path.join(ctx.root, "departments", "team.json"), {})
  const sinceDay = new Date(ctx.nowMs() - 14 * DAY).toISOString().slice(0, 10)
  const catalog = ctx.mctx.catalog ?? new Map()
  return {
    policy,
    team,
    capacity: capacityOf(team, policy),
    catalog,
    formulas: formulaList(ctx.root),
    issues: issueSummary(ctx, policy, sinceDay),
    aware: ctx.aware(),
    northStar: readText(path.join(ctx.root, "docs", "NORTH-STAR.md")).split(/\n---\n/).slice(1, 3).join("\n").slice(0, 1400),
    sprintTitles: (sprint.tasks ?? []).map((t) => oneLine(t.title).slice(0, 80)),
  }
}

// ── prompts ────────────────────────────────────────────────────────────────
const TASK_SHAPE = `{"dept":"sales","repo":"hogwarts","title":"imperative outcome, no department prefix","outcome":"one sentence: what is true when it is done","why":"which sprint goal or metric it moves","scope":"In: ... Out: ...","acceptance":["2 to 5 checks anyone can verify"],"evidence":"the proof that closes it: a receipt, link, number or screenshot","check":"the one command that passes only when it is done (node, npx, pnpm or cargo), or null when no command can show it","owner":"<login or null>","points":2,"priority":"P1","due":"YYYY-MM-DD or null","goal":"<goal id>","formula":"<formula id or null>","toolkit":["<catalog id>", "..."],"line":"short-slug-of-the-line-of-work"}`
const RULES = `Rules for every task:
- A best-practice, closable issue: one outcome a person can finish inside the sprint, a title that starts with a verb, 2 to 5 acceptance checks anyone can verify, and the evidence that proves it.
- The department comes first. Lean hard on sales, support, marketing and video for hogwarts and mkan; the other repos and departments are the small remainder.
- Name a client by its CRM id only (twenty:<type>:<uuid>), never by name. No phone numbers, emails other than databayt.org, quoted chats, keys, or commission terms.
- owner is a login from the team list or null. points are 1 to 5 (13 at most). priority is P0 to P3. due is inside the sprint or null.
- formula is an id from the formula list or null.
- toolkit: 3 to 7 entries. Mostly ids from the catalog. You may add at most ONE wild-but-useful pick that is not in the catalog, as an object {"id":"x.<slug>","kind":"repo|keyword|formula|workflow|talk|prompt|doc|metric|person","title":"...","url":"https://... (a real, public page that answers 200)","why":"one line"}.
- line: a short slug naming the line of work the task belongs to; tasks that continue the same work share it.
Reply with JSON only, no prose and no code fence.`
const catalogText = (cat) => (cat.size ? [...cat.values()].map((i) => i.id + " | " + i.kind + " | " + oneLine(i.title) + (Array.isArray(i.tags) && i.tags.length ? " | " + i.tags.join(",") : "")).join("\n") : "(no catalog yet: leave toolkit empty or give at most one inline pick)")
const teamText = (team) => (team.people ?? []).map((p) => p.login + " (" + (p.departments ?? []).join("/") + ")").join(", ")
const goalsText = (s) => (s.goals ?? []).map((g) => g.id + ": " + g.en).join("; ")
function stateText(st) {
  return [
    "## Company state\n" + (st.aware || "(unavailable)"),
    "## North Star\n" + (st.northStar || "(unavailable)"),
    "## Issues in the focus repos (open now, closed in the last 14 days)\n" + (st.issues || "(unavailable)"),
    "## Formulas (id: label)\n" + st.formulas.map((f) => f.id + ": " + f.label).join("\n"),
    "## Team logins (departments)\n" + teamText(st.team),
    "## Toolkit catalog (id | kind | title | tags)\n" + catalogText(st.catalog),
  ].join("\n\n")
}
export function planPrompt({ sprint, st, slots, rebalance, existingCount, errors = null, previous = null }) {
  const p = st.policy
  const parts = [
    "You are the sprint planner for databayt. Write the tasks for Sprint " + sprint.number + " (" + sprint.start + " to " + sprint.end + "): " + (sprint.goal?.en ?? "") + "\nGoal ids: " + goalsText(sprint) + ".",
    rebalance ? "This sprint already has " + existingCount + " open tasks. Do not repeat or replace them; add only the tasks that fill the gap to the mix." : "This sprint has no tasks yet. Capacity: " + st.capacity + " points across the team.",
    "Return exactly " + slots.length + " tasks, one per slot:\n" + slotText(slots, p),
    "The mix the sprint must land on (tolerance ± " + pct(p.tolerance) + "): repos " + JSON.stringify(p.repo_mix) + "; departments " + JSON.stringify(p.dept_mix) + ".",
    "Each task is one object like:\n" + TASK_SHAPE,
    RULES,
    st.sprintTitles.length ? "Titles already in this sprint (do not duplicate):\n" + st.sprintTitles.map((t) => "- " + t).join("\n") : "",
    stateText(st),
  ]
  if (errors) parts.push("Your previous answer broke these rules. Fix every one and return the full corrected array.\n" + errors.map((e) => "- " + e).join("\n") + "\n\nPrevious answer:\n" + JSON.stringify(previous))
  return parts.filter(Boolean).join("\n\n")
}
export function followPrompt({ closed, sprint, st, errors = null, previous = null }) {
  const parts = [
    "You are the sprint planner for databayt. A task was just finished and accepted. Decide the next step in the same line of work.",
    "Closed task:\n" + JSON.stringify({ id: closed.id, dept: closed.dept, repo: closed.repo, title: closed.title, outcome: closed.outcome ?? null, acceptance: closed.acceptance ?? null, evidence: closed.evidence ?? null, line: closed.line ?? null, goal: closed.goal }),
    "The new task goes into Sprint " + sprint.number + " (" + sprint.start + " to " + sprint.end + "): " + (sprint.goal?.en ?? "") + "\nGoal ids: " + goalsText(sprint) + ".",
    'Reply with ONE task object, in the same line, like:\n' + TASK_SHAPE + '\nIf the line is finished and nothing follows, reply {"done":true}. Never invent work for the sake of it.',
    RULES,
    stateText(st),
  ]
  if (errors) parts.push("Your previous answer broke these rules. Fix every one and reply again.\n" + errors.map((e) => "- " + e).join("\n") + "\n\nPrevious answer:\n" + JSON.stringify(previous))
  return parts.join("\n\n")
}
export function restylePrompt({ sprint, items, st, errors = null, previous = null }) {
  const parts = [
    "You are the sprint planner for databayt. These Sprint " + sprint.number + " tasks have a one-line issue. Write the standard body for each: outcome, why, scope, acceptance, evidence and a toolkit. Keep each task's meaning; do not change its title, repo, department or points.",
    "Reply with a JSON array of {id, outcome, why, scope, acceptance[], evidence, formula, toolkit[], line}, one per task id below, JSON only.",
    RULES,
    "Goals: " + goalsText(sprint),
    "Tasks:\n" + JSON.stringify(items),
    stateText(st),
  ]
  if (errors) parts.push("Your previous answer broke these rules. Fix every one and return the full corrected array.\n" + errors.map((e) => "- " + e).join("\n") + "\n\nPrevious answer:\n" + JSON.stringify(previous))
  return parts.join("\n\n")
}

// ── validation ─────────────────────────────────────────────────────────────
const stripPrefix = (dept, title) => {
  const t = oneLine(title)
  const full = titleFor(dept, "x").slice(0, -1).trim() // "Sales:"
  return t.toLowerCase().startsWith(full.toLowerCase()) ? t.slice(full.length).trim() : t
}
// The sub whose pack list names a formula as its home (the unit standard: one home per formula), or null when
// the formula belongs to the department itself. `packs` is an array of parsed pack.json; `dept` narrows the search.
export function subOf(packs, formulaId, dept = null) {
  if (!formulaId) return null
  for (const p of packs ?? []) {
    if (dept && p?.name !== dept) continue
    for (const s of p?.subs ?? []) if (s?.name && (s.formulas ?? []).includes(formulaId)) return s.name
  }
  return null
}
export function loadPacks(root = ROOT) {
  const dir = path.join(root, "departments")
  let names = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  return names.map((d) => readJson(path.join(dir, d, "pack.json"))).filter(Boolean)
}
// A model object -> a sprint.json task. Fields it did not give stay null or empty; lint judges the result.
export function toTask(raw, id, packs = null) {
  const dept = str(raw.dept)
  const formula = str(raw.formula) || null
  const sub = packs ? subOf(packs, formula, dept) : null
  return {
    id,
    dept,
    repo: str(raw.repo),
    needs: [],
    title: stripPrefix(dept, raw.title ?? ""),
    owner: str(raw.owner) || null,
    points: typeof raw.points === "string" ? Number(raw.points) : raw.points,
    priority: str(raw.priority),
    due: str(raw.due) || null,
    goal: str(raw.goal) || null,
    formula,
    ...(sub ? { sub } : {}),
    crm: null,
    items: [],
    after: Array.isArray(raw.after) ? raw.after.filter((x) => typeof x === "string") : [],
    private: false,
    issue: null,
    state: null,
    outcome: str(raw.outcome),
    why: str(raw.why),
    scope: str(raw.scope),
    acceptance: Array.isArray(raw.acceptance) ? raw.acceptance.map((a) => str(a)).filter(Boolean) : [],
    evidence: str(raw.evidence),
    ...(str(raw.check) ? { check: str(raw.check) } : {}),
    toolkit: Array.isArray(raw.toolkit) ? raw.toolkit : [],
    line: str(raw.line) || null,
  }
}
// Everything Node checks about candidate tasks, before anything is written. -> [error lines], [] means fine.
export async function checkTasks(ctx, doc, sprint, tasks, st, { quota = null } = {}) {
  const errs = []
  const clone = JSON.parse(JSON.stringify(doc))
  const target = clone.sprints.find((s) => s.number === sprint.number && (s.sub ?? null) === (sprint.sub ?? null))
  target.tasks.push(...JSON.parse(JSON.stringify(tasks)))
  const lintErrs = lintSprints(clone, ctx.mctx)
  for (const t of tasks) {
    const own = lintErrs.filter((e) => e.includes("task " + t.id + ":")).map((e) => e.replace(/^sprint \d+ task /, "task "))
    errs.push(...own)
    const at = "task " + t.id
    if (!t.title) errs.push(at + ": title is empty")
    for (const k of ["outcome", "why", "scope", "evidence"]) if (!t[k]) errs.push(at + ": " + k + " is empty")
    const inline = t.toolkit.filter((x) => x && typeof x === "object")
    if (inline.length > st.policy.toolkit.max_inline) errs.push(at + ": at most " + st.policy.toolkit.max_inline + " inline toolkit pick")
    if (st.catalog.size && (t.toolkit.length < st.policy.toolkit.min || t.toolkit.length > st.policy.toolkit.max)) errs.push(at + ": toolkit must have " + st.policy.toolkit.min + " to " + st.policy.toolkit.max + " entries, has " + t.toolkit.length)
    if (!(t.points >= 1)) errs.push(at + ": points must be at least 1")
    if (target.tasks.filter((x) => x !== t && oneLine(x.title).toLowerCase() === oneLine(t.title).toLowerCase() && x.id !== t.id).length) errs.push(at + ": title duplicates another task in the sprint")
    if (!errs.some((e) => e.startsWith(at + ":"))) {
      const body = bodyFor(t, target, null, st.catalog)
      const why = refusePublic({ title: issueTitle(t), body })
      if (why) errs.push(at + ": not public-safe: " + why)
    }
    for (const x of inline) if (x.url && !(await ctx.linkOk(x.url))) errs.push(at + ": toolkit item " + x.id + " url did not answer 200: " + x.url)
  }
  if (quota) {
    if (!quota.noMix) errs.push(...quotaErrors([...quota.existing, ...tasks.map((t) => ({ repo: t.repo, dept: t.dept }))], st.policy))
    const total = quota.rebalance ? tasks.length : quota.existing.length + tasks.length
    if (total > st.policy.max_tasks) errs.push((quota.rebalance ? "the run adds " : "the sprint would have ") + total + " tasks, at most " + st.policy.max_tasks)
  }
  return errs
}
// Ask, check, and on a violation ask once more with the errors. Returns {tasks} or {errors}.
async function askAndCheck(ctx, { job, prompt, reprompt, parse, check }) {
  let reply = ctx.claude(prompt(), job)
  let tasks = parse(extractJson(reply))
  let errs = tasks ? await check(tasks) : ["the reply was not the JSON the prompt asked for"]
  if (!errs.length) return { tasks }
  reply = ctx.claude(reprompt(errs, tasks ?? reply), job)
  tasks = parse(extractJson(reply))
  errs = tasks ? await check(tasks) : ["the reply was not the JSON the prompt asked for"]
  return errs.length ? { errors: errs, tasks } : { tasks }
}
// next free id s<N>-gen-<dept>-<k>
export function genId(sprint, dept, taken) {
  let k = 1
  while (taken.has("s" + sprint.number + "-gen-" + dept + "-" + k)) k++
  return "s" + sprint.number + "-gen-" + dept + "-" + k
}
const allIds = (doc) => new Set((doc.sprints ?? []).flatMap((s) => (s.tasks ?? []).map((t) => t.id)))

// Writes the tasks, then mirrors the sprint. onSave lets a test see the file.
function commit(ctx, doc, sprint, tasks, dryRun) {
  if (dryRun) return { mirrored: null }
  sprint.tasks.push(...tasks)
  saveSprints(ctx.root, doc)
  const res = runMirror({ doc, sprint, gh: ctx.gh, ctx: ctx.mctx, create: true, onChange: () => saveSprints(ctx.root, doc) })
  saveSprints(ctx.root, doc)
  return { mirrored: res }
}

// ── plan ───────────────────────────────────────────────────────────────────
// No next sprint in the file: when the last one ends within next_sprint_within_days, open the one after it
// (14 days from the day after, the previous goals carried forward) so sprints keep coming without a hand.
// It lands in the file only when the plan writes; a dry run or a refused plan leaves no skeleton behind.
const isoOf = (n) => new Date(n * DAY).toISOString().slice(0, 10)
export function openNextSprint(doc, today, policy) {
  const last = [...(doc.sprints ?? []).filter((s) => !isSub(s))].sort((a, b) => (a.end < b.end ? -1 : 1)).at(-1)
  if (!last || dayNum(last.end) + 1 - dayNum(today) > policy.next_sprint_within_days) return null
  const start = dayNum(last.end) + 1
  const number = Number(last.number) + 1
  const s = { number, title: "Sprint " + number, start: isoOf(start), end: isoOf(start + 13), goal: last.goal, goals: last.goals ?? [], tasks: [] }
  doc.sprints.push(s)
  return s
}
export async function runPlan(ctx, { sprint: which, rebalance = false, dryRun = false }) {
  const doc = loadSprints(ctx.root)
  if (!doc) throw new Error("departments/sprint.json is missing or not valid JSON")
  const t = ctx.today()
  const isNext = String(which) === "next"
  let sprint = isNext ? nextSprint(doc, t) : (doc.sprints ?? []).find((s) => !isSub(s) && String(s.number) === String(which))
  if (!sprint && isNext) sprint = openNextSprint(doc, t, loadPolicy(ctx.root))
  if (!sprint) return { action: "none", note: isNext ? "no next sprint is defined in departments/sprint.json" : "no sprint " + which }
  const policy = loadPolicy(ctx.root)
  const open = (sprint.tasks ?? []).filter((x) => x.state !== "closed")
  if (isNext && !rebalance) {
    const days = dayNum(sprint.start) - dayNum(t)
    if (days > policy.next_sprint_within_days) return { action: "none", sprint: sprint.number, note: "Sprint " + sprint.number + " starts in " + days + " days; waiting until it is within " + policy.next_sprint_within_days }
  }
  // Sub-sprints seeded for this period replace the flat company plan: each enrolled one with no tasks gets them
  // written from its own epics and stories. No sub-sprint for the period: the flat plan below runs as before.
  if (isNext && !rebalance) {
    const subs = pendingSubs(doc, sprint, ctx.root)
    if (subs.length) return runPlanSubs(ctx, subs, { dryRun })
    const seeded = (doc.sprints ?? []).filter((x) => isSub(x) && x.number === sprint.number && x.start === sprint.start)
    if (seeded.length) return { action: "none", sprint: sprint.number, note: "Sprint " + sprint.number + " is planned per sub-department (" + seeded.map((x) => x.sub).join(", ") + "); the flat company plan is skipped" }
  }
  if (!rebalance && (sprint.tasks ?? []).length) return { action: "none", sprint: sprint.number, note: "Sprint " + sprint.number + " already has " + sprint.tasks.length + " tasks (use --rebalance to fill a gap)" }
  const st = gatherState(ctx, doc, sprint)
  const existing = open.map((x) => ({ repo: x.repo, dept: x.dept }))
  const count = rebalance ? null : Math.max(4, Math.min(policy.max_tasks, Math.round(st.capacity / policy.avg_points)))
  // A rebalance adds at most rebalance_max_add: the slots farthest under the mix come first, and when the
  // cap bites the mix is not checked (the sprint moves toward it; it need not arrive in one run).
  const addCap = rebalance ? (policy.rebalance_max_add ?? policy.max_tasks) : policy.max_tasks
  const slots = planSlots(existing, policy, { count, cap: addCap })
  const capped = rebalance && planSlots(existing, policy, { count }).length > slots.length
  if (!slots.length) return { action: "none", sprint: sprint.number, note: "Sprint " + sprint.number + " already sits inside the policy mix; nothing to add" }
  const taken = allIds(doc)
  const packs = loadPacks(ctx.root)
  const build = (raws) => {
    const used = new Set(taken)
    return raws.map((r) => {
      const dept = str(r?.dept) || "x"
      const id = genId(sprint, dept, used)
      used.add(id)
      return toTask(r ?? {}, id, packs)
    })
  }
  const quota = { existing, rebalance, noMix: capped }
  const out = await askAndCheck(ctx, {
    job: "sprint:plan",
    prompt: () => planPrompt({ sprint, st, slots, rebalance, existingCount: open.length }),
    reprompt: (errors, previous) => planPrompt({ sprint, st, slots, rebalance, existingCount: open.length, errors, previous }),
    parse: (v) => {
      const a = asTasks(v)
      return a && a.length ? build(a) : null
    },
    check: (tasks) => checkTasks(ctx, doc, sprint, tasks, st, { quota }),
  })
  if (out.errors) return { action: "refused", sprint: sprint.number, errors: out.errors }
  const warnings = []
  const points = [...open, ...out.tasks].reduce((n, x) => n + (x.points || 0), 0)
  if (points > st.capacity) warnings.push("the sprint carries " + points + " points, capacity is " + st.capacity)
  const { mirrored } = commit(ctx, doc, sprint, out.tasks, dryRun)
  return { action: dryRun ? "dry-run" : "planned", sprint: sprint.number, added: out.tasks, slots, warnings, mirrored }
}

// ── sub-sprints (databayt/kun#376) ─────────────────────────────────────────
// A sub-sprint is one sub-department's sprint: goal, dod, metrics, epics -> stories -> tasks, sharing the company
// sprint's number and dates. It is built from a talk (one model call), from a JSON someone already wrote (no call),
// or, for `next`, by writing the tasks of a seeded skeleton. It lands in departments/sprint.json only; the issues
// come from `sprint.mjs mirror --sub <dept.sub> --create`.
const SUB_SHAPE = `{"goal":{"en":"one sentence","ar":"جملة واحدة"},"dod":["what must be true when the sprint is done"],"metrics":["a number the sprint moves"],"epics":[{"id":"e1","title":"...","goal":"..."}],"stories":[{"id":"st1","epic":"e1","title":"...","dod":["2 to 4 checks"]}],"tasks":[{"key":"short-slug","story":"st1","repo":"hogwarts","title":"imperative outcome","dod":["checks"],"owner":"<login or null>","points":2,"priority":"P1","due":"YYYY-MM-DD or null","formula":"<formula id or null>","after":["<key of an earlier task>"]}]}`
const SUB_RULES = `Rules:
- Epics hold stories, stories hold tasks. Every story names an existing epic, every task an existing story; ids are lowercase letters, digits and dashes.
- A task is one thing a person can finish in a day: a title that starts with a verb, 2 to 4 dod checks anyone can verify, points 1 to 5, priority P0 to P3, due inside the sprint or null.
- "after" lists task keys that must finish first; order the tasks in the order they should run.
- Name a client by its CRM id only (twenty:<type>:<uuid>), never by name. No phone numbers, emails other than databayt.org, quoted chats, keys, or commission terms.
- owner is a login from the team list or null. formula is an id from the formula list or null.
Reply with JSON only, no prose and no code fence.`
export function subPlanPrompt({ base, notes, st, tasksOnly = false, errors = null, previous = null }) {
  const [dept, sub] = base.sub.split(".")
  const parts = [
    "You are the sprint planner for databayt. Write the sprint of the " + dept + " sub-department \"" + sub + "\" for Sprint " + base.number + " (" + base.start + " to " + base.end + ").",
    tasksOnly ? "The goal, dod, metrics, epics and stories are already set (below). Reply with ONE object {\"tasks\":[...]} only: the tasks, each under an existing story." : "Reply with ONE object like:\n" + SUB_SHAPE,
    tasksOnly ? "Each task is like:\n" + JSON.stringify(JSON.parse(SUB_SHAPE).tasks[0]) : "",
    SUB_RULES,
    (tasksOnly ? "The sprint so far:\n" : "The talk, notes or brief to turn into the sprint:\n") + String(notes).slice(0, 12000),
    "## Formulas (id: label)\n" + st.formulas.filter((f) => f.id.startsWith(dept + ".")).map((f) => f.id + ": " + f.label).join("\n"),
    "## Team logins (departments)\n" + teamText(st.team),
    "## North Star\n" + (st.northStar || "(unavailable)"),
  ]
  if (errors) parts.push("Your previous answer broke these rules. Fix every one and return the full corrected object.\n" + errors.map((e) => "- " + e).join("\n") + "\n\nPrevious answer:\n" + JSON.stringify(previous))
  return parts.filter(Boolean).join("\n\n")
}
const strs = (a) => (Array.isArray(a) ? a.map((x) => str(x)).filter(Boolean) : [])
// Raw object (model or file) -> a sub-sprint entry. base fills what the raw lacks: number, sub, start, end, and for a
// skeleton its own goal, dod, metrics, epics, stories. Task ids are s<N>-<sub>-<key>; "after" keys map to those ids.
export function toSubSprint(raw, base, taken = new Set(), { keepIds = false } = {}) {
  const r = raw && typeof raw === "object" ? raw : {}
  const sub = base.sub
  const pre = "s" + base.number + "-" + sub.replace(".", "-") + "-"
  const dept = sub.split(".")[0]
  const rawTasks = Array.isArray(r) ? r : Array.isArray(r.tasks) ? r.tasks : []
  const used = new Set(taken)
  const idOf = new Map()
  rawTasks.forEach((x, i) => {
    const key = (str(x?.id ?? x?.key) || "t" + (i + 1)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "t" + (i + 1)
    let id = keepIds ? key : key.startsWith(pre) ? key : pre + key
    while (used.has(id)) id += "x"
    used.add(id)
    idOf.set(str(x?.id ?? x?.key) || "t" + (i + 1), id)
    idOf.set(key, id)
    idOf.set(id, id)
  })
  const tasks = rawTasks.map((x, i) => {
    const key = str(x?.id ?? x?.key) || "t" + (i + 1)
    return {
      id: idOf.get(key),
      dept,
      repo: str(x?.repo) || base.repo || "hogwarts",
      needs: strs(x?.needs),
      title: oneLine(x?.title),
      owner: str(x?.owner) || null,
      points: typeof x?.points === "string" ? Number(x.points) : x?.points ?? 2,
      priority: str(x?.priority) || "P2",
      due: str(x?.due) || null,
      goal: null,
      formula: str(x?.formula) || null,
      crm: null,
      items: [],
      after: strs(x?.after).map((k) => idOf.get(k) ?? k),
      private: x?.private === true,
      issue: null,
      state: null,
      story: str(x?.story) || null,
      ...(strs(x?.dod).length ? { dod: strs(x.dod) } : {}),
      // the issue-standard fields survive the insert (a task's own acceptance becomes its Definition of done)
      ...(str(x?.outcome) ? { outcome: str(x.outcome) } : {}),
      ...(str(x?.why) ? { why: str(x.why) } : {}),
      ...(str(x?.scope) ? { scope: str(x.scope) } : {}),
      ...(strs(x?.acceptance).length ? { acceptance: strs(x.acceptance) } : {}),
      ...(str(x?.evidence) ? { evidence: str(x.evidence) } : {}),
      ...(str(x?.check) ? { check: str(x.check) } : {}),
      ...(x?.gate === "human" ? { gate: "human" } : {}),
    }
  })
  const goal = r.goal && typeof r.goal === "object" ? { en: str(r.goal.en), ar: str(r.goal.ar) } : typeof r.goal === "string" ? { en: str(r.goal), ar: str(r.goal) } : base.goal ?? { en: "", ar: "" }
  return {
    number: base.number,
    sub,
    title: str(r.title) || "Sprint " + base.number + " · " + sub,
    start: base.start,
    end: base.end,
    ...(base.owner || r.owner ? { owner: str(r.owner) || base.owner } : {}),
    goal,
    goals: [],
    dod: strs(r.dod).length ? strs(r.dod) : base.dod ?? [],
    metrics: strs(r.metrics).length ? strs(r.metrics) : base.metrics ?? [],
    epics: Array.isArray(r.epics) && r.epics.length ? r.epics.map((e) => ({ id: str(e?.id), title: oneLine(e?.title), goal: oneLine(e?.goal) })) : base.epics ?? [],
    stories: Array.isArray(r.stories) && r.stories.length ? r.stories.map((x) => ({ id: str(x?.id), epic: str(x?.epic), title: oneLine(x?.title), dod: strs(x?.dod) })) : base.stories ?? [],
    tasks,
  }
}
// Everything Node checks about a candidate sub-sprint, before anything is written. -> [error lines]
export function checkSubSprint(ctx, doc, sp) {
  const errs = []
  const clone = JSON.parse(JSON.stringify(doc))
  clone.sprints = clone.sprints.filter((s) => !(s.number === sp.number && s.sub === sp.sub))
  clone.sprints.push(JSON.parse(JSON.stringify(sp)))
  for (const e of lintSprints(clone, ctx.mctx)) if (e.startsWith("sprint " + sp.number + " " + sp.sub) || e.startsWith(sp.sub + ":")) errs.push(e)
  if (!sp.epics.length) errs.push("the sub-sprint has no epics")
  if (!sp.stories.length) errs.push("the sub-sprint has no stories")
  if (!sp.tasks.length) errs.push("the sub-sprint has no tasks")
  if (!sp.goal.en) errs.push("goal.en is empty")
  if (!sp.goal.ar) errs.push("goal.ar is empty")
  if (!sp.dod.length) errs.push("dod is empty")
  const ids = new Set(sp.tasks.map((t) => t.id))
  for (const t of sp.tasks) {
    for (const a of t.after) if (!ids.has(a)) errs.push("task " + t.id + ": after " + a + " is not a task of this sub-sprint")
    if (!t.story) errs.push("task " + t.id + ": story is empty")
    if (!t.private) {
      const why = refusePublic({ title: t.title, body: (t.dod ?? []).join("\n") })
      if (why) errs.push("task " + t.id + ": not public-safe: " + why)
    }
  }
  for (const e of [...sp.epics.map((x) => ({ title: x.title, body: x.goal })), ...sp.stories.map((x) => ({ title: x.title, body: (x.dod ?? []).join("\n") }))]) {
    const why = refusePublic(e)
    if (why) errs.push("not public-safe: " + why)
  }
  const used = new Set()
  for (const t of sp.tasks) {
    if (used.has(oneLine(t.title).toLowerCase())) errs.push("task " + t.id + ": title duplicates another task in the sub-sprint")
    used.add(oneLine(t.title).toLowerCase())
  }
  // a task id may not already live in another sprint
  for (const s of doc.sprints) if (!(s.number === sp.number && s.sub === sp.sub)) for (const t of s.tasks ?? []) if (ids.has(t.id)) errs.push("task id " + t.id + " already exists in sprint " + s.number)
  return errs
}
// The company sprint a sub-sprint belongs to: the number asked for, else the one holding the date, else the next.
function companyFor(doc, ctx, which) {
  const company = (doc.sprints ?? []).filter((s) => !isSub(s))
  if (which && String(which) !== "next") return company.find((s) => String(s.number) === String(which)) ?? null
  const t = ctx.today()
  return which === "next" ? nextSprint(doc, t) : currentSprint(doc, t) ?? nextSprint(doc, t)
}
// plan --sub <dept.sub> (--from-talk <file> | --from-json <file>) [--sprint N|next] [--dry-run]
export async function runPlanSub(ctx, { sub, fromTalk = null, fromJson = null, sprint: which = null, dryRun = false }) {
  const doc = loadSprints(ctx.root)
  if (!doc) throw new Error("departments/sprint.json is missing or not valid JSON")
  if (!/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/.test(sub ?? "")) return { action: "refused", errors: ["--sub must look like <dept>.<sub>, for example sales.outreach"] }
  if (!fromTalk && !fromJson) return { action: "refused", errors: ["give --from-talk <notes file> or --from-json <sub-sprint file>"] }
  const co = companyFor(doc, ctx, which)
  if (!co) return { action: "none", note: "no company sprint to attach " + sub + " to (use --sprint N)" }
  if ((doc.sprints ?? []).some((s) => s.number === co.number && s.sub === sub)) return { action: "none", sprint: co.number, sub, note: sub + " already has a sub-sprint " + co.number + " (edit departments/sprint.json to change it)" }
  const base = { number: co.number, sub, start: co.start, end: co.end }
  const taken = allIds(doc)
  let sp
  if (fromJson) {
    const raw = readJson(fromJson)
    if (!raw) return { action: "refused", sprint: co.number, sub, errors: ["cannot read a JSON object from " + fromJson] }
    // a hand-written file keeps its own task ids
    sp = toSubSprint(raw, { ...base, ...(raw.owner ? { owner: raw.owner } : {}) }, taken, { keepIds: true })
    const errs = checkSubSprint(ctx, doc, sp)
    if (errs.length) return { action: "refused", sprint: co.number, sub, errors: errs }
  } else {
    const notes = readText(fromTalk)
    if (!notes.trim()) return { action: "refused", sprint: co.number, sub, errors: ["the notes file " + fromTalk + " is empty or unreadable"] }
    const st = gatherState({ ...ctx, search: () => [] }, doc, co)
    const out = await askAndCheck(ctx, {
      job: "sprint:plan-sub",
      prompt: () => subPlanPrompt({ base, notes, st }),
      reprompt: (errors, previous) => subPlanPrompt({ base, notes, st, errors, previous }),
      parse: (v) => (v && typeof v === "object" && !Array.isArray(v) ? toSubSprint(v, base, taken) : null),
      check: async (c) => checkSubSprint(ctx, doc, c),
    })
    if (out.errors) return { action: "refused", sprint: co.number, sub, errors: out.errors }
    sp = out.tasks
  }
  if (!dryRun) {
    doc.sprints.push(sp)
    saveSprints(ctx.root, doc)
  }
  return { action: dryRun ? "dry-run" : "planned", sprint: co.number, sub, subSprint: sp, added: sp.tasks, note: "next: node .claude/scripts/sprint.mjs mirror --sub " + sub + " --sprint " + co.number + " --create" }
}
// join --from-json <file>: tasks agreed in a meeting, already filed as issues, join the running sub-sprints. Each task is
// checked alone, so one bad row does not hold back the others.
export function runJoin(ctx, { fromJson = null, dryRun = false }) {
  const rows = readJson(fromJson ?? "")
  if (!Array.isArray(rows) || !rows.length) return { action: "refused", added: [], skipped: [], errors: ["give --from-json <file> with an array of tasks"] }
  let doc = loadSprints(ctx.root)
  if (!doc) throw new Error("departments/sprint.json is missing or not valid JSON")
  const out = { action: dryRun ? "dry-run" : "joined", added: [], skipped: [], errors: [] }
  for (const r of rows) {
    const issue = str(r?.issue)
    const m = /^([a-z0-9][a-z0-9-]*)#(\d+)$/.exec(issue)
    const leave = (reason) => out.skipped.push({ issue, reason })
    if (!m) {
      leave("issue must look like <repo>#<n>")
      continue
    }
    if (doc.sprints.some((s) => (s.tasks ?? []).some((t) => t.issue === issue))) {
      leave("already in a sprint")
      continue
    }
    const next = JSON.parse(JSON.stringify(doc))
    const sp = currentSubSprints(next, ctx.today(), str(r.sub))[0]
    if (!str(r.sub) || !sp) {
      leave((str(r.sub) || "this sub-department") + " has no sprint today")
      continue
    }
    const pre = "s" + sp.number + "-" + sp.sub.replace(".", "-") + "-meetings"
    sp.epics ??= []
    sp.stories ??= []
    if (!sp.epics.some((e) => e.id === pre)) sp.epics.push({ id: pre, title: "Agreed in meetings", goal: "What the team agreed to do in its meetings is done" })
    if (!sp.stories.some((x) => x.id === pre + "-tasks")) sp.stories.push({ id: pre + "-tasks", epic: pre, title: "Tasks agreed in meetings", dod: ["Every task here is closed on its evidence"] })
    const task = {
      id: pre + "-" + m[1] + "-" + m[2], dept: sp.sub.split(".")[0], repo: m[1], needs: [], title: oneLine(r.title), owner: str(r.owner) || null,
      points: Number(r.points) || 1, priority: str(r.priority) || "P2", due: null, goal: null, formula: null, crm: null, items: [], after: [],
      private: false, issue, state: "open", story: pre + "-tasks", ...(r.human === false ? {} : { gate: "human" }),
    }
    sp.tasks.push(task)
    const before = new Set(lintSprints(doc, ctx.mctx))
    const errs = lintSprints(next, ctx.mctx).filter((e) => !before.has(e))
    if (errs.length) {
      leave(errs.join("; "))
      continue
    }
    doc = next
    out.added.push({ issue, sub: sp.sub, sprint: sp.number, id: task.id })
  }
  if (!dryRun && out.added.length) saveSprints(ctx.root, doc)
  return out
}
// The enrolled sub-sprints of a company sprint that still need their tasks: seeded (epics and stories), no tasks yet.
export function pendingSubs(doc, company, root = ROOT) {
  const enrolled = readJson(path.join(root, ".claude", "engine.json"), {})?.jobs?.["sub-tick"]?.subs
  return (doc.sprints ?? []).filter((s) => isSub(s) && s.number === company.number && s.start === company.start && (s.tasks ?? []).length === 0 && (s.epics ?? []).length && (s.stories ?? []).length && (!Array.isArray(enrolled) || enrolled.includes(s.sub)))
}
async function runPlanSubs(ctx, subs, { dryRun }) {
  const out = { action: dryRun ? "dry-run" : "planned", sprint: subs[0].number, subs: [], added: [], errors: [], note: "sub-sprints for this period: " + subs.map((s) => s.sub).join(", ") + " (the flat company plan is skipped)" }
  for (const target of subs) {
    const doc = loadSprints(ctx.root)
    const cur = doc.sprints.find((s) => s.number === target.number && s.sub === target.sub)
    const st = gatherState({ ...ctx, search: () => [] }, doc, cur)
    const base = { ...cur, tasks: [] }
    const notes = JSON.stringify({ goal: cur.goal, dod: cur.dod, metrics: cur.metrics, epics: cur.epics, stories: cur.stories }, null, 1)
    const taken = allIds(doc)
    const res = await askAndCheck(ctx, {
      job: "sprint:plan-sub",
      prompt: () => subPlanPrompt({ base, notes, st, tasksOnly: true }),
      reprompt: (errors, previous) => subPlanPrompt({ base, notes, st, tasksOnly: true, errors, previous }),
      parse: (v) => (v && typeof v === "object" ? toSubSprint(Array.isArray(v) ? { tasks: v } : v, base, taken) : null),
      check: async (c) => checkSubSprint(ctx, doc, c),
    })
    if (res.errors) {
      out.errors.push(...res.errors.map((e) => target.sub + ": " + e))
      continue
    }
    out.subs.push(target.sub)
    out.added.push(...res.tasks.tasks)
    if (!dryRun) {
      cur.tasks = res.tasks.tasks
      saveSprints(ctx.root, doc)
    }
  }
  if (out.errors.length) out.action = "refused"
  return out
}

// ── follow ─────────────────────────────────────────────────────────────────
const isoSec = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z")
export async function runFollow(ctx, { since = null, dryRun = false }) {
  const doc = loadSprints(ctx.root)
  if (!doc) throw new Error("departments/sprint.json is missing or not valid JSON")
  const started = ctx.nowMs()
  const state = readJson(ctx.stateFile, {}) ?? {}
  const from = since || state.last || isoSec(started - DAY)
  const hits = ctx.search(["org:databayt", "is:closed", "reason:completed", "label:accepted", "closed:>=" + from], "number,title,body,labels,repository,closedAt")
  const byId = new Map()
  for (const s of doc.sprints ?? []) for (const t of s.tasks ?? []) byId.set(t.id, { t, s })
  const out = { action: "followed", from, seen: hits.length, added: [], done: [], skipped: [], errors: [] }
  const t0 = ctx.today()
  const cur = currentSprint(doc, t0)
  const nxt = nextSprint(doc, t0)
  const touched = new Set()
  let st = null
  let stopped = null
  for (const h of hits) {
    const tid = parseBlock(h.body)?.task
    const hit = tid ? byId.get(tid) : null
    const ref = (h.repository?.name ?? "?") + "#" + h.number
    if (!hit) {
      out.skipped.push(ref + " (not a sprint task)")
      continue
    }
    const nextId = tid + "-next"
    if (byId.has(nextId)) {
      out.skipped.push(ref + " (" + nextId + " exists)")
      continue
    }
    // where it goes: the current sprint, or the next one when fewer than 2 days remain
    let dest = cur && dayNum(cur.end) - dayNum(t0) >= 2 ? cur : nxt ?? cur
    if (!dest) {
      out.skipped.push(ref + " (no current or next sprint)")
      continue
    }
    try {
      st ??= gatherState(ctx, doc, dest)
      st.sprintTitles = (dest.tasks ?? []).map((x) => oneLine(x.title).slice(0, 80))
      const closed = hit.t
      let decided = null
      const res = await askAndCheck(ctx, {
        job: "sprint:follow",
        prompt: () => followPrompt({ closed, sprint: dest, st }),
        reprompt: (errors, previous) => followPrompt({ closed, sprint: dest, st, errors, previous }),
        parse: (v) => {
          if (v?.done === true) return (decided = "done"), [] // the line is finished
          const o = v?.task ?? (Array.isArray(v) ? v[0] : v)
          if (!o || typeof o !== "object") return null
          decided = null
          const task = toTask(o, nextId, loadPacks(ctx.root))
          task.after = [tid]
          task.line = closed.line || task.line
          if (task.due && !(task.due >= dest.start && task.due <= dest.end)) task.due = null
          if (!task.goal || !(dest.goals ?? []).some((g) => g.id === task.goal)) task.goal = (dest.goals ?? []).some((g) => g.id === closed.goal) ? closed.goal : task.goal
          return [task]
        },
        check: async (tasks) => (tasks.length ? checkTasks(ctx, doc, dest, tasks, st, { quota: { existing: [], rebalance: true, noMix: true } }) : []),
      })
      if (res.errors) out.errors.push(ref + ": " + res.errors.join("; "))
      else if (!res.tasks.length) out.done.push(ref + " (line finished)")
      else {
        res.tasks[0].id = nextId
        if (!dryRun) dest.tasks.push(res.tasks[0])
        byId.set(nextId, { t: res.tasks[0], s: dest })
        touched.add(dest)
        out.added.push({ ...res.tasks[0], sprint: dest.number })
      }
    } catch (e) {
      if (e instanceof Deferred) {
        stopped = e
        break
      }
      out.errors.push(ref + ": " + e.message)
    }
  }
  if (!dryRun && touched.size) {
    saveSprints(ctx.root, doc)
    for (const s of touched) {
      const res = runMirror({ doc, sprint: s, gh: ctx.gh, ctx: ctx.mctx, create: true, onChange: () => saveSprints(ctx.root, doc) })
      out.errors.push(...res.errors)
    }
    saveSprints(ctx.root, doc)
  }
  if (stopped) {
    out.deferred = stopped.message
    return out // the window does not advance: the next tick sees the same closes
  }
  if (!dryRun && !out.errors.length) {
    fs.mkdirSync(path.dirname(ctx.stateFile), { recursive: true })
    fs.writeFileSync(ctx.stateFile, JSON.stringify({ last: isoSec(started) }, null, 2) + "\n")
  }
  return out
}

// ── restyle ────────────────────────────────────────────────────────────────
export async function runRestyle(ctx, { sprint: which, dryRun = false }) {
  const doc = loadSprints(ctx.root)
  if (!doc) throw new Error("departments/sprint.json is missing or not valid JSON")
  const sprint = (doc.sprints ?? []).find((s) => !isSub(s) && String(s.number) === String(which))
  if (!sprint) return { action: "none", note: "no sprint " + which }
  const byId = new Map(sprint.tasks.map((t) => [t.id, t]))
  const eligible = []
  const skipped = []
  for (const t of sprint.tasks) {
    const m = /^([a-z0-9-]+)#(\d+)$/.exec(t.issue ?? "")
    if (isRich(t)) continue
    if (!m || t.state === "closed") {
      skipped.push(t.id + " (" + (m ? "closed" : "no issue yet") + ")")
      continue
    }
    const live = ctx.gh.getIssue(m[1], Number(m[2]))
    if (!live || live.state === "closed") {
      skipped.push(t.id + " (" + (live ? "closed" : "issue not found") + ")")
      continue
    }
    if (live.body !== legacyBodyFor(t, sprint, t.parent != null ? byId.get(t.parent)?.issue ?? null : null)) {
      skipped.push(t.id + " (body was edited)")
      continue
    }
    eligible.push({ t, repo: m[1], n: Number(m[2]) })
  }
  if (!eligible.length) return { action: "none", sprint: sprint.number, note: "no issue still carries the old generated body", restyled: [], skipped }
  const st = gatherState(ctx, doc, sprint)
  const items = eligible.map(({ t }) => ({ id: t.id, dept: t.dept, repo: t.repo, title: t.title, points: t.points, goal: t.goal, formula: t.formula }))
  const draft = (raws) => {
    const m = new Map()
    for (const r of Array.isArray(raws) ? raws : []) if (r && typeof r.id === "string") m.set(r.id, r)
    return m
  }
  const build = (m) =>
    eligible.map(({ t }) => {
      const r = m.get(t.id)
      if (!r) return { ...t, outcome: "", _missing: true }
      return { ...t, outcome: str(r.outcome), why: str(r.why), scope: str(r.scope), acceptance: Array.isArray(r.acceptance) ? r.acceptance.map(str).filter(Boolean) : [], evidence: str(r.evidence), toolkit: Array.isArray(r.toolkit) ? r.toolkit : [], formula: str(r.formula) || t.formula, line: str(r.line) || null }
    })
  const origTasks = sprint.tasks
  const check = async (cands) => {
    const errs = []
    for (const c of cands) {
      if (c._missing) {
        errs.push("task " + c.id + ": no entry in the reply")
        continue
      }
      // checkTasks pushes the candidate into a clone next to the original: take only that one out of the
      // way, so a sub-task still finds a parent that is itself being restyled
      sprint.tasks = origTasks.filter((x) => x.id !== c.id)
      try {
        errs.push(...(await checkTasks(ctx, doc, sprint, [c], st)).filter((e) => !/title duplicates/.test(e)))
      } finally {
        sprint.tasks = origTasks
      }
    }
    return errs
  }
  let res
  try {
    res = await askAndCheck(ctx, {
      job: "sprint:restyle",
      prompt: () => restylePrompt({ sprint, items, st }),
      reprompt: (errors, previous) => restylePrompt({ sprint, items, st, errors, previous }),
      parse: (v) => {
        const m = draft(asTasks(v) ?? v)
        return m.size ? build(m) : null
      },
      check,
    })
  } finally {
    sprint.tasks = origTasks
  }
  const out = { action: dryRun ? "dry-run" : "restyled", sprint: sprint.number, restyled: [], skipped, errors: [] }
  const good = new Map()
  const bad = new Set()
  for (const e of res.errors ?? []) {
    const id = /task (\S+?):/.exec(e)?.[1]
    if (id) bad.add(id)
  }
  for (const c of res.tasks ?? []) if (!bad.has(c.id) && !c._missing) good.set(c.id, c)
  if (res.errors && !good.size) out.errors.push(...res.errors)
  for (const { t, repo, n } of eligible) {
    const c = good.get(t.id)
    if (!c) {
      out.skipped.push(t.id + " (the model's answer did not pass: " + oneLine((res.errors ?? []).filter((e) => e.includes("task " + t.id + ":")).join("; ")).slice(0, 160) + ")")
      continue
    }
    const next = { ...t, outcome: c.outcome, why: c.why, scope: c.scope, acceptance: c.acceptance, evidence: c.evidence, toolkit: c.toolkit, formula: c.formula, line: c.line }
    if (!dryRun) {
      const body = bodyFor(next, sprint, t.parent != null ? byId.get(t.parent)?.issue ?? null : null, st.catalog)
      try {
        ctx.gh.editIssue(repo, n, { title: issueTitle(next), body })
      } catch (e) {
        out.errors.push(t.id + ": " + e.message)
        continue
      }
      Object.assign(t, next)
      saveSprints(ctx.root, doc) // after each edit: a crash never leaves a rich task on a legacy issue
    }
    out.restyled.push(t.id)
  }
  return out
}

// ── cli ────────────────────────────────────────────────────────────────────
function printResult(cmd, r) {
  const L = []
  if (r.note) L.push(r.note)
  if (cmd === "plan") {
    if (r.sub) L.push("  " + (r.action === "dry-run" ? "would add" : "added") + " sub-sprint " + r.sub + " (Sprint " + r.sprint + "): " + (r.subSprint?.epics?.length ?? 0) + " epics, " + (r.subSprint?.stories?.length ?? 0) + " stories")
    for (const t of r.added ?? []) L.push("  " + (r.action === "dry-run" ? "would add " : "added ") + t.id + "  " + t.repo + "  " + t.dept + "  " + t.points + "pt  " + t.title)
    for (const w of r.warnings ?? []) L.push("  warning: " + w)
    for (const e of r.errors ?? []) L.push("  refused: " + e)
    if (r.mirrored) L.push("  mirror: " + r.mirrored.counts.create + " created, " + r.mirrored.counts.update + " updated, " + r.mirrored.counts.same + " unchanged" + (r.mirrored.errors.length ? ", " + r.mirrored.errors.length + " errors" : ""))
  } else if (cmd === "follow") {
    L.push("follow: " + r.seen + " accepted closes since " + r.from)
    for (const t of r.added ?? []) L.push("  " + (r.action === "dry-run" ? "would add " : "added ") + t.id + " (Sprint " + t.sprint + ")  " + t.title)
    for (const x of r.done ?? []) L.push("  done  " + x)
    for (const x of r.skipped ?? []) L.push("  skip  " + x)
    for (const x of r.errors ?? []) L.push("  error " + x)
    if (r.deferred) L.push("  deferred: " + r.deferred)
  } else {
    for (const id of r.restyled ?? []) L.push("  " + (r.action === "dry-run" ? "would restyle " : "restyled ") + id)
    for (const x of r.skipped ?? []) L.push("  skipped " + x)
    for (const x of r.errors ?? []) L.push("  error " + x)
  }
  return L.join("\n")
}
const summaryOf = (cmd, r) => cmd + ": " + (r.note ? r.note : (r.added?.length ?? r.restyled?.length ?? 0) + " " + (cmd === "restyle" ? "restyled" : "added") + (r.errors?.length ? ", " + r.errors.length + " errors" : "") + (r.deferred ? ", deferred" : ""))

function parseArgs(argv) {
  const a = { _: [] }
  const val = new Set(["sprint", "since", "sub", "from-talk", "from-json"])
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i]
    if (x.startsWith("--") && val.has(x.slice(2))) a[x.slice(2)] = argv[++i]
    else if (x.startsWith("--")) a[x.slice(2)] = true
    else a._.push(x)
  }
  return a
}
async function main() {
  const a = parseArgs(process.argv.slice(2))
  const cmd = a._[0]
  if (a.test) return process.exit((await runTests()) ? 0 : 1)
  if (!["plan", "join", "follow", "restyle"].includes(cmd)) {
    console.error("usage: sprint-gen.mjs plan --sprint N|next [--rebalance] | plan --sub <dept.sub> (--from-talk <file> | --from-json <file>) [--sprint N|next] | join --from-json <file> | follow [--since ISO] | restyle --sprint N  [--dry-run] [--json] | --test")
    process.exit(2)
  }
  if (cmd === "plan" && a.sub && !a.sprint) a.sprint = null
  else if ((cmd === "plan" || cmd === "restyle") && !a.sprint) {
    console.error("sprint-gen " + cmd + ": --sprint is required")
    process.exit(2)
  }
  const ctx = makeContext()
  const job = "sprint-" + cmd
  try {
    const r = cmd === "join" ? runJoin(ctx, { fromJson: a["from-json"] ?? null, dryRun: !!a["dry-run"] }) : cmd === "plan" && a.sub ? await runPlanSub(ctx, { sub: a.sub, fromTalk: a["from-talk"] ?? null, fromJson: a["from-json"] ?? null, sprint: a.sprint ?? null, dryRun: !!a["dry-run"] }) : cmd === "plan" ? await runPlan(ctx, { sprint: a.sprint, rebalance: !!a.rebalance, dryRun: !!a["dry-run"] }) : cmd === "follow" ? await runFollow(ctx, { since: a.since ?? null, dryRun: !!a["dry-run"] }) : await runRestyle(ctx, { sprint: a.sprint, dryRun: !!a["dry-run"] })
    console.log(a.json ? JSON.stringify(r, null, 2) : printResult(cmd, r))
    const failed = r.action === "refused" || (r.errors?.length ?? 0) > 0
    if (!a["dry-run"]) ctx.ledger(job, r.deferred ? "defer" : failed ? "fail" : "ok", summaryOf(cmd, r))
    process.exit(r.deferred ? 75 : failed ? 1 : 0)
  } catch (e) {
    const deferred = e instanceof Deferred
    console.error("sprint-gen " + cmd + ": " + e.message)
    if (!a["dry-run"]) ctx.ledger(job, deferred ? "defer" : "fail", e.message)
    process.exit(deferred ? 75 : 1)
  }
}

// ── self-test ──────────────────────────────────────────────────────────────
async function runTests() {
  let pass = 0
  const fails = []
  const t = async (name, fn) => {
    try {
      await fn()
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
  const has = (errs, re) => ok(errs.some((e) => re.test(e)), "no error matching " + re + " in " + JSON.stringify(errs))
  process.env.SPRINT_GEN_NO_LEDGER = "1"

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sprint-gen-test-"))
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true })
    fs.writeFileSync(path.join(tmp, rel), typeof text === "string" ? text : JSON.stringify(text, null, 2) + "\n")
  }
  const policy = { repo_mix: { hogwarts: 0.55, mkan: 0.35, other: 0.1 }, dept_mix: { sales: 0.35, support: 0.2, marketing: 0.2, video: 0.15, other: 0.1 }, tolerance: 0.1, points_per_person: 8, avg_points: 2.5, max_tasks: 60, focus_repos: ["hogwarts", "mkan"], toolkit: { min: 3, max: 7, max_inline: 1 }, next_sprint_within_days: 2 }
  write("departments/sprint-policy.json", policy)
  write("departments/team.json", { departments: ["tech", "sales", "support", "marketing", "video"], people: [{ login: "aseel", name: "A", departments: ["sales"], github: null }, { login: "moed", name: "M", departments: ["marketing"], github: null }] })
  write("departments/sales/formulas/sales.followup.today.md", '---\n{"id":"sales.followup.today","label":{"en":"Who to follow up"}}\n---\nbody\n')
  const cat = (id, kind, extra = {}) => ({ id, kind, title: id, why: "w", ...extra })
  write("departments/sales/toolkit.json", { dept: "sales", items: [cat("sales.repo.twenty", "repo", { url: "https://github.com/twentyhq/twenty" }), cat("sales.keyword.funnel", "keyword", { keyword: "funnel" }), cat("sales.formula.followup", "formula", { formula: "sales.followup.today" }), cat("sales.doc.pricing", "doc", { url: "https://example.com/p" })] })
  write("docs/NORTH-STAR.md", "# NS\n\n---\n\n## The metric\n\nActive paying schools.\n\n---\n\nmore\n")
  const mkSprints = () => ({
    sprints: [
      { number: 4, title: "Sprint 4", start: "2026-12-20", end: "2026-12-31", goal: { en: "Four", ar: "أربعة" }, goals: [{ id: "g", en: "Goal G", ar: "هدف" }], tasks: [] },
      { number: 5, title: "Sprint 5", start: "2027-01-03", end: "2027-01-14", goal: { en: "Five", ar: "خمسة" }, goals: [{ id: "g", en: "Goal G", ar: "هدف" }], tasks: [] },
    ],
  })
  write("departments/sprint.json", mkSprints())
  const resetDoc = (doc = mkSprints()) => saveSprints(tmp, doc)

  // a valid task for a (repo, dept) pair
  const mkRaw = (repo, dept, n = 1, o = {}) => ({ dept, repo, title: "Do thing " + repo + " " + dept + " " + n, outcome: "Thing " + n + " is done.", why: "Moves the goal.", scope: "In: x. Out: y.", acceptance: ["It exists", "It is linked"], evidence: "A link to the result.", owner: "aseel", points: 2, priority: "P1", due: null, goal: "g", formula: null, toolkit: ["sales.repo.twenty", "sales.keyword.funnel", "sales.doc.pricing"], line: "line-" + dept, ...o })
  // capacity 16 / 2.5 -> 6 tasks
  const GOOD = [mkRaw("hogwarts", "sales", 1), mkRaw("hogwarts", "support", 2), mkRaw("hogwarts", "marketing", 3), mkRaw("mkan", "sales", 4), mkRaw("mkan", "video", 5), mkRaw("kun", "tech", 6)]
  const setFake = (replies) => {
    const f = path.join(tmp, "fake-claude.json")
    fs.writeFileSync(f, JSON.stringify(replies))
    process.env.SPRINT_GEN_FAKE_CLAUDE = f
    fakeCalls = 0
  }
  const calls = () => fakeCalls
  const mkCtx = (o = {}) => {
    const ctx = { root: tmp, mctx: makeCtx(tmp), gh: fakeGh(), today: () => "2026-12-19", nowMs: () => Date.parse("2026-12-19T12:00:00Z"), claude: callClaude, linkOk: async () => true, search: () => [], aware: () => "aware: all quiet", stateFile: path.join(tmp, "state", "sprint-follow.json"), ledger: () => {}, ...o }
    return ctx
  }

  await t("extractJson: plain, fenced, and wrapped in a sentence", () => {
    eq(extractJson('[{"a":1}]'), [{ a: 1 }])
    eq(extractJson('Here:\n```json\n{"done":true}\n```'), { done: true })
    eq(extractJson('Sure! [{"a":1}] hope it helps'), [{ a: 1 }])
    eq(extractJson("no json"), null)
  })
  await t("quotas: shares inside the tolerance pass, a skewed sprint names the share", () => {
    eq(quotaErrors(GOOD.map((x) => ({ repo: x.repo, dept: x.dept })), policy), [])
    const skew = Array.from({ length: 6 }, () => ({ repo: "hogwarts", dept: "sales" }))
    has(quotaErrors(skew, policy), /repo hogwarts is 100%/)
    has(quotaErrors(skew, policy), /dept support is 0%/)
    eq(bucketOf(policy.repo_mix, "kun"), "other")
  })
  await t("planSlots: a fixed count lands inside the mix; a rebalance only adds and stops when the mix holds", () => {
    for (const n of [6, 10, 29, 60]) {
      const slots = planSlots([], policy, { count: n })
      eq(slots.length, n)
      eq(quotaErrors(slots, policy), [], "n=" + n)
    }
    const existing = [...Array.from({ length: 30 }, () => ({ repo: "hogwarts", dept: "sales" })), ...Array.from({ length: 3 }, () => ({ repo: "mkan", dept: "sales" })), ...Array.from({ length: 9 }, () => ({ repo: "kun", dept: "business" }))]
    const add = planSlots(existing, policy)
    ok(add.length > 0 && add.length <= 60, "adds " + add.length)
    eq(quotaErrors([...existing, ...add], policy), [])
    eq(planSlots([...existing, ...add], policy), [])
  })
  await t("plan: a violation is re-asked once with the errors, then the tasks are written and mirrored", async () => {
    resetDoc()
    const bad = GOOD.map((x, i) => (i === 0 ? { ...x, priority: "P9" } : x))
    setFake([bad, GOOD])
    const ctx = mkCtx()
    const r = await runPlan(ctx, { sprint: "4" })
    eq(r.action, "planned")
    eq(calls(), 2)
    eq(r.added.map((x) => x.id), ["s4-gen-sales-1", "s4-gen-support-1", "s4-gen-marketing-1", "s4-gen-sales-2", "s4-gen-video-1", "s4-gen-tech-1"])
    const file = loadSprints(tmp).sprints[0].tasks
    eq(file.length, 6)
    ok(file.every((x) => x.issue && x.state === "open" && x.after.length === 0 && isRich(x)), "pointers and rich fields")
    eq(r.mirrored.counts.create, 6)
    const i = ctx.gh.st.issues.hogwarts[0]
    ok(i.title === "Sales: Do thing hogwarts sales 1" && i.body.startsWith("**Sales · المبيعات** — Sprint 4 · Goal G\n\n## Outcome"), i.title + " / " + i.body.slice(0, 80))
    ok(/<!-- kun-toolkit: \[/.test(i.body) && i.body.endsWith("-->") && /kun: task=s4-gen-sales-1;/.test(i.body.split("\n").pop()), "toolkit block and kun block last")
    const again = await runPlan(ctx, { sprint: "4" })
    eq(again.action, "none")
    ok(/already has 6 tasks/.test(again.note), again.note)
  })
  await t("plan: two bad answers write nothing and report the errors", async () => {
    resetDoc()
    setFake([GOOD.map((x) => ({ ...x, repo: "hogwarts", dept: "sales" }))])
    const ctx = mkCtx()
    const r = await runPlan(ctx, { sprint: "4" })
    eq(r.action, "refused")
    eq(calls(), 2)
    has(r.errors, /repo hogwarts is 100%/)
    eq(loadSprints(tmp).sprints[0].tasks, [])
    eq(ctx.gh.st.writes, [])
  })
  await t("plan --dry-run asks once, writes no file and calls no GitHub write", async () => {
    resetDoc()
    setFake([GOOD])
    const ctx = mkCtx()
    const r = await runPlan(ctx, { sprint: "4", dryRun: true })
    eq(r.action, "dry-run")
    eq(r.added.length, 6)
    eq(loadSprints(tmp).sprints[0].tasks, [])
    eq(ctx.gh.st.writes, [])
  })
  await t("plan: a dead inline link, an email in the body and an unknown toolkit id are all refused", async () => {
    resetDoc()
    const withInline = GOOD.map((x, i) => (i === 0 ? { ...x, toolkit: ["sales.repo.twenty", "sales.keyword.funnel", { id: "x.talk", kind: "talk", title: "A talk", url: "https://dead.example/x", why: "Useful." }] } : i === 1 ? { ...x, outcome: "Mail bob@gmail.com about it." } : i === 2 ? { ...x, toolkit: ["sales.repo.twenty", "sales.keyword.funnel", "sales.repo.nope"] } : x))
    setFake([withInline, withInline])
    const r = await runPlan(mkCtx({ linkOk: async (u) => !/dead\.example/.test(u) }), { sprint: "4" })
    eq(r.action, "refused")
    has(r.errors, /url did not answer 200/)
    has(r.errors, /not public-safe: It has an email/)
    has(r.errors, /sales\.repo\.nope is not in any/)
  })
  await t("plan next: a no-op until the sprint is 2 days away, and when it has tasks", async () => {
    resetDoc()
    setFake([GOOD])
    const far = await runPlan(mkCtx({ today: () => "2026-12-10" }), { sprint: "next" })
    eq(far.action, "none")
    ok(/waiting/.test(far.note), far.note)
    eq(calls(), 0)
    const near = await runPlan(mkCtx({ today: () => "2026-12-19" }), { sprint: "next" })
    eq(near.action, "planned")
    eq(calls(), 1)
    const done = await runPlan(mkCtx({ today: () => "2026-12-19" }), { sprint: "next" })
    eq(done.action, "none")
    eq(calls(), 1)
  })
  await t("plan next: with no next sprint in the file, the one after the last is opened near its end", async () => {
    const doc = mkSprints()
    doc.sprints.pop() // only Sprint 4 (ends 2026-12-31)
    resetDoc(doc)
    setFake([GOOD])
    const far = await runPlan(mkCtx({ today: () => "2026-12-20" }), { sprint: "next" })
    eq(far.action, "none")
    eq(loadSprints(tmp).sprints.length, 1)
    const near = await runPlan(mkCtx({ today: () => "2026-12-30" }), { sprint: "next" })
    eq(near.action, "planned")
    const s5 = loadSprints(tmp).sprints.find((x) => x.number === 5)
    eq([s5.start, s5.end, s5.goal.en], ["2027-01-01", "2027-01-14", "Four"])
    ok(s5.tasks.length > 0, "Sprint 5 got its tasks")
  })
  await t("plan --rebalance: fills the gap, keeps every existing task, counts only the open ones", async () => {
    const doc = mkSprints()
    const old = (n, repo, dept, state = "open") => ({ id: "old-" + n, dept, repo, needs: [], title: "Old " + n, owner: null, points: 1, priority: "P2", due: null, goal: null, formula: null, crm: null, items: [], after: [], private: false, issue: repo + "#" + (100 + n), state })
    doc.sprints[0].tasks = [...Array.from({ length: 4 }, (_, i) => old(i, "hogwarts", "sales")), old(9, "mkan", "support", "closed")]
    resetDoc(doc)
    const ctx = mkCtx()
    const slots = planSlots(doc.sprints[0].tasks.filter((x) => x.state !== "closed"), policy)
    ok(slots.length > 0, "needs a gap")
    const reply = slots.map((s, i) => mkRaw(s.repo === "other" ? "kun" : s.repo, s.dept === "other" ? "tech" : s.dept, 20 + i))
    setFake([reply])
    const r = await runPlan(ctx, { sprint: "4", rebalance: true })
    eq(r.action, "planned", JSON.stringify(r.errors))
    const file = loadSprints(tmp).sprints[0].tasks
    eq(file.slice(0, 5).map((x) => x.id), ["old-0", "old-1", "old-2", "old-3", "old-9"])
    eq(file.length, 5 + slots.length)
    eq(quotaErrors(file.filter((x) => x.state !== "closed").map((x) => ({ repo: x.repo, dept: x.dept })), policy), [])
  })
  await t("follow: an accepted close gets one -next task in the current sprint; a second tick adds nothing", async () => {
    const doc = mkSprints()
    doc.sprints[0].tasks = [toTask(mkRaw("hogwarts", "sales", 1), "s4-gen-sales-1")]
    doc.sprints[0].tasks[0].issue = "hogwarts#7"
    doc.sprints[0].tasks[0].state = "open"
    resetDoc(doc)
    const body = bodyFor(doc.sprints[0].tasks[0], doc.sprints[0], null, loadCatalog(tmp))
    const hits = [
      { number: 7, title: "Sales: x", body, repository: { name: "hogwarts" } },
      { number: 8, title: "Other", body: "plain issue", repository: { name: "hogwarts" } },
      { number: 9, title: "Other task", body: "<!-- kun: task=not-in-sprint; weight=1 -->", repository: { name: "hogwarts" } },
    ]
    let q = null
    const ctx = mkCtx({ search: (query) => (/^org:databayt/.test(query[0]) ? ((q = query.some((x) => x.includes(" ")) ? "a qualifier holds a space: " + JSON.stringify(query) : query.join(" ")), hits) : []) })
    ctx.gh.st.issues.hogwarts = [{ number: 7, title: "Sales: x", body, state: "open", labels: [], milestone: "Sprint 4" }]
    ctx.gh.st.n = 7
    setFake([mkRaw("hogwarts", "sales", 2, { title: "Send wave 2", line: "ignored", goal: "g", due: "2027-02-01" })])
    const r = await runFollow(ctx, { since: "2026-12-18T00:00:00Z" })
    ok(/is:closed reason:completed label:accepted closed:>=2026-12-18T00:00:00Z/.test(q), q) // one gh argument per qualifier: gh quotes an argument that holds a space
    eq(r.added.map((x) => [x.id, x.sprint, x.after, x.line, x.due]), [["s4-gen-sales-1-next", 4, ["s4-gen-sales-1"], "line-sales", null]])
    eq(r.skipped.length, 2)
    eq(loadSprints(tmp).sprints[0].tasks.length, 2)
    eq(ctx.gh.st.writes.filter((w) => w.startsWith("create")).length, 1)
    ok(JSON.parse(fs.readFileSync(ctx.stateFile, "utf8")).last === "2026-12-19T12:00:00Z", "tick stored")
    const again = await runFollow(ctx, {})
    eq(again.added.length, 0)
    ok(again.skipped.some((x) => /-next exists/.test(x)), JSON.stringify(again.skipped))
    eq(calls(), 1)
  })
  await t("follow: {done:true} adds nothing; fewer than 2 days left sends the task to the next sprint; --dry-run writes nothing", async () => {
    const doc = mkSprints()
    doc.sprints[0].tasks = [toTask(mkRaw("hogwarts", "sales", 1), "s4-gen-sales-1")]
    resetDoc(doc)
    const hits = [{ number: 7, title: "x", body: bodyFor(doc.sprints[0].tasks[0], doc.sprints[0], null, loadCatalog(tmp)), repository: { name: "hogwarts" } }]
    setFake([{ done: true }])
    const done = await runFollow(mkCtx({ search: () => hits }), {})
    eq(done.added.length, 0)
    eq(done.done.length, 1)
    setFake([mkRaw("hogwarts", "sales", 2, { title: "Send wave 2" })])
    const ctx = mkCtx({ today: () => "2026-12-30", search: (qq) => (/^org:databayt/.test(qq[0]) ? hits : []) })
    const dry = await runFollow(ctx, { dryRun: true })
    eq(dry.errors, [])
    eq(dry.added.map((x) => x.sprint), [5])
    eq(loadSprints(tmp).sprints[1].tasks, [])
    setFake([mkRaw("hogwarts", "sales", 2, { title: "Send wave 2" })])
    const real = await runFollow(ctx, {})
    eq(real.added.map((x) => x.sprint), [5])
    eq(loadSprints(tmp).sprints[1].tasks.map((x) => x.id), ["s4-gen-sales-1-next"])
  })
  await t("follow: a deferral (plan limit) stops the run and keeps the window open", async () => {
    const doc = mkSprints()
    doc.sprints[0].tasks = [toTask(mkRaw("hogwarts", "sales", 1), "s4-gen-sales-1")]
    resetDoc(doc)
    fs.rmSync(path.join(tmp, "state"), { recursive: true, force: true })
    const hits = [{ number: 7, title: "x", body: bodyFor(doc.sprints[0].tasks[0], doc.sprints[0], null, loadCatalog(tmp)), repository: { name: "hogwarts" } }]
    const ctx = mkCtx({ search: () => hits, claude: () => { throw new Deferred("limit") } })
    const r = await runFollow(ctx, {})
    eq(r.deferred, "limit")
    ok(!fs.existsSync(ctx.stateFile), "the tick must not advance")
  })
  await t("restyle: only a body that still equals the old generated one is rewritten; an edited one is skipped", async () => {
    const doc = mkSprints()
    const plain = (id, n, extra = {}) => ({ id, dept: "sales", repo: "hogwarts", needs: [], title: "Call school " + n, owner: "aseel", points: 2, priority: "P1", due: null, goal: "g", formula: null, crm: null, items: [], after: [], private: false, issue: "hogwarts#" + n, state: "open", ...extra })
    doc.sprints[0].tasks = [plain("a", 1), plain("b", 2), plain("c", 3, { state: "closed" })]
    resetDoc(doc)
    const ctx = mkCtx()
    const sp = doc.sprints[0]
    ctx.gh.st.issues.hogwarts = [
      { number: 1, title: "Call school 1", body: legacyBodyFor(sp.tasks[0], sp), state: "open", labels: [], milestone: null },
      { number: 2, title: "Call school 2", body: legacyBodyFor(sp.tasks[1], sp) + "\nStep 1 done by Sedon", state: "open", labels: [], milestone: null },
    ]
    const reply = [{ id: "a", outcome: "School 1 is called.", why: "Moves the goal.", scope: "In: one call.", acceptance: ["Call logged", "Reply recorded"], evidence: "CRM activity id.", formula: null, toolkit: ["sales.repo.twenty", "sales.keyword.funnel", "sales.doc.pricing"], line: "calls" }]
    setFake([reply])
    const dry = await runRestyle(ctx, { sprint: "4", dryRun: true })
    eq(dry.restyled, ["a"])
    eq(ctx.gh.st.writes, [])
    const r = await runRestyle(ctx, { sprint: "4" })
    eq(r.restyled, ["a"])
    ok(r.skipped.some((x) => /^b \(body was edited\)/.test(x)) && r.skipped.some((x) => /^c \(closed\)/.test(x)), JSON.stringify(r.skipped))
    eq(ctx.gh.st.writes, ["edit hogwarts#1"])
    const i = ctx.gh.st.issues.hogwarts[0]
    ok(i.title === "Sales: Call school 1" && i.body.startsWith("**Sales · المبيعات** — Sprint 4 · Goal G\n\n## Outcome\nSchool 1 is called.") && i.body.endsWith("weight=2; due=; crm= -->"), i.body)
    eq(ctx.gh.st.issues.hogwarts[1].body.endsWith("Step 1 done by Sedon"), true)
    const file = loadSprints(tmp).sprints[0].tasks
    ok(isRich(file[0]) && !isRich(file[1]), "only a is rich in the file")
    const again = await runRestyle(ctx, { sprint: "4" })
    eq(again.restyled, [])
    eq(calls(), 2)
  })
  await t("subOf: a formula listed under a sub gives that sub; a department-level or unknown formula gives none; toTask carries it", () => {
    const packs = [{ name: "sales", formulas: ["sales.sprint.close"], subs: [{ name: "leads", formulas: ["sales.lead.score"] }, { name: "chat", formulas: ["sales.chat.takeover"] }] }, { name: "support", subs: [{ name: "desk", formulas: ["sales.lead.score"] }] }]
    eq(subOf(packs, "sales.lead.score", "sales"), "leads")
    eq(subOf(packs, "sales.chat.takeover"), "chat")
    eq(subOf(packs, "sales.sprint.close", "sales"), null)
    eq(subOf(packs, null), null)
    const raw = { dept: "sales", repo: "ops", title: "Score schools", formula: "sales.lead.score" }
    eq(toTask(raw, "x", packs).sub, "leads")
    ok(!("sub" in toTask({ ...raw, formula: "sales.sprint.close" }, "x", packs)), "no sub key for a department-level formula")
    ok(!("sub" in toTask(raw, "x")), "no packs, no sub")
  })
  await t("the real departments/sprint.json still lints with the generator's rules", () => eq(lintSprints(loadSprints(), makeCtx()), []))

  delete process.env.SPRINT_GEN_FAKE_CLAUDE
  fs.rmSync(tmp, { recursive: true, force: true })
  console.log("sprint-gen: " + pass + " passed, " + fails.length + " failed")
  return fails.length === 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) main()
