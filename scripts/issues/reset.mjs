#!/usr/bin/env node
// reset.mjs — the org-wide issue reset and its weekly check (databayt/kun#371, under kun#214).
//
// Issues are the evidence base: the Machine app's Issues tab shows each department and
// sub-department the open issues carrying its dept:/sub: labels. This script keeps that ledger
// honest in four steps:
//
//   node scripts/issues/reset.mjs snapshot [--out DIR]   every open issue of the org — body, labels,
//        comments, timeline commit/cross references — to DIR/<repo>.json (the only copy kept of an
//        issue that is later deleted)
//   node scripts/issues/reset.mjs evidence [--out DIR]   adds commit references found in the local
//        clones (~/<repo>, git log --all) and writes DIR/evidence.tsv, one row per issue
//   node scripts/issues/reset.mjs apply --verdicts FILE.jsonl [--out DIR] [--dry-run]
//        applies one verdict per issue: keep (relabel) · done (close completed) · merge (close as
//        duplicate of `into`) · reject (close not planned, reason shown to the reporter) ·
//        obsolete (delete). The guardrails below are enforced here, whatever the verdict says.
//   node scripts/issues/reset.mjs check [--json] [--file] queue health: open issues missing a
//        priority, dept or required sub, legacy labels, stale 30d, duplicate titles. --file files
//        it as this week's one `standing` hygiene issue (ensure.mjs, keyed by ISO week); it never
//        relabels or closes anything itself. Weekly: launchd/com.databayt.issue-hygiene.plist
//   node scripts/issues/reset.mjs --test                 offline self-test of the pure parts
//
// Guardrails (pure, see guard()): an issue any commit references is never deleted — it closes
// instead, so `Refs #N` links and ledger points stay valid; standing, job-health, P0 and
// challenge issues are only relabelled; a team `report` is closed with its reason, never deleted
// unless the verdict says junk.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { subdepartments } from "./depts.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const ORG = "databayt"
const loadTaxonomy = () => JSON.parse(fs.readFileSync(path.join(ROOT, ".claude", "issues.json"), "utf8"))
const today = () => new Date().toISOString().slice(0, 10)

