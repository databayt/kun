#!/usr/bin/env node
// labels.mjs — make every active databayt repo carry the one taxonomy (databayt/kun#214).
//
//   node scripts/issues/labels.mjs sync [--repo <r>] [--days 30] [--apply] [--json]
//
// DRY RUN by default: it prints, per active repo (pushed within --days), the canonical labels it
// would create (P0..P3, type:*, dept:*, accepted, challenge, status:review, status:in-progress,
// rated-late, standing — all from .claude/issues.json) and the legacy labels on OPEN issues it would
// relabel through issues.json -> legacy. With --apply it creates the missing labels, then adds
// the canonical label to each such issue and removes the legacy one. It never deletes a label
// from a repo, never closes or comments. rate:<n> / for:<login> labels stay lazy (ensure.mjs
// creates them with the issue).
//
//   node scripts/issues/labels.mjs --test    offline self-test of the pure parts
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { subdepartments } from "./depts.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const ORG = "databayt"
export const loadTaxonomy = (root = ROOT) => JSON.parse(fs.readFileSync(path.join(root, ".claude", "issues.json"), "utf8"))

// [{name, color, description}] — every canonical label that is not lazy.
export function canonicalLabels(tax, subs = subdepartments()) {
  const out = []
  for (const p of tax.priority.labels) out.push({ name: p, color: tax.priority.colors[p] ?? "ededed", description: tax.priority.meaning?.[p] ?? "priority" })
  for (const v of tax.type.values) out.push({ name: tax.type.prefix + v, color: tax.type.color, description: "type" })
  for (const v of tax.dept.values) out.push({ name: tax.dept.prefix + v, color: tax.dept.color, description: "department" })
  for (const [v, s] of Object.entries(subs)) out.push({ name: (tax.sub?.prefix ?? "sub:") + v, color: tax.sub?.color ?? "5319e7", description: `sub-department of ${s.parent}` })
  const lg = tax.ledger
  out.push({ name: lg.accepted, color: "0e8a16", description: "accepted by a department lead or the accept loop" })
  out.push({ name: lg.challenge, color: "b60205", description: "holds an accepted issue out of the ledger until resolved" })
  for (const s of lg.status) out.push({ name: s, color: "c5def5", description: "work status" })
  out.push({ name: lg.standing ?? "standing", color: lg.standing_color ?? "bfd4f2", description: lg.standing_description ?? "A recurring review: a rhythm, not priced work" })
  out.push({ name: lg.rated_late, color: "ededed", description: "rate label added after the work started" })
  return out
}

// Labels to create in a repo with the names it already has (case-insensitive, as GitHub is).
export function missingLabels(have, tax) {
  const h = new Set(have.map((n) => n.toLowerCase()))
  return canonicalLabels(tax).filter((l) => !h.has(l.name.toLowerCase()))
}

// Relabel plan for open issues: [{number, from, to, hasTo}]
export function relabelPlan(issues, tax) {
  const out = []
  for (const i of issues) {
    const names = (i.labels || []).map((l) => (typeof l === "string" ? l : l.name))
    for (const n of names) {
      const to = tax.legacy[n]
      if (to) out.push({ number: i.number, from: n, to, hasTo: names.includes(to) })
    }
  }
  return out
}

