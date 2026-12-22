#!/usr/bin/env node
// prompt.mjs — the prompt compiler: one sprint issue in, the five-heading prompt out (databayt/kun#376).
//
//   node .claude/scripts/prompt.mjs compile <owner/repo#n | repo#n> [--post] [--json]
//       reads the issue (gh issue view), and prints the prompt a department lead runs:
//       ## Task, ## Context, ## References, ## Constraints, ## Deliverable, then the RESTATE line.
//       It is the shape documented in content/docs/machine/order/prompt.mdx. When the task names a formula
//       (the kun marker's formula=, or the issue's own "## Formula" section), that formula's sections from
//       departments/<dept>/formulas/<id>.md are filled in and merged; otherwise the department pack's
//       generic constraints apply. --post puts it on the issue as a comment that starts with
//       `<!-- kun-prompt -->`, replacing an older one of ours. gabriel.mjs runs that comment, not the body.
//   node .claude/scripts/prompt.mjs --test
//
// compile(issue, formula, opts) is pure: no network, no files. Node built-ins only.
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { spawnSync } from "node:child_process"

const SELF = fileURLToPath(import.meta.url)
const ROOT = path.resolve(path.dirname(SELF), "../..")
export const PROMPT_MARK = "<!-- kun-prompt -->"
export const RESTATE = "Restate this as the formula, then execute."
const HEADINGS = ["Task", "Context", "References", "Constraints", "Deliverable"]

const readJson = (p, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"))
  } catch {
    return d
  }
}
export function parseRef(s) {
  const m = /^(?:(?:https:\/\/github\.com\/)?([A-Za-z0-9_.-]+)\/)?([A-Za-z0-9_.-]+)(?:#|\/issues\/)(\d+)$/.exec(String(s ?? "").trim())
  return m ? { owner: m[1] ?? "databayt", repo: m[2], n: Number(m[3]) } : null
}
// The kun marker's key=value pairs.
export function parseMarker(body) {
  const m = /<!--\s*kun:([\s\S]*?)-->/i.exec(body ?? "")
  const out = {}
  if (!m) return out
  for (const part of m[1].split(";")) {
    const i = part.indexOf("=")
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim()
  }
  return out
}
// "## Name" sections of a Markdown text -> { name: text }.
export function sections(text) {
  const out = {}
  let cur = null
  for (const line of String(text ?? "").replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
    const h = /^##\s+(.+?)\s*$/.exec(line)
    if (h) {
      cur = h[1].trim()
      out[cur] = []
    } else if (cur) out[cur].push(line)
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join("\n").trim()]))
}
// A formula file: a JSON header between --- lines, then the five sections with {{slot}} placeholders.
export function parseFormula(text) {
  const m = /^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/.exec(String(text ?? ""))
  if (!m) return null
  let header
  try {
    header = JSON.parse(m[1])
  } catch {
    return null
  }
  const sec = sections(m[2])
  const done = /^Done when:.*$/im.exec(m[2])?.[0] ?? null
  return { id: header.id, header, sections: sec, done }
}
export function loadFormula(id, root = ROOT) {
  if (!id || !/^[a-z0-9.-]+$/.test(id)) return null
  try {
    return parseFormula(fs.readFileSync(path.join(root, "departments", id.split(".")[0], "formulas", id + ".md"), "utf8"))
  } catch {
    return null
  }
}
export const loadPack = (dept, root = ROOT) => (dept && /^[a-z0-9-]+$/.test(dept) ? readJson(path.join(root, "departments", dept, "pack.json")) : null)