function gh(args, input) {
  const r = spawnSync("gh", args, { encoding: "utf8", timeout: 120000, maxBuffer: 1 << 28, input })
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(" ")}: ${(r.stderr || r.stdout || "").trim().slice(0, 400)}`)
  return r.stdout
}

// ---------- pure parts ----------

// Every `repo#N` / `databayt/repo#N` / bare `#N` (meaning `home`) in a text.
export function refsIn(text, home) {
  const out = new Set()
  const s = String(text || "")
  for (const m of s.matchAll(/(?:databayt\/)?([A-Za-z0-9_.-]+)#(\d+)/g)) out.add(`${m[1]}#${m[2]}`)
  for (const m of s.matchAll(/(?<![\w/.-])#(\d+)/g)) out.add(`${home}#${m[1]}`)
  return [...out]
}

// The final action for one verdict after the guardrails. Returns {action, why} where action is
// keep | close-completed | close-duplicate | close-not-planned | delete.
export function guard(issue, verdict) {
  const labels = new Set(issue.labels || [])
  const protectedIssue = labels.has("standing") || labels.has("job-health") || labels.has("P0") || labels.has("challenge")
  const v = verdict.verdict
  if (v === "keep") return { action: "keep" }
  if (protectedIssue && v !== "done") return { action: "keep", why: "protected label (standing/job-health/P0/challenge)" }
  if (v === "done") return { action: "close-completed" }
  if (v === "merge") return verdict.into ? { action: "close-duplicate" } : { action: "keep", why: "merge without a survivor" }
  if (v === "reject") return { action: "close-not-planned" }
  if (v === "obsolete") {
    if ((issue.commits || 0) > 0) return { action: "close-not-planned", why: "commits reference it: evidence is never deleted" }
    if (labels.has("report") && !verdict.junk) return { action: "close-not-planned", why: "a report: the reporter sees the reason" }
    return { action: "delete" }
  }
  return { action: "keep", why: `unknown verdict ${v}` }
}

// Label edits for a kept issue: add what the verdict names, drop legacy and conflicting ones so
// exactly one P*, type:*, dept:*, sub:* remains.
export function labelEdits(current, wanted, tax) {
  const cur = new Set(current)
  const add = new Set((wanted.add || []).filter((l) => !cur.has(l)))
  const remove = new Set((wanted.remove || []).filter((l) => cur.has(l)))
  for (const l of cur) if (tax.legacy[l] !== undefined) remove.add(l)
  for (const l of cur) if (/^(area: |area:|scope:|status\/)/.test(l)) remove.add(l)
  const groups = [(l) => tax.priority.labels.includes(l), (l) => l.startsWith(tax.type.prefix), (l) => l.startsWith(tax.dept.prefix), (l) => l.startsWith(tax.sub.prefix)]
  for (const inGroup of groups) {
    const incoming = [...add].filter(inGroup)
    if (incoming.length) for (const l of cur) if (inGroup(l) && !incoming.includes(l)) remove.add(l)
  }
  return { add: [...add], remove: [...remove].filter((l) => !add.has(l)) }
}

// Queue-health findings for one repo's open issues (labels as names).
export function findings(issues, tax, subs, now = Date.now()) {
  const subsOf = {}
  for (const [s, v] of Object.entries(subs)) (subsOf[v.parent] ??= []).push(s)
  const out = []
  const seen = new Map()
  for (const i of issues) {
    const L = i.labels
    const dept = L.find((l) => l.startsWith(tax.dept.prefix))?.slice(tax.dept.prefix.length)
    if (!L.some((l) => tax.priority.labels.includes(l))) out.push({ n: i.number, kind: "no-priority" })
    if (!dept) out.push({ n: i.number, kind: "no-dept" })
    else if (subsOf[dept]?.length && !L.some((l) => l.startsWith(tax.sub.prefix))) out.push({ n: i.number, kind: "no-sub" })
    for (const l of L) if (tax.legacy[l] !== undefined) out.push({ n: i.number, kind: "legacy", label: l })
    if (i.updatedAt && now - Date.parse(i.updatedAt) > 30 * 864e5) out.push({ n: i.number, kind: "stale" })
    // Letters and digits of every script (Arabic titles are titles too); an empty key is never a duplicate.
    const key = i.title.toLowerCase().replace(/^[a-z ]+:\s*/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    if (key && seen.has(key)) out.push({ n: i.number, kind: "duplicate", of: seen.get(key) })
    else if (key) seen.set(key, i.number)
  }
  return out
}

// ---------- snapshot ----------

const Q = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){issues(states:OPEN,first:50,after:$after){pageInfo{hasNextPage endCursor}nodes{number title body createdAt updatedAt url author{login} labels(first:30){nodes{name}} assignees(first:5){nodes{login}} comments(first:60){nodes{author{login} createdAt body}} timelineItems(first:60,itemTypes:[REFERENCED_EVENT,CROSS_REFERENCED_EVENT,CLOSED_EVENT,CONNECTED_EVENT]){nodes{__typename ... on ReferencedEvent{commit{oid messageHeadline} commitRepository{name}} ... on CrossReferencedEvent{source{__typename ... on Issue{number repository{name} state} ... on PullRequest{number repository{name} state}}}}} subIssues(first:30){nodes{number state repository{name}}} parent{number repository{name}}}}}}`

function openRepos() {
  const all = JSON.parse(gh(["search", "issues", "--owner", ORG, "--state", "open", "--limit", "1000", "--json", "repository"]))
  return [...new Set(all.map((i) => i.repository.name))].sort()
}

function snapshot(out) {
  fs.mkdirSync(out, { recursive: true })
  let total = 0
  for (const repo of openRepos()) {
    const issues = []
    let after = null
    for (;;) {
      const args = ["api", "graphql", "-f", `query=${Q}`, "-F", `owner=${ORG}`, "-F", `name=${repo}`]
      if (after) args.push("-F", `after=${after}`)
      const page = JSON.parse(gh(args)).data.repository.issues
      for (const n of page.nodes) {
        issues.push({
          repo, number: n.number, title: n.title, body: n.body, url: n.url, createdAt: n.createdAt, updatedAt: n.updatedAt,
          author: n.author?.login ?? null,
          labels: n.labels.nodes.map((l) => l.name),
          assignees: n.assignees.nodes.map((a) => a.login),
          comments: n.comments.nodes.map((c) => ({ author: c.author?.login ?? null, at: c.createdAt, body: c.body })),
          timeline: n.timelineItems.nodes.map((t) => t.__typename === "ReferencedEvent"
            ? { type: "commit", repo: t.commitRepository?.name, oid: t.commit?.oid, headline: t.commit?.messageHeadline }
            : t.__typename === "CrossReferencedEvent" && t.source?.repository
              ? { type: t.source.__typename, repo: t.source.repository.name, number: t.source.number, state: t.source.state }
              : { type: t.__typename }),
          subIssues: (n.subIssues?.nodes || []).map((s) => ({ repo: s.repository.name, number: s.number, state: s.state })),
          parent: n.parent ? `${n.parent.repository.name}#${n.parent.number}` : null,
        })
      }
      if (!page.pageInfo.hasNextPage) break
      after = page.pageInfo.endCursor
    }
    fs.writeFileSync(path.join(out, `${repo}.json`), JSON.stringify(issues, null, 2))
    total += issues.length
    console.log(`${repo}: ${issues.length}`)
  }
  console.log(`snapshot: ${total} open issues → ${out}`)
}

