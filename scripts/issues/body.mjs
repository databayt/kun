#!/usr/bin/env node
// body.mjs — the one issue-body standard (databayt/kun#267). Pure: no network, no gh.
//
//   import { buildBody, titleFor, toolkitBlock, parseToolkit } from "../../scripts/issues/body.mjs"
//   node scripts/issues/body.mjs --test
//
// Title: "<Dept>: <imperative outcome>"   e.g. "Sales: Send wave 1 to ten shortlisted schools"
// Body, first line names the department:
//   **Sales · المبيعات** — Sprint 3 · Hogwarts: schools that pay
//   ## Outcome / ## Why now / ## Scope / ## Acceptance (- [ ] x 2–5) / ## Evidence / ## Toolkit
//   <!-- kun-toolkit: [resolved items, one line of JSON] -->
//   <!-- kun: task=…; … -->          (always the very last line)
// The toolkit travels as full objects, not ids, so a reader needs no catalog. Catalogs live in
// departments/<dept>/toolkit.json (dept in sales, support, marketing, video, _shared).
// Department names (en, ar) come from departments/<d>/pack.json (title, title_ar).
// Node built-ins only.

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const SELF = fileURLToPath(import.meta.url)
export const KUN_ROOT = path.resolve(path.dirname(SELF), "..", "..")

export const KINDS = ["repo", "keyword", "formula", "workflow", "talk", "prompt", "doc", "metric", "person"]
// kinds that must carry a link
export const URL_KINDS = ["repo", "talk", "doc"]

const readJson = (p, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"))
  } catch {
    return d
  }
}
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1)

// ── departments ────────────────────────────────────────────────────────────
// { en: "Sales", ar: "المبيعات" }; a department with no pack falls back to its capitalised key and no Arabic.
export function deptNames(dept, root = KUN_ROOT) {
  const pack = readJson(path.join(root, "departments", String(dept), "pack.json"), null)
  return { en: pack?.title || cap(dept), ar: pack?.title_ar || "", known: !!pack }
}
export function titleFor(dept, title, root = KUN_ROOT) {
  const t = String(title ?? "").trim()
  const prefix = deptNames(dept, root).en + ": "
  return t.toLowerCase().startsWith(prefix.toLowerCase()) ? t : prefix + t
}

