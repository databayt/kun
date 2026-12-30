#!/usr/bin/env node
// ensure.mjs — find or create one ledger-ready issue (databayt/kun#214).
//
// Every issue is born ready for the ledger: a priority, a type, a department, a rate and a
// contributor, plus the kun block that names it. Work that never touched an issue did not
// happen, so every writer — skills, scripts, the support loop, a person at the keyboard — goes
// through here instead of a bare `gh issue create`.
//
//   node scripts/issues/ensure.mjs --repo kun --title "Fix the login redirect" \
//        [--type bug] [--dept tech|<sub>] [--priority P1] [--rate 2] [--for aseel] \
//        [--standing] [--key login-redirect] [--parent databayt/hogwarts#40] [--body "..." | --body-file f|-] \
//        [--label extra] [--assignee <github login>] [--json] [--dry-run]
//        [--scope a,b --check "cmd" --test-file <path>]   the free pool picks it up by itself (kun#427)
//
// --scope / --check / --test-file (repeatable) go together: the files that may change, the command that proves it, and the
// test that fails today, read from this checkout and carried in the issue. The issue gets the `pool` label; the rules are
// .claude/scripts/dispatch/pool.mjs and an issue they refuse is not created.
// --guard refuses a title or body that must not be public (lib/public-guard.mjs) before anything is sent. The Kun app passes
// it for the tasks of a meeting's note, whose words nobody wrote for GitHub.
// --standing files a recurring review: the `standing` label and NO rate label (it never scores;
// --rate with --standing is an error).
// --key makes it idempotent: an issue whose kun block carries task=<key> is returned instead
// of a new one (open or closed). Without --key a key is derived from repo + title.
// --for is the kun login (departments/team.json) who does the work; default: the person whose
// GitHub login runs gh, else $KUN_LOGIN. The rate comes from --rate, else the type's default in
// .claude/issues.json. --dept takes one of the eight or a sub-department (scripts/issues/depts.mjs):
// a sub stamps dept:<parent> plus sub:<name>. Prints the issue URL (or JSON with --json). Exit 1 on any failure.
//
//   node scripts/issues/ensure.mjs --test     offline self-test of the pure parts
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { buildBody as taskBlock, testBlock } from "../../.claude/scripts/dispatch/lib.mjs"
import { LABEL as POOL_LABEL, loadPool, refuseWork } from "../../.claude/scripts/dispatch/pool.mjs"
import { refusePublic } from "../../.claude/scripts/lib/public-guard.mjs"
import { buildBody } from "./body.mjs"
import { resolveDept, subdepartments } from "./depts.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const ORG = "databayt"

export function loadTaxonomy(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, ".claude", "issues.json"), "utf8"))
}
export function loadTeam(root = ROOT) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, "departments", "team.json"), "utf8"))
  } catch {
    return { people: [] }
  }
}

export const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "task"

// kun login for a GitHub login, via team.json people[].github (case-insensitive).
export function kunLoginFor(github, team) {
  if (!github) return null
  const g = String(github).toLowerCase()
  const p = (team.people ?? []).find((x) => String(x.github ?? "").toLowerCase() === g || (!x.github && x.login === g))
  return p ? p.login : null
}