// ---------- evidence ----------

function loadSnapshot(out) {
  return fs.readdirSync(out).filter((f) => f.endsWith(".json")).flatMap((f) => JSON.parse(fs.readFileSync(path.join(out, f), "utf8")))
}

function evidence(out) {
  const issues = loadSnapshot(out)
  const repos = [...new Set(issues.map((i) => i.repo))]
  const local = new Map() // "repo#n" -> Set(sha)
  const clones = fs.readdirSync(os.homedir()).filter((d) => fs.existsSync(path.join(os.homedir(), d, ".git")))
  for (const repo of clones) {
    const r = spawnSync("git", ["-C", path.join(os.homedir(), repo), "log", "--all", "--since=2025-06-01", "--format=%h%x1f%B%x1e"], { encoding: "utf8", maxBuffer: 1 << 28 })
    if (r.status !== 0) continue
    for (const rec of r.stdout.split("\x1e")) {
      const [sha, msg] = rec.trim().split("\x1f")
      if (!sha || !msg) continue
      for (const ref of refsIn(msg, repo)) {
        if (!local.has(ref)) local.set(ref, new Set())
        local.get(ref).add(`${repo}@${sha}`)
      }
    }
  }
  const rows = [["repo", "number", "created", "updated", "commits", "xrefs", "comments", "subs_open", "parent", "labels", "title"].join("\t")]
  for (const i of issues) {
    const key = `${i.repo}#${i.number}`
    const shas = new Set([...(local.get(key) || [])])
    for (const t of i.timeline) if (t.type === "commit" && t.oid) shas.add(`${t.repo}@${t.oid.slice(0, 7)}`)
    i.commits = shas.size
    i.commitList = [...shas].slice(0, 8)
    const xrefs = i.timeline.filter((t) => t.type === "Issue" || t.type === "PullRequest").map((t) => `${t.repo}#${t.number}`)
    rows.push([i.repo, i.number, i.createdAt.slice(0, 10), i.updatedAt.slice(0, 10), [...shas].slice(0, 4).join(" ") || "0", xrefs.slice(0, 6).join(" "), i.comments.length,
      i.subIssues.filter((s) => s.state === "OPEN").length, i.parent || "", i.labels.join(","), i.title.replace(/\t/g, " ")].join("\t"))
  }
  fs.writeFileSync(path.join(out, "evidence.tsv"), rows.join("\n") + "\n")
  fs.writeFileSync(path.join(out, "commits.json"), JSON.stringify(Object.fromEntries(issues.map((i) => [`${i.repo}#${i.number}`, i.commitList])), null, 1))
  console.log(`evidence: ${issues.length} rows, ${issues.filter((i) => i.commits).length} with commit references → ${out}/evidence.tsv`)
}