// ── toolkit ────────────────────────────────────────────────────────────────
// Every departments/*/toolkit.json item, by id. A missing directory or file is an empty catalog.
export function loadCatalog(root = KUN_ROOT) {
  const map = new Map()
  let dirs = []
  try {
    dirs = fs.readdirSync(path.join(root, "departments"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  } catch {
    return map
  }
  for (const d of dirs.sort()) {
    const doc = readJson(path.join(root, "departments", d, "toolkit.json"), null)
    for (const it of Array.isArray(doc?.items) ? doc.items : []) if (it && typeof it.id === "string" && !map.has(it.id)) map.set(it.id, it)
  }
  return map
}
// ids and inline objects -> full objects. An id the catalog lacks is returned in `missing` and left out.
export function resolveToolkit(list, catalog) {
  const items = []
  const missing = []
  for (const x of Array.isArray(list) ? list : []) {
    if (typeof x === "string") {
      const it = catalog?.get(x)
      if (it) items.push(it)
      else missing.push(x)
    } else if (x && typeof x === "object") items.push(x)
  }
  return { items, missing }
}

const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim()
// The visible list and the hidden JSON block. "" when there are no items.
export function toolkitBlock(items) {
  const list = (Array.isArray(items) ? items : []).filter((x) => x && typeof x === "object")
  if (!list.length) return ""
  const lines = list.map((it) => {
    const name = "**" + oneLine(it.title || it.keyword || it.id) + "** (" + it.kind + ")"
    return "- " + [name, it.url ? oneLine(it.url) : null, it.why ? oneLine(it.why) : null].filter(Boolean).join(" — ")
  })
  // "-->" must never appear inside the comment: escape every ">" (still valid JSON)
  const json = JSON.stringify(list).replace(/>/g, "\\u003e")
  return "## Toolkit\n" + lines.join("\n") + "\n<!-- kun-toolkit: " + json + " -->"
}
// The resolved items back out of a body; [] when absent or broken.
export function parseToolkit(body) {
  const m = /<!--\s*kun-toolkit:\s*([\s\S]*?)\s*-->/i.exec(String(body ?? ""))
  if (!m) return []
  try {
    const v = JSON.parse(m[1])
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

// ── the body ───────────────────────────────────────────────────────────────
const text = (v) => (Array.isArray(v) ? v.map((x) => "- " + oneLine(x).replace(/^-\s*/, "")).join("\n") : String(v ?? "").trim())
const box = (a) => "- [ ] " + oneLine(a).replace(/^-\s*\[[ xX]\]\s*/, "")

export function buildBody({ dept, sprint = null, goal = "", outcome = "", why = "", scope = "", acceptance = [], evidence = "", toolkit = [], kunBlockLine = "", root = KUN_ROOT } = {}) {
  const n = deptNames(dept, root)
  const head = "**" + n.en + (n.ar ? " · " + n.ar : "") + "**"
  const num = sprint && typeof sprint === "object" ? sprint.number : sprint
  const meta = [num != null && num !== "" ? "Sprint " + num : null, goal ? oneLine(goal) : null].filter(Boolean).join(" · ")
  const parts = [head + (meta ? " — " + meta : "")]
  const sec = (name, v) => {
    const t = text(v)
    if (t) parts.push("## " + name + "\n" + t)
  }
  sec("Outcome", outcome)
  sec("Why now", why)
  sec("Scope", scope)
  const acc = (Array.isArray(acceptance) ? acceptance : [acceptance]).filter((a) => oneLine(a))
  if (acc.length) parts.push("## Acceptance\n" + acc.map(box).join("\n"))
  sec("Evidence", evidence)
  const tk = toolkitBlock(toolkit)
  if (tk) parts.push(tk)
  if (kunBlockLine) parts.push(String(kunBlockLine).trim())
  return parts.join("\n\n")
}

// ── self-test ──────────────────────────────────────────────────────────────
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
  const eq = (a, b) => ok(JSON.stringify(a) === JSON.stringify(b), "expected " + JSON.stringify(b) + " got " + JSON.stringify(a))
  const items = [
    { id: "sales.repo.twenty", kind: "repo", title: "Twenty CRM", url: "https://github.com/twentyhq/twenty", why: "The CRM we run." },
    { id: "sales.keyword.funnel", kind: "keyword", title: "funnel", keyword: "funnel", why: "Turns a reply into a payer --> safely." },
  ]
  t("department names come from the pack", () => eq(deptNames("sales"), { en: "Sales", ar: "المبيعات", known: true }))
  t("an unknown department falls back to its capitalised key", () => eq(deptNames("nope-dept"), { en: "Nope-dept", ar: "", known: false }))
  t("titleFor prefixes once, case-insensitively", () => {
    eq(titleFor("sales", "Send wave 1"), "Sales: Send wave 1")
    eq(titleFor("sales", titleFor("sales", "Send wave 1")), "Sales: Send wave 1")
    eq(titleFor("sales", "sales: send wave 1"), "sales: send wave 1")
  })
  t("toolkitBlock: visible list, one-line hidden JSON, no raw -->", () => {
    const b = toolkitBlock(items)
    ok(b.startsWith("## Toolkit\n- **Twenty CRM** (repo) — https://github.com/twentyhq/twenty — The CRM we run.\n- **funnel** (keyword) — "), b)
    const hidden = b.split("\n").filter((l) => l.startsWith("<!-- kun-toolkit:"))
    eq(hidden.length, 1)
    ok(!/-->.+-->/.test(hidden[0]) && hidden[0].endsWith(" -->") && hidden[0].indexOf("-->") === hidden[0].length - 3, hidden[0])
    eq(parseToolkit(b), items)
    eq(toolkitBlock([]), "")
  })
  t("parseToolkit: absent and broken give []", () => {
    eq(parseToolkit("no block"), [])
    eq(parseToolkit("<!-- kun-toolkit: {oops -->"), [])
  })
  t("buildBody: the standard, in order, kun block last", () => {
    const b = buildBody({ dept: "sales", sprint: { number: 3 }, goal: "Hogwarts: schools that pay", outcome: "Ten schools get wave 1.", why: "Moves the paying-schools metric.", scope: "In: ten schools. Out: pricing changes.", acceptance: ["Ten messages sent", "- [ ] Replies logged"], evidence: "CRM activity ids.", toolkit: items, kunBlockLine: "<!-- kun: task=a; weight=2 -->" })
    const heads = b.split("\n").filter((l) => /^## /.test(l))
    eq(heads, ["## Outcome", "## Why now", "## Scope", "## Acceptance", "## Evidence", "## Toolkit"])
    ok(b.startsWith("**Sales · المبيعات** — Sprint 3 · Hogwarts: schools that pay\n\n## Outcome\n"), b.split("\n")[0])
    ok(b.includes("- [ ] Ten messages sent\n- [ ] Replies logged"), b)
    ok(b.endsWith("<!-- kun: task=a; weight=2 -->"), "kun block is the last line")
  })
  t("buildBody: empty optional sections are left out; Acceptance stays", () => {
    const b = buildBody({ dept: "tech", outcome: "Fixed.", acceptance: ["Done"] })
    eq(b.split("\n").filter((l) => /^## /.test(l)), ["## Outcome", "## Acceptance"])
    ok(b.startsWith("**Technology · "), b)
  })
  console.log("body: " + pass + " passed, " + fails.length + " failed")
  return fails.length === 0
}
if (process.argv[1] && path.resolve(process.argv[1]) === SELF && process.argv.includes("--test")) process.exit(runTests() ? 0 : 1)