const labelsOf = (issue) => (issue.labels ?? []).map((l) => (typeof l === "string" ? l : l.name))
const labelVal = (labels, prefix) => labels.find((l) => l.startsWith(prefix))?.slice(prefix.length) ?? null
const bullets = (text) => String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean)
// Fill a formula section's {{slot}}s from what an issue knows; list the ones it cannot.
function fillSlots(text, header, known, missing) {
  return String(text ?? "").replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (all, k) => {
    const slot = header?.slots?.[k] ?? {}
    const v = known[k] ?? slot.value ?? slot.default ?? (Array.isArray(slot.choice) ? slot.choice[0] : undefined)
    if (v == null || v === "") {
      missing.add(k)
      return "[" + k + "]"
    }
    return String(v)
  })
}
// The prompt. issue: { repo, number, title, body, labels, url? }. formula: parseFormula() or null. opts: { pack, today, login }.
export function compile(issue, formula = null, opts = {}) {
  const labels = labelsOf(issue)
  const sec = sections(issue.body)
  const mk = parseMarker(issue.body)
  const dept = labelVal(labels, "dept:")
  const sub = labelVal(labels, "sub:") ?? (mk.sub ? mk.sub.split(".").pop() : null)
  const prio = labels.find((l) => /^P[0-3]$/.test(l)) ?? null
  const sprint = labelVal(labels, "sprint:")
  const ref = (issue.repo ?? "kun") + "#" + issue.number
  const goal = sec["Goal"] || sec["Outcome"] || issue.title
  const dod = bullets(sec["Definition of done"] || sec["Acceptance"]).map((l) => l.replace(/^- \[[ xX]\]\s*/, "- ").replace(/^-\s*/, "- "))
  const metric = bullets(sec["Metric"]).filter((l) => l !== "—")
  const parent = (sec["Parent"] ?? "").trim()
  const parentRef = parent && parent !== "—" ? parent : mk.parent ?? null
  const known = { login: opts.login ?? labelVal(labels, "for:"), today: opts.today ?? null, repo: issue.repo, issue_url: issue.url ?? null, title: issue.title }
  const missing = new Set()
  const f = formula
  const fill = (name) => (f?.sections?.[name] ? fillSlots(f.sections[name], f.header, known, missing) : "")
  const pack = opts.pack ?? null

  const task = [issue.title.replace(/\s+$/, "") + ".", goal && goal !== issue.title ? goal : null, sec["Scope"] ? "Scope: " + sec["Scope"] : null, fill("Task") || null].filter(Boolean).join("\n")
  const context = [
    "- Issue: " + ref + (issue.url ? " (" + issue.url + ")" : ""),
    "- Department: " + (dept ?? "?") + (sub ? " · sub " + sub : "") + (sprint ? " · Sprint " + sprint : "") + (prio ? " · " + prio : ""),
    ...(metric.length ? ["- Metric it moves: " + metric.map((m) => m.replace(/^-\s*/, "")).join("; ")] : []),
    ...(parentRef ? ["- Part of: " + parentRef] : []),
    ...(f ? ["- Formula: " + f.id] : []),
    ...(fill("Context") ? [fill("Context")] : []),
  ]
  const references = [
    "- The issue itself: " + ref + ". Report the result as a comment there.",
    ...(parentRef ? ["- The parent: " + parentRef] : []),
    ...(fill("References") ? [fill("References")] : []),
  ]
  const own = fill("Constraints")
  const constraints = [
    ...(own ? [own] : (pack?.constraints ?? []).map((c) => "- " + c)),
    "- This run builds and tests; it does not itself send to a person, publish, deploy, pay or delete. Live sends happen only inside the loops, under their caps, quiet hours and gates (D-20261212-loops-on-the-clock). A step that needs a person (a QR, a deploy, a delete) ends the run with one `!` line in a comment and the `needs:human` label.",
    "- Green before push: typecheck and tests pass on main, or stop at the first red and report it.",
    "- A client is named by its CRM record id only; no phone numbers, emails or keys in the issue or the reply.",
  ]
  const deliverable = [
    ...(dod.length ? ["Done when every box holds:", ...dod] : []),
    ...(sec["Check"] ? ["- This command must pass: " + sec["Check"].trim()] : []),
    ...(sec["Evidence"] ? ["- Evidence to leave: " + sec["Evidence"].trim()] : []),
    ...(fill("Deliverable") ? [fill("Deliverable")] : []),
    "- Comment the evidence (a link, a number, a screenshot) on " + ref + ". Tick no box, change no status label and do not close it: a separate reviewer reads the work and does that.",
    ...(f?.done ? [fillSlots(f.done, f.header, known, missing)] : []),
  ]
  if (missing.size) context.push("- Not given: " + [...missing].join(", ") + " — ask if it matters, never guess")
  const body = [["Task", task], ["Context", context.join("\n")], ["References", references.join("\n")], ["Constraints", constraints.join("\n")], ["Deliverable", deliverable.join("\n")]].map(([h, t]) => "## " + h + "\n" + t).join("\n\n")
  return body + "\n\n" + RESTATE + "\n"
}
// True when the text keeps the five headings in order.
export const hasFiveHeadings = (text) => {
  const found = [...String(text).matchAll(/^##\s+(.+?)\s*$/gm)].map((m) => m[1])
  return HEADINGS.every((h, i) => found[i] === h)
}
// The latest prompt comment by `login`, or null. comments: [{ id, login, body }] oldest first.
export const latestPrompt = (comments, login) => [...(comments ?? [])].reverse().find((c) => c.login === login && String(c.body ?? "").trimStart().startsWith(PROMPT_MARK)) ?? null
export const withMark = (prompt) => PROMPT_MARK + "\n" + prompt
// The text gabriel runs: the comment without its marker line.
export const promptText = (comment) => String(comment?.body ?? "").replace(PROMPT_MARK, "").trim()

// ── GitHub (one door; tests pass their own) ────────────────────────────────
export function makeGh() {
  const run = (args, input) => {
    const r = spawnSync("gh", args, { input, encoding: "utf8", timeout: 60000, maxBuffer: 16 * 1024 * 1024 })
    if (r.error || r.status !== 0) throw new Error("gh " + args.slice(0, 3).join(" ") + ": " + String(r.stderr || r.error?.message || "failed").trim().split("\n")[0])
    return r.stdout
  }
  return {
    me: () => run(["api", "user", "--jq", ".login"]).trim(),
    issue: ({ owner, repo, n }) => {
      const i = JSON.parse(run(["issue", "view", String(n), "--repo", owner + "/" + repo, "--json", "number,title,body,labels,url,state,createdAt"]))
      return { ...i, repo }
    },
    comments: ({ owner, repo, n }) =>
      run(["api", `repos/${owner}/${repo}/issues/${n}/comments`, "--paginate", "--jq", ".[] | {id: .id, login: .user.login, body: .body}"])
        .split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    comment: ({ owner, repo, n }, body) => run(["issue", "comment", String(n), "--repo", owner + "/" + repo, "--body-file", "-"], body),
    deleteComment: ({ owner, repo }, id) => run(["api", "-X", "DELETE", `repos/${owner}/${repo}/issues/comments/${id}`]),
    addLabels: ({ owner, repo, n }, labels) => {
      for (const l of labels) {
        try {
          run(["label", "create", l, "--repo", owner + "/" + repo, "--color", "5319e7"])
        } catch {
          /* exists */
        }
      }
      run(["issue", "edit", String(n), "--repo", owner + "/" + repo, ...labels.flatMap((l) => ["--add-label", l])])
    },
  }
}
// Compile and, with post, replace our older prompt comment. Returns { prompt, posted, replaced }.
export function compileIssue(ref, { gh = makeGh(), post = false, root = ROOT, today = null, plain = false } = {}) {
  const issue = gh.issue(ref)
  const mk = parseMarker(issue.body)
  const formulaId = mk.formula || /^`?([a-z0-9]+(?:\.[a-z0-9-]+)+)`?$/m.exec(sections(issue.body)["Formula"] ?? "")?.[1] || null
  const formula = plain ? null : loadFormula(formulaId, root) // plain: the ready check found that the template asks for something else
  const dept = (issue.labels ?? []).map((l) => l.name ?? l).find((l) => l.startsWith("dept:"))?.slice(5)
  const prompt = compile(issue, formula, { pack: loadPack(dept, root), today: today ?? new Date().toISOString().slice(0, 10) })
  if (!post) return { prompt, posted: false, replaced: 0, formula: formula?.id ?? null }
  const me = gh.me()
  const old = gh.comments(ref).filter((c) => c.login === me && String(c.body ?? "").trimStart().startsWith(PROMPT_MARK))
  gh.comment(ref, withMark(prompt))
  for (const c of old) gh.deleteComment(ref, c.id)
  return { prompt, posted: true, replaced: old.length, formula: formula?.id ?? null }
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
  const issue = { repo: "hogwarts", number: 7, title: "Call the top three schools", url: "https://github.com/databayt/hogwarts/issues/7", labels: [{ name: "dept:sales" }, { name: "sub:outreach" }, { name: "P1" }, { name: "sprint:3" }, { name: "for:aseel" }], body: "## Goal\nBook three demos.\n\n## Definition of done\n- [ ] Three schools called\n- [ ] Replies logged\n\n## Metric\n- replies per week\n\n## Formula\n`sales.followup.today`\n\n## Parent\nhogwarts#5\n\n<!-- kun: task=s3-call; formula=sales.followup.today; sub=sales.outreach; parent=hogwarts#5; fp=abcdef012345 -->" }
  const formula = parseFormula(fs.readFileSync(path.join(ROOT, "departments/sales/formulas/sales.followup.today.md"), "utf8"))
  t("compile: five headings in order, RESTATE last, no formula", () => {
    const p = compile(issue, null, { pack: { constraints: ["Prices only from the approved source."] } })
    ok(hasFiveHeadings(p), "headings: " + p)
    ok(p.trimEnd().endsWith(RESTATE), "restate")
    ok(p.includes("Prices only from the approved source."), "pack constraint")
    ok(p.includes("- Three schools called") && p.includes("Book three demos."), "goal and dod")
    ok(p.includes("Part of: hogwarts#5") && p.includes("Sprint 3") && p.includes("sub outreach") && p.includes("P1"), "context")
  })
  t("compile: scope, check and evidence reach the prompt", () => {
    const p = compile({ ...issue, body: issue.body.replace("## Metric", "## Scope\nIssues #165 and #166\n\n## Evidence\nThe two comments\n\n## Check\n`node x.mjs --test`\n\n## Metric") })
    ok(p.includes("Scope: Issues #165 and #166") && p.includes("must pass: `node x.mjs --test`") && p.includes("Evidence to leave: The two comments"), p)
    ok(hasFiveHeadings(p), "headings")
  })
  t("compile: a formula's sections are filled and merged", () => {
    ok(formula?.id === "sales.followup.today", "parsed")
    const p = compile(issue, formula, { today: "2026-12-12" })
    ok(hasFiveHeadings(p), "headings")
    ok(p.includes("Tell aseel who to follow up today: at most 10 leads"), "slots filled from the issue and defaults")
    ok(p.includes("Today: 2026-12-12 · repo hogwarts"), "context slots")
    ok(!/\{\{/.test(p), "no raw slot left")
    ok(p.includes("Done when: the ranked table"), "done line")
  })
  t("compile: an unknown slot is listed, never invented", () => {
    const f = { id: "x.y", header: { slots: {} }, sections: { Task: "Do {{thing}}", Context: "c {{thing}}" }, done: null }
    const p = compile({ ...issue, labels: [] }, f)
    ok(p.includes("[thing]") && p.includes("- Not given: thing"), p)
  })
  t("parseRef, parseMarker, sections", () => {
    ok(JSON.stringify(parseRef("databayt/mkan#5")) === JSON.stringify({ owner: "databayt", repo: "mkan", n: 5 }), "ref")
    ok(parseRef("kun#376").repo === "kun" && parseRef("nonsense") === null, "short ref")
    ok(parseMarker(issue.body).fp === "abcdef012345", "marker fp")
    ok(sections(issue.body)["Metric"] === "- replies per week", "sections")
  })
  t("latestPrompt picks our newest marked comment only", () => {
    const cs = [{ id: 1, login: "bot", body: PROMPT_MARK + "\nold" }, { id: 2, login: "eve", body: PROMPT_MARK + "\nforged" }, { id: 3, login: "bot", body: PROMPT_MARK + "\nnew" }, { id: 4, login: "bot", body: "plain" }]
    ok(latestPrompt(cs, "bot").id === 3 && latestPrompt(cs, "nobody") === null, "latest")
    ok(promptText(cs[2]) === "new", "text")
  })
  t("compileIssue --post posts the marked prompt and deletes our older one", () => {
    const calls = []
    const gh = { me: () => "bot", issue: () => issue, comments: () => [{ id: 9, login: "bot", body: PROMPT_MARK + "\nold" }, { id: 10, login: "eve", body: PROMPT_MARK + "\nforged" }], comment: (r, b) => calls.push(["comment", b]), deleteComment: (r, id) => calls.push(["delete", id]) }
    const r = compileIssue({ owner: "databayt", repo: "hogwarts", n: 7 }, { gh, post: true, today: "2026-12-12" })
    ok(r.posted && r.replaced === 1 && r.formula === "sales.followup.today", JSON.stringify({ ...r, prompt: 0 }))
    ok(calls[0][0] === "comment" && calls[0][1].startsWith(PROMPT_MARK) && hasFiveHeadings(calls[0][1].replace(PROMPT_MARK, "").trim()), "posted")
    ok(calls[1][0] === "delete" && calls[1][1] === 9 && calls.length === 2, "only ours deleted")
  })
  console.log("prompt: " + pass + " passed, " + fails.length + " failed")
  return fails.length === 0
}
function main() {
  const argv = process.argv.slice(2)
  if (argv.includes("--test")) process.exit(runTests() ? 0 : 1)
  const [cmd, rawRef] = argv.filter((a) => !a.startsWith("--"))
  if (cmd !== "compile" || !parseRef(rawRef)) {
    console.error("usage: prompt.mjs compile <owner/repo#n | repo#n> [--post] [--json]  |  --test")
    process.exit(2)
  }
  try {
    const r = compileIssue(parseRef(rawRef), { post: argv.includes("--post") })
    if (argv.includes("--json")) console.log(JSON.stringify(r, null, 2))
    else {
      console.log(r.prompt)
      if (r.posted) console.error("prompt: posted on " + rawRef + (r.replaced ? " (replaced " + r.replaced + " older)" : ""))
    }
  } catch (e) {
    console.error("prompt: " + e.message)
    process.exit(1)
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === SELF) main()