function gh(args) {
  const r = spawnSync("gh", args, { encoding: "utf8", timeout: 60000, maxBuffer: 1 << 26 })
  if (r.error || r.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")}: ${String(r.stderr || r.error?.message || "failed").trim().split("\n")[0]}`)
  return r.stdout
}

function activeRepos(days, only) {
  if (only) return [only.replace(/^databayt\//, "")]
  const cut = Date.now() - days * 86400e3
  return JSON.parse(gh(["repo", "list", ORG, "--json", "name,pushedAt", "--limit", "200", "--no-archived"]))
    .filter((r) => Date.parse(r.pushedAt) >= cut)
    .map((r) => r.name)
    .sort()
}

function sync(opts) {
  const tax = loadTaxonomy()
  const rows = []
  for (const repo of activeRepos(opts.days, opts.repo)) {
    const row = { repo, create: [], relabel: [], errors: [] }
    try {
      const have = JSON.parse(gh(["label", "list", "--repo", `${ORG}/${repo}`, "--limit", "500", "--json", "name"])).map((l) => l.name)
      row.create = missingLabels(have, tax)
      const issues = JSON.parse(gh(["issue", "list", "--repo", `${ORG}/${repo}`, "--state", "open", "--limit", "500", "--json", "number,labels"]))
      row.relabel = relabelPlan(issues, tax)
      if (opts.apply) {
        for (const l of row.create) {
          try {
            gh(["label", "create", l.name, "--repo", `${ORG}/${repo}`, "--color", l.color, "--description", l.description])
          } catch (e) {
            row.errors.push(e.message)
          }
        }
        // a legacy label whose canonical target could not be created stays where it is
        const failed = new Set(row.errors.join("\n").split("\n"))
        for (const r of row.relabel) {
          try {
            gh(["issue", "edit", String(r.number), "--repo", `${ORG}/${repo}`, ...(r.hasTo ? [] : ["--add-label", r.to]), "--remove-label", r.from])
          } catch (e) {
            if (!failed.has(e.message)) row.errors.push(e.message)
          }
        }
      }
    } catch (e) {
      row.errors.push(e.message)
    }
    rows.push(row)
  }
  return rows
}

function selfTest() {
  const tax = loadTaxonomy()
  const ok = (c, m) => {
    if (!c) {
      console.error("FAIL " + m)
      process.exit(1)
    }
  }
  const all = canonicalLabels(tax)
  const names = all.map((l) => l.name)
  ok(["P0", "P3", "type:bug", "dept:rnd", "accepted", "challenge", "status:review", "status:in-progress", "rated-late", "standing", "sub:voiceover"].every((n) => names.includes(n)), "canonical set")
  ok(new Set(names).size === names.length, "no duplicates")
  ok(missingLabels(["p1", "Accepted", "bug"], tax).every((l) => l.name !== "P1" && l.name !== "accepted") && missingLabels([], tax).length === all.length, "missing is case-insensitive")
  const plan = relabelPlan([{ number: 1, labels: [{ name: "priority/p1" }, { name: "P1" }, { name: "type/feat" }] }, { number: 2, labels: ["enhancement", "documentation"] }, { number: 3, labels: ["P2"] }], tax)
  ok(plan.length === 4 && plan[0].hasTo === true && plan[1].to === "type:feature" && plan[1].hasTo === false && !plan.some((p) => p.number === 3), "relabel plan " + JSON.stringify(plan))
  console.log("labels.mjs: ok")
}

const argv = process.argv.slice(2)
if (argv[0] === "--test") selfTest()
else if (argv[0] === "sync") {
  const flag = (n, d = null) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d)
  const opts = { repo: flag("repo"), days: Number(flag("days", 30)), apply: argv.includes("--apply") }
  const rows = sync(opts)
  if (argv.includes("--json")) console.log(JSON.stringify({ apply: opts.apply, repos: rows }, null, 1))
  else {
    console.log(`labels sync — ${opts.apply ? "APPLIED" : "dry run (add --apply to write)"} — ${rows.length} repo(s)`)
    console.log(`${"repo".padEnd(22)} ${"create".padStart(6)} ${"relabel".padStart(8)}`)
    let c = 0
    let r = 0
    for (const row of rows) {
      c += row.create.length
      r += row.relabel.length
      console.log(`${row.repo.padEnd(22)} ${String(row.create.length).padStart(6)} ${String(row.relabel.length).padStart(8)}${row.errors.length ? "  ERR " + row.errors[0] : ""}`)
    }
    console.log(`${"TOTAL".padEnd(22)} ${String(c).padStart(6)} ${String(r).padStart(8)}`)
    const sample = rows.flatMap((x) => x.relabel.slice(0, 2).map((y) => `${x.repo}#${y.number} ${y.from} -> ${y.to}${y.hasTo ? " (already has it)" : ""}`)).slice(0, 8)
    if (sample.length) console.log("\nexamples:\n  " + sample.join("\n  "))
  }
} else if (import.meta.url === `file://${process.argv[1]}`) {
  console.error("usage: labels.mjs sync [--repo r] [--days 30] [--apply] [--json] | labels.mjs --test")
  process.exit(1)
}