// ---------- apply ----------

function apply(out, file, dry) {
  const tax = loadTaxonomy()
  const issues = new Map(loadSnapshot(out).map((i) => [`${i.repo}#${i.number}`, i]))
  const commits = JSON.parse(fs.readFileSync(path.join(out, "commits.json"), "utf8"))
  const verdicts = fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l))
  const log = fs.openSync(path.join(out, dry ? "plan.log" : "applied.log"), "a")
  const say = (s) => { console.log(s); fs.writeSync(log, s + "\n") }
  const labelCache = new Map()
  const ensureLabel = (repo, name) => {
    if (!labelCache.has(repo)) labelCache.set(repo, new Set(JSON.parse(gh(["label", "list", "--repo", `${ORG}/${repo}`, "--limit", "500", "--json", "name"])).map((l) => l.name.toLowerCase())))
    const have = labelCache.get(repo)
    if (have.has(name.toLowerCase())) return
    const color = name.startsWith("rate:") ? tax.ledger.rate_color : name.startsWith("for:") ? tax.ledger.for_color : name.startsWith("sub:") ? tax.sub.color : "ededed"
    gh(["label", "create", name, "--repo", `${ORG}/${repo}`, "--color", color, "--force"])
    have.add(name.toLowerCase())
  }
  const order = { keep: 0, "close-completed": 1, "close-duplicate": 2, "close-not-planned": 3, delete: 4 }
  const plan = []
  for (const v of verdicts) {
    const key = `${v.repo}#${v.number}`
    const i = issues.get(key)
    if (!i) { say(`SKIP ${key}: not in snapshot`); continue }
    i.commits = (commits[key] || []).length
    plan.push({ v, i, g: guard(i, v) })
  }
  plan.sort((a, b) => order[a.g.action] - order[b.g.action])
  const counts = {}
  for (const { v, i, g } of plan) {
    const key = `${i.repo}#${i.number}`
    const R = ["--repo", `${ORG}/${i.repo}`]
    counts[g.action] = (counts[g.action] || 0) + 1
    const why = g.why ? ` [${g.why}]` : ""
    try {
      if (g.action === "keep" || g.action.startsWith("close")) {
        const e = labelEdits(i.labels, v, tax)
        if (e.add.length || e.remove.length) {
          say(`LABEL ${key} +${e.add.join(",")} -${e.remove.join(",")}`)
          if (!dry) {
            for (const l of e.add) ensureLabel(i.repo, l)
            gh(["issue", "edit", String(i.number), ...R, ...e.add.flatMap((l) => ["--add-label", l]), ...e.remove.flatMap((l) => ["--remove-label", l])])
          }
        }
      }
      if (g.action === "close-completed") {
        const ev = (commits[key] || []).slice(0, 4).join(", ")
        const c = `Closed in the ledger reset (kun#371): done. ${v.reason || ""}${ev ? ` Evidence: ${ev}.` : ""}`.trim()
        say(`DONE ${key}${why} — ${v.reason || ""}`)
        if (!dry) gh(["issue", "close", String(i.number), ...R, "--reason", "completed", "--comment", c])
      } else if (g.action === "close-duplicate") {
        say(`MERGE ${key} → ${v.into}${why}`)
        if (!dry) gh(["issue", "close", String(i.number), ...R, "--reason", "not planned", "--comment", `Duplicate of databayt/${v.into} (ledger reset, kun#371). ${v.reason || ""}`.trim()])
      } else if (g.action === "close-not-planned") {
        say(`REJECT ${key}${why} — ${v.reason || ""}`)
        if (!dry) gh(["issue", "close", String(i.number), ...R, "--reason", "not planned", "--comment", `Closed in the ledger reset (kun#371): ${v.reason || "no longer the plan."}`])
      } else if (g.action === "delete") {
        say(`DELETE ${key} — ${v.reason || ""} | ${i.title}`)
        if (!dry) gh(["issue", "delete", String(i.number), ...R, "--yes"])
      }
    } catch (err) {
      say(`ERROR ${key} ${g.action}: ${err.message}`)
    }
  }
  say(`${dry ? "PLAN" : "APPLIED"} ${JSON.stringify(counts)}`)
}

