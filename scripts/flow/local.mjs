// local.mjs — the verbs that only touch git and the disk: start, tier, size, sweep. (The ones that
// talk to GitHub are in pr.mjs; flow.mjs only dispatches.) `ctx` is {flow, cwd, repo, gh, install}.
import fs from "node:fs"
import path from "node:path"

import { branchName, changedFiles, flowOf, freeGb, git, isDirty, mainCheckout, refuse, sizeLine, sizeOf, slugify, tierOf, worktrees } from "./lib.mjs"

const say = (s) => process.stdout.write(s + "\n")

export function start(ctx, o) {
  const { flow } = ctx
  const dir = path.resolve(o["repo-dir"] || ctx.cwd)
  const main = mainCheckout(dir) ?? refuse(`${dir} is not a git working tree`)
  if (flowOf(flow, ctx.repo) !== "pull-request" && !o["force-flow"]) refuse(`${ctx.repo ?? path.basename(main)} is main-only until its flip — commit to main as before (databayt/kun#466)`)
  const issue = o._[0]
  if (!/^\d+$/.test(issue ?? "")) refuse("usage: flow start <issue-number> [--type feat] [--slug text]")
  const wt = flow.worktree
  const free = freeGb(main)
  if (free < wt.min_free_gb) refuse(`only ${free.toFixed(1)} GB free, flow.json asks for ${wt.min_free_gb} GB (worktree.min_free_gb)`)
  const base = path.join(main, wt.dir)
  const have = worktrees(main).filter((w) => w.path.startsWith(base + path.sep))
  if (have.length >= wt.max_per_repo) refuse(`${have.length} worktrees already (max ${wt.max_per_repo}): finish one first — ${have.map((w) => w.branch).join(", ")}`)
  let slug = o.slug
  if (!slug) {
    const t = ctx.repo ? ctx.gh(["issue", "view", issue, "--repo", `databayt/${ctx.repo}`, "--json", "title", "--jq", ".title"]) : { ok: false }
    slug = t.ok ? t.out : ""
  }
  const { branch, dirName } = branchName(o.type || "feat", issue, slugify(slug) || "work", flow)
  const target = path.join(base, dirName)
  if (fs.existsSync(target)) refuse(`${target} already exists`)
  const f = git(main, ["fetch", "origin"])
  if (!f.ok) refuse(`git fetch origin failed: ${f.err}`)
  fs.mkdirSync(base, { recursive: true })
  const w = git(main, ["worktree", "add", "--no-track", "-b", branch, target, "origin/main"])
  if (!w.ok) refuse(`git worktree add failed: ${w.err}`)
  const env = path.join(main, ".env")
  if (fs.existsSync(env)) fs.symlinkSync(env, path.join(target, ".env"))
  if (fs.existsSync(path.join(target, "pnpm-lock.yaml")) && !o["no-install"]) {
    const i = ctx.install(target)
    if (!i) process.stderr.write("pnpm install failed in the worktree — run it by hand\n")
  }
  say(target)
  return target
}

export function tier(ctx, o) {
  const t = tierOf(changedFiles(ctx.cwd, o.base || "origin/main"), ctx.flow)
  say(t)
  return t
}

export function size(ctx, o) {
  const base = o.base || "origin/main"
  const r = git(ctx.cwd, ["diff", "--numstat", "--no-renames", `${base}...HEAD`])
  if (!r.ok) refuse(`git diff ${base}...HEAD failed: ${r.err}`)
  const s = sizeOf(r.out, ctx.flow)
  say(o.json ? JSON.stringify(s) : sizeLine(s))
  return s
}

export function sweep(ctx, o) {
  const { flow } = ctx
  const main = mainCheckout(ctx.cwd) ?? refuse("not a git working tree")
  git(main, ["fetch", "origin"])
  const prs = new Map()
  if (ctx.repo) {
    const r = ctx.gh(["pr", "list", "--repo", `databayt/${ctx.repo}`, "--state", "all", "--limit", "200", "--json", "headRefName,number,state"])
    if (r.ok) for (const p of JSON.parse(r.out || "[]")) if (!prs.has(p.headRefName)) prs.set(p.headRefName, p)
  }
  const rows = []
  const hours = (ms) => Math.round((Date.now() - ms) / 36e5)
  for (const w of worktrees(main).slice(1)) {
    const st = fs.statSync(w.path, { throwIfNoEntry: false })
    const age = st ? hours(st.birthtimeMs || st.mtimeMs) : null
    const pr = prs.get(w.branch)
    rows.push({ kind: "worktree", name: w.branch || w.path, path: w.path, age_hours: age, pr: pr ? { number: pr.number, state: pr.state } : null, dirty: isDirty(w.path), stale: age !== null && age > flow.branch.max_age_hours })
  }
  const remote = git(main, ["ls-remote", "--heads", "origin"]).out.split("\n").map((l) => l.split("refs/heads/")[1]).filter((b) => b && b !== "main")
  for (const b of remote) {
    const t = Number(git(main, ["log", "-1", "--format=%ct", `origin/${b}`]).out) * 1000
    const pr = prs.get(b)
    rows.push({ kind: "remote", name: b, age_hours: t ? hours(t) : null, pr: pr ? { number: pr.number, state: pr.state } : null, dirty: false, stale: !!t && hours(t) > flow.branch.max_age_hours })
  }
  const open = rows.filter((r) => r.kind === "remote" && (!r.pr || r.pr.state === "OPEN")).length
  if (o.json) say(JSON.stringify({ rows, open, max_open: flow.branch.max_open }))
  else {
    for (const r of rows) say(`${r.kind.padEnd(8)} ${r.name}  ${r.age_hours ?? "?"} h  pr: ${r.pr ? `#${r.pr.number} ${r.pr.state}` : "none"}${r.dirty ? "  DIRTY" : ""}${r.stale ? `  STALE (> ${flow.branch.max_age_hours} h)` : ""}`)
    say(`${rows.length} listed, ${open} open remote branches (max ${flow.branch.max_open}); nothing deleted`)
  }
  return rows
}