// The labels and body an issue is born with. Pure: no network.
export function plan(opts, tax, team, subs = subdepartments()) {
  const errors = []
  const repo = String(opts.repo ?? "").replace(/^databayt\//, "")
  if (!/^[A-Za-z0-9_.-]+$/.test(repo)) errors.push("--repo is required (a databayt repo name)")
  const title = String(opts.title ?? "").trim()
  if (!title) errors.push("--title is required")
  const type = opts.type ?? tax.type.default
  if (!tax.type.values.includes(type)) errors.push(`--type must be one of ${tax.type.values.join(", ")}`)
  const where = resolveDept(opts.dept ?? tax.dept.default, tax.dept.values, subs)
  if (!where) errors.push(`--dept must be one of ${tax.dept.values.join(", ")} or a sub-department (${Object.keys(subs).join(", ")})`)
  const dept = where?.dept
  // A sub routes the issue to one lane of the Machine Issues tab (kun#371). Tech picks its sub
  // from the repo (issues.json sub.default_by_repo); any other department without one is warned.
  const sub = where?.sub ?? (dept === "tech" ? (tax.sub?.default_by_repo?.[repo] ?? tax.sub?.default_by_repo?.["*"]) : undefined)
  const warnings = []
  const lanes = Object.entries(subs).filter(([, v]) => v.parent === dept).map(([k]) => k)
  if (dept && !sub && lanes.length) warnings.push(`no sub-department: pass --dept <sub> (${lanes.join(", ")}) so the issue reaches its lane`)
  const priority = opts.priority ?? tax.priority.default
  if (!tax.priority.labels.includes(priority)) errors.push(`--priority must be one of ${tax.priority.labels.join(", ")}`)
  const standing = !!opts.standing
  if (standing && opts.rate != null) errors.push("--rate cannot be combined with --standing: a standing review is never priced")
  const rate = standing ? null : opts.rate != null ? Number(opts.rate) : tax.ledger.rate_default_by_type[type] ?? 1
  if (!standing && (!(rate > 0) || !Number.isFinite(rate))) errors.push("--rate must be a positive number")
  const who = opts.for ?? null
  const logins = new Set((team.people ?? []).map((p) => p.login))
  if (!who) errors.push("no contributor: pass --for <kun login> (departments/team.json), or set github on your team.json entry")
  else if (logins.size && !logins.has(who)) errors.push(`--for ${who} is not a login in departments/team.json`)
  const key = opts.key ? slug(opts.key) : slug(repo + "-" + title)
  if (opts.parent && !/^(?:databayt\/)?[A-Za-z0-9_.-]+#\d+$/.test(opts.parent)) errors.push("--parent must look like databayt/<repo>#<n>")
  const pooled = opts.scope || opts.check || opts.tests?.length
  if (pooled) {
    const why = refuseWork({ repo, scope: opts.scope, check: opts.check, tests: opts.tests }, opts.pool ?? loadPool())
      || refusePublic({ title, body: [opts.body, ...(opts.tests ?? []).map((t) => t.text)].join("\n") })
    if (why) errors.push("the pool would refuse this: " + why)
    if (/\n/.test(`${opts.scope}${opts.check}`)) errors.push("--scope and --check are one line each")
  }
  if (opts.guard) {
    const why = refusePublic({ title, body: String(opts.body ?? "") })
    if (why) errors.push("this must not be public: " + why)
  }
  if (errors.length) return { errors }

  const labels = [
    priority,
    tax.type.prefix + type,
    tax.dept.prefix + dept,
    ...(sub ? [(tax.sub?.prefix ?? "sub:") + sub] : []),
    ...(standing ? [tax.ledger.standing ?? "standing"] : [tax.ledger.rate_prefix + rate]),
    tax.ledger.for_prefix + who,
    ...(opts.labels ?? []),
    ...(pooled ? [POOL_LABEL] : []),
  ]
  const fields = [`task=${key}`]
  if (opts.parent) fields.push(`parent=${opts.parent.replace(/^databayt\//, "")}`)
  const block = `<!-- kun: ${fields.join("; ")} -->`
  let body = String(opts.body ?? "").trim()
  if (!/^##\s/m.test(body) && !/- \[ \]/.test(body)) {
    // no sections at all: the one issue-body standard (body.mjs). The free text becomes the Outcome.
    const kb = /<!--\s*kun:[\s\S]*?-->/i.exec(body)
    const free = (kb ? body.replace(kb[0], "") : body).trim()
    body = buildBody({ dept, outcome: free || title, acceptance: [title], kunBlockLine: kb ? kb[0] : "" })
  } else if (!/^##\s*Acceptance/im.test(body) && !/- \[ \]/.test(body)) {
    body += (body ? "\n\n" : "") + "## Acceptance\n- [ ] " + title
  }
  // keep an existing kun block (sprint/produce write their own) and add task= to it
  if (/<!--\s*kun:/i.test(body)) {
    if (!/task=/.test(body)) body = body.replace(/<!--\s*kun:\s*/i, `<!-- kun: task=${key}; `)
  } else body += "\n\n" + block
  if (pooled) body = taskBlock(body + "\n\n" + opts.tests.map(testBlock).join("\n\n"), { scope: opts.scope, check: opts.check }).trim()
  const issueType = tax.type.issue_type[type] ?? tax.type.issue_type["*"]
  return { repo, title, labels, body, key, rate, who, issueType, assignee: opts.assignee ?? null, warnings }
}

export function labelColor(name, tax) {
  if (tax.priority.colors[name]) return tax.priority.colors[name]
  if (name.startsWith(tax.type.prefix)) return tax.type.color
  if (name.startsWith(tax.dept.prefix)) return tax.dept.color
  if (tax.sub && name.startsWith(tax.sub.prefix)) return tax.sub.color
  if (name === (tax.ledger.standing ?? "standing")) return tax.ledger.standing_color ?? "bfd4f2"
  if (name.startsWith(tax.ledger.rate_prefix)) return tax.ledger.rate_color
  if (name.startsWith(tax.ledger.for_prefix)) return tax.ledger.for_color
  return "ededed"
}

function gh(args, input) {
  const r = spawnSync("gh", args, { encoding: "utf8", input, timeout: 60000, maxBuffer: 16 * 1024 * 1024 })
  if (r.error || r.status !== 0) throw new Error("gh " + args.slice(0, 2).join(" ") + ": " + String(r.stderr || r.error?.message || "failed").trim().split("\n")[0])
  return r.stdout
}

function currentGithub() {
  try {
    return gh(["api", "user", "--jq", ".login"]).trim()
  } catch {
    return null
  }
}

/** The issue whose kun block names this key; an open one before a closed one. Pure. */
export function withKey(list, key) {
  const hits = list.filter((i) => new RegExp(`<!--\\s*kun:[^>]*\\btask=${key}(?:;|\\s|-->)`).test(i.body ?? ""))
  return hits.find((i) => i.state.toLowerCase() === "open") ?? hits[0] ?? null
}

// GitHub's search and its plain list both miss an issue for some seconds after it opens, so a retry opened a second one
// (machine#342, #344). This computer therefore keeps the number of each issue it opened, and reads that issue itself.
const FILED = process.env.KUN_ISSUE_KEYS || path.join(os.homedir(), ".claude", "state", "issue-keys")
const filedFile = (repo, key) => path.join(FILED, `${slug(repo)}--${key}`)

function remember(repo, key, n) {
  try {
    fs.mkdirSync(FILED, { recursive: true })
    fs.writeFileSync(filedFile(repo, key), String(n))
  } catch (e) {
    console.error("ensure: warning: the issue is open, but its number was not kept here: " + e.message)
  }
}

function recall(repo, key) {
  try {
    const n = Number(fs.readFileSync(filedFile(repo, key), "utf8"))
    return n ? withKey([JSON.parse(gh(["issue", "view", String(n), "--repo", `${ORG}/${repo}`, "--json", "number,url,state,body"]))], key) : null
  } catch {
    return null
  }
}

function findByKey(repo, key) {
  const here = recall(repo, key)
  if (here?.state.toLowerCase() === "open") return here
  return withKey(JSON.parse(gh(["issue", "list", "--repo", `${ORG}/${repo}`, "--state", "all", "--search", `"task=${key}" in:body`, "--json", "number,url,state,body", "--limit", "20"]) || "[]"), key) ?? here
}

function ensureLabels(repo, labels, tax) {
  const have = new Set(JSON.parse(gh(["label", "list", "--repo", `${ORG}/${repo}`, "--limit", "500", "--json", "name"]) || "[]").map((l) => l.name))
  for (const l of labels) if (!have.has(l)) gh(["label", "create", l, "--repo", `${ORG}/${repo}`, "--color", labelColor(l, tax)])
}

function setIssueType(repo, n, typeName) {
  try {
    gh(["api", "-X", "PATCH", `repos/${ORG}/${repo}/issues/${n}`, "-f", `type=${typeName}`])
  } catch {
    /* issue types are optional: an org without them still gets the labels */
  }
}

// --parent also links the issue as a native GitHub sub-issue of the parent (order epic, kun#249:
// steps are always sub-issues). Best effort: a failed link leaves the kun block's parent= field.
function linkParent(parent, repo, n) {
  const m = /^(?:databayt\/)?([A-Za-z0-9_.-]+)#(\d+)$/.exec(parent || "")
  if (!m) return
  try {
    const id = gh(["api", `repos/${ORG}/${repo}/issues/${n}`, "--jq", ".id"]).trim()
    gh(["api", "-X", "POST", `repos/${ORG}/${m[1]}/issues/${m[2]}/sub_issues`, "-F", `sub_issue_id=${id}`])
  } catch (e) {
    console.error("ensure: sub-issue link to " + parent + " failed: " + e.message)
  }
}

function parseArgs(argv) {
  const o = { labels: [], tests: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const v = () => argv[++i]
    if (a === "--repo") o.repo = v()
    else if (a === "--title") o.title = v()
    else if (a === "--type") o.type = v()
    else if (a === "--dept") o.dept = v()
    else if (a === "--priority") o.priority = v()?.toUpperCase()
    else if (a === "--rate") o.rate = v()
    else if (a === "--standing") o.standing = true
    else if (a === "--for") o.for = v()
    else if (a === "--key") o.key = v()
    else if (a === "--parent") o.parent = v()
    else if (a === "--body") o.body = v()
    else if (a === "--body-file") {
      const f = v()
      o.body = fs.readFileSync(f === "-" ? 0 : f, "utf8")
    } else if (a === "--scope") o.scope = v()
    else if (a === "--check") o.check = v()
    else if (a === "--test-file") {
      const f = v()
      o.tests.push({ file: f, text: fs.readFileSync(f, "utf8") })
    } else if (a === "--label") o.labels.push(v())
    else if (a === "--assignee") o.assignee = v()
    else if (a === "--guard") o.guard = true
    else if (a === "--json") o.json = true
    else if (a === "--dry-run") o.dryRun = true
    else if (a === "--test") o.test = true
    else throw new Error("unknown argument: " + a)
  }
  return o
}

function selfTest() {
  const tax = loadTaxonomy()
  const team = { people: [{ login: "abdout", github: "abdout" }, { login: "aseel", github: null }] }
  const ok = (c, m) => {
    if (!c) {
      console.error("FAIL " + m)
      process.exit(1)
    }
  }
  const p = plan({ repo: "kun", title: "Fix it", type: "bug", for: "aseel" }, tax, team)
  ok(!p.errors, "plan ok " + JSON.stringify(p.errors))
  ok(p.labels.includes("P2") && p.labels.includes("type:bug") && p.labels.includes("dept:tech") && p.labels.includes("rate:2") && p.labels.includes("for:aseel"), "labels " + p.labels)
  ok(/<!-- kun: task=kun-fix-it -->/.test(p.body) && /- \[ \] Fix it/.test(p.body), "body " + p.body)
  ok(p.issueType === "Bug", "issue type")
  ok(plan({ repo: "kun", title: "x" }, tax, team).errors.some((e) => /contributor/.test(e)), "needs a contributor")
  ok(plan({ repo: "kun", title: "x", for: "nobody" }, tax, team).errors.some((e) => /not a login/.test(e)), "unknown login")
  ok(plan({ repo: "kun", title: "x", for: "abdout", type: "feat" }, tax, team).errors.length === 1, "bad type")
  const s = plan({ repo: "kun", title: "y", for: "abdout", body: "<!-- kun: repos=kun; weight=5 -->", parent: "databayt/hogwarts#40" }, tax, team)
  ok(/<!-- kun: task=kun-y; repos=kun; weight=5 -->/.test(s.body), "existing block keeps fields " + s.body)
  ok(/^\*\*Technology · [^\n]*\*\*\n\n## Outcome\ny\n\n## Acceptance\n- \[ \] y\n\n<!-- kun: task=kun-y/.test(s.body), "sectionless body uses the standard " + s.body)
  const keep = plan({ repo: "kun", title: "k", for: "abdout", body: "## Scope\nhand written" }, tax, team)
  ok(/## Scope\nhand written\n\n## Acceptance\n- \[ \] k/.test(keep.body) && !/## Outcome/.test(keep.body), "a body with sections is kept " + keep.body)
  const subs = { content: { parent: "marketing" } }
  const c = plan({ repo: "kun", title: "z", for: "abdout", dept: "content" }, tax, team, subs)
  ok(c.labels.includes("dept:marketing") && c.labels.includes("sub:content"), "a sub stamps its parent " + c.labels)
  const bare = plan({ repo: "kun", title: "z", for: "abdout", dept: "marketing" }, tax, team, subs)
  ok(!bare.labels.some((l) => l.startsWith("sub:")) && bare.warnings.some((w) => /content/.test(w)), "a bare department is warned, not guessed")
  const techSubs = { desktop: { parent: "tech" }, web: { parent: "tech" }, infra: { parent: "tech" } }
  ok(plan({ repo: "machine", title: "z", for: "abdout", dept: "tech" }, tax, team, techSubs).labels.includes("sub:desktop"), "tech takes its sub from the repo")
  ok(plan({ repo: "hogwarts", title: "z", for: "abdout", dept: "tech" }, tax, team, techSubs).labels.includes("sub:web"), "tech falls back to the default sub")
  ok(plan({ repo: "kun", title: "z", for: "abdout", dept: "poetry" }, tax, team, subs).errors.some((e) => /--dept/.test(e)), "unknown dept")
  ok(kunLoginFor("ABDOUT", team) === "abdout" && kunLoginFor("aseel", team) === "aseel" && kunLoginFor("zz", team) === null, "identity")
  const st = plan({ repo: "kun", title: "Sales review", for: "abdout", type: "ops", standing: true, key: "cadence-sales-2026-w50" }, tax, team)
  ok(!st.errors, "standing plan ok " + JSON.stringify(st.errors))
  ok(st.labels.includes("standing") && !st.labels.some((l) => l.startsWith("rate:")) && st.rate === null, "standing: label, no rate " + st.labels)
  ok(st.labels.includes("P2") && st.labels.includes("type:ops") && st.labels.includes("for:abdout") && /task=cadence-sales-2026-w50/.test(st.body), "standing keeps the rest " + st.labels)
  ok(plan({ repo: "kun", title: "x", for: "abdout", standing: true, rate: 2 }, tax, team).errors.some((e) => /--standing/.test(e)), "--rate with --standing is an error")
  ok(!plan({ repo: "kun", title: "x", for: "abdout" }, tax, team).labels.includes("standing"), "no standing label by default")
  ok(labelColor("standing", tax) === tax.ledger.standing_color && tax.ledger.machine.includes("standing"), "standing colour and machine list")
  const pool = { max_files: 3, repos: { kun: { allow: ["scripts/"] } } }
  const t = { file: "scripts/x.test.mjs", text: "test()\n" }
  const po = plan({ repo: "kun", title: "pooled", for: "abdout", scope: "scripts/x.mjs", check: "node --test scripts/x.test.mjs", tests: [t], pool }, tax, team)
  ok(!po.errors && po.labels.includes("pool") && /js test=scripts\/x\.test\.mjs\ntest\(\)/.test(po.body) && /scope: scripts\/x\.mjs/.test(po.body) && /<!-- kun: task=/.test(po.body), "a pool issue carries its proof " + JSON.stringify(po))
  ok(plan({ repo: "kun", title: "x", for: "abdout", scope: "scripts/x.mjs", check: "true", pool }, tax, team).errors.some((e) => /failing test/.test(e)), "no test, no pool issue")
  ok(!plan({ repo: "kun", title: "x", for: "abdout" }, tax, team).labels.includes("pool"), "no pool label by default")
  const phone = { repo: "kun", title: "Call +249 912 345 678", for: "abdout" }
  ok(plan({ ...phone, guard: true }, tax, team).errors?.some((e) => /must not be public/.test(e)), "--guard refuses a phone number")
  ok(!plan({ ...phone, title: "Call the school", guard: true }, tax, team).errors, "--guard lets a plain title through")
  const keyed = (number, state, k) => ({ number, state, body: `x\n<!-- kun: task=${k} -->` })
  const list = [{ number: 4, state: "open", body: null }, keyed(3, "closed", "a-1"), keyed(2, "OPEN", "a-1"), keyed(1, "closed", "a-12")]
  ok(withKey(list, "a-1")?.number === 2, "the open issue of a key wins over its closed copy")
  ok(withKey(list, "a-12")?.number === 1 && withKey(list, "a") === null, "a key is matched whole, and a closed issue still counts")
  console.log("ensure.mjs: ok")
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  if (o.test) return selfTest()
  const tax = loadTaxonomy()
  const team = loadTeam()
  if (!o.for) o.for = kunLoginFor(currentGithub(), team) ?? process.env.KUN_LOGIN ?? null
  const p = plan(o, tax, team)
  if (p.errors) {
    for (const e of p.errors) console.error("ensure: " + e)
    process.exit(1)
  }
  for (const w of p.warnings ?? []) console.error("ensure: warning: " + w)
  if (o.dryRun) {
    console.log(JSON.stringify(p, null, 2))
    return
  }
  const hit = findByKey(p.repo, p.key)
  if (hit) {
    if (o.json) console.log(JSON.stringify({ repo: p.repo, number: hit.number, url: hit.url, state: hit.state.toLowerCase(), created: false }))
    else console.log(hit.url)
    return
  }
  ensureLabels(p.repo, p.labels, tax)
  const args = ["issue", "create", "--repo", `${ORG}/${p.repo}`, "--title", p.title, "--body-file", "-"]
  for (const l of p.labels) args.push("--label", l)
  if (p.assignee) args.push("--assignee", p.assignee)
  const url = gh(args, p.body).trim().split("\n").pop()
  const n = Number(/\/issues\/(\d+)/.exec(url)?.[1])
  if (!n) throw new Error("gh issue create returned no issue number: " + url)
  remember(p.repo, p.key, n)
  setIssueType(p.repo, n, p.issueType)
  if (o.parent) linkParent(o.parent, p.repo, n)
  if (o.json) console.log(JSON.stringify({ repo: p.repo, number: n, url, state: "open", created: true }))
  else console.log(url)
}

main().catch((e) => {
  console.error("ensure: " + e.message)
  process.exit(1)
})