// ---------- check ----------

// The ISO week (2026-w50) a hygiene issue is keyed to, so a week files one issue at most.
export function isoWeek(d = new Date()) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const y = t.getUTCFullYear()
  return `${y}-w${String(Math.ceil(((t - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7)).padStart(2, "0")}`
}

// The body of the weekly hygiene issue: one table row per repo, then the issues to fix.
export function hygieneBody(report) {
  const kinds = ["no-priority", "no-dept", "no-sub", "legacy", "stale", "duplicate"]
  const rows = Object.entries(report).sort((a, b) => b[1].open - a[1].open).map(([repo, r]) => {
    const k = Object.fromEntries(kinds.map((x) => [x, r.findings.filter((f) => f.kind === x).length]))
    return `| ${repo} | ${r.open} | ${kinds.map((x) => k[x]).join(" | ")} |`
  })
  const fix = Object.entries(report).flatMap(([repo, r]) => r.findings.filter((f) => f.kind !== "stale").map((f) => `- [ ] ${repo}#${f.n} ${f.kind}${f.label ? ` (${f.label})` : ""}${f.of ? ` of #${f.of}` : ""}`))
  return [
    "Weekly issue hygiene (`node scripts/issues/reset.mjs check`, kun#371). Every open issue needs one priority, type, dept and — where the dept has lanes — a sub, so the Machine Issues tab routes it.",
    "", `| repo | open | ${kinds.join(" | ")} |`, `|---|---|${kinds.map(() => "---").join("|")}|`, ...rows,
    "", "## To fix", ...(fix.length ? fix.slice(0, 120) : ["- [x] nothing: the ledger is clean"]),
    fix.length > 120 ? `\n…and ${fix.length - 120} more (run the check locally).` : "",
  ].join("\n")
}

function check(json, file) {
  const tax = loadTaxonomy()
  const subs = subdepartments()
  const all = JSON.parse(gh(["search", "issues", "--owner", ORG, "--state", "open", "--limit", "1000", "--json", "number,title,labels,updatedAt,repository"]))
  const byRepo = {}
  for (const i of all) (byRepo[i.repository.name] ??= []).push({ number: i.number, title: i.title, updatedAt: i.updatedAt, labels: i.labels.map((l) => l.name) })
  const report = {}
  for (const [repo, list] of Object.entries(byRepo)) report[repo] = { open: list.length, findings: findings(list, tax, subs) }
  if (json) return console.log(JSON.stringify(report, null, 2))
  if (file) {
    const body = hygieneBody(report)
    const r = spawnSync("node", [path.join(ROOT, "scripts", "issues", "ensure.mjs"), "--repo", "kun", "--title", `Issue hygiene ${isoWeek()}`, "--type", "ops", "--dept", "quality", "--priority", "P2", "--standing", "--for", "abdout", "--key", `issue-hygiene-${isoWeek()}`, "--body-file", "-"], { encoding: "utf8", input: body })
    process.stdout.write(r.stdout); process.stderr.write(r.stderr)
    if (r.status !== 0) process.exit(1)
  }
  for (const [repo, r] of Object.entries(report).sort((a, b) => b[1].open - a[1].open)) {
    const k = {}
    for (const f of r.findings) k[f.kind] = (k[f.kind] || 0) + 1
    console.log(`${repo.padEnd(14)} open ${String(r.open).padStart(4)}  ${Object.entries(k).map(([a, b]) => `${a} ${b}`).join(" · ") || "clean"}`)
  }
}

// ---------- self-test ----------

function selfTest() {
  const assert = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1) } }
  const tax = loadTaxonomy()
  assert(refsIn("fix: x\n\nRefs #12, databayt/hogwarts#3 and machine#7", "kun").join() === "hogwarts#3,machine#7,kun#12", "refsIn")
  assert(guard({ labels: [], commits: 2 }, { verdict: "obsolete" }).action === "close-not-planned", "commits block delete")
  assert(guard({ labels: [], commits: 0 }, { verdict: "obsolete" }).action === "delete", "obsolete deletes")
  assert(guard({ labels: ["report"], commits: 0 }, { verdict: "obsolete" }).action === "close-not-planned", "report closes")
  assert(guard({ labels: ["report"], commits: 0 }, { verdict: "obsolete", junk: true }).action === "delete", "junk report deletes")
  assert(guard({ labels: ["standing"], commits: 0 }, { verdict: "obsolete" }).action === "keep", "standing protected")
  assert(guard({ labels: [] }, { verdict: "merge" }).action === "keep", "merge needs into")
  const e = labelEdits(["P2", "priority/p1", "dept:tech", "area: workflow"], { add: ["P1", "dept:sales", "sub:leads"] }, tax)
  assert(e.add.join() === "P1,dept:sales,sub:leads", "add " + e.add)
  assert(["P2", "priority/p1", "dept:tech", "area: workflow"].every((l) => e.remove.includes(l)), "remove " + e.remove)
  const f = findings([{ number: 1, title: "Sales: Do X", labels: ["dept:sales"] }, { number: 2, title: "do x", labels: ["P1", "dept:sales", "sub:leads"] }], tax, { leads: { parent: "sales" } }, Date.now())
  assert(f.some((x) => x.kind === "no-sub" && x.n === 1) && f.some((x) => x.kind === "duplicate" && x.n === 2), "findings " + JSON.stringify(f))
  assert(isoWeek(new Date("2026-12-11T10:00:00Z")) === "2026-w50" && isoWeek(new Date("2027-01-01T00:00:00Z")) === "2026-w53", "isoWeek")
  const hb = hygieneBody({ kun: { open: 3, findings: [{ n: 1, kind: "no-sub" }, { n: 2, kind: "stale" }] } })
  assert(hb.includes("| kun | 3 | 0 | 0 | 1 | 0 | 1 | 0 |") && hb.includes("- [ ] kun#1 no-sub") && !hb.includes("kun#2"), "hygieneBody " + hb)
  const ar = findings([{ number: 3, title: "لا استطيع الدخول", labels: [] }, { number: 4, title: "اريد تعيين مشرف", labels: [] }], tax, {}, Date.now())
  assert(!ar.some((x) => x.kind === "duplicate"), "arabic titles are not duplicates")
  console.log("reset.mjs self-test: ok")
}

// ---------- cli ----------

const argv = process.argv.slice(2)
const opt = (n) => { const k = argv.indexOf(n); return k >= 0 ? argv[k + 1] : undefined }
const OUT = opt("--out") || path.join(ROOT, ".cache", "issue-reset", today())
if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = argv[0]
  if (cmd === "--test") selfTest()
  else if (cmd === "snapshot") snapshot(OUT)
  else if (cmd === "evidence") evidence(OUT)
  else if (cmd === "apply") apply(OUT, opt("--verdicts") || path.join(OUT, "verdicts.jsonl"), argv.includes("--dry-run"))
  else if (cmd === "check") check(argv.includes("--json"), argv.includes("--file"))
  else { console.error("usage: reset.mjs snapshot|evidence|apply|check|--test"); process.exit(1) }
}
