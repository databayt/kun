#!/usr/bin/env node
// flow.mjs — one short-lived branch per change, in its own worktree, reaching main by pull request
// (databayt/kun#466, decision 2026-12-14-pull-requests-replace-main-only). Reads .claude/flow.json
// of the kun checkout it lives in; the target repo is the git repo of the current directory
// (or --repo-dir). A repo is `main-only` until its own flip, and `start` refuses until then.
//
//   start <issue> [--type feat] [--slug text] [--repo-dir p] [--no-install] [--force-flow]
//                              worktree + branch from origin/main; prints the worktree path
//   tier [--base origin/main]  ship | show | ask for this branch's changed paths
//   size [--base origin/main] [--json]
//                              changed lines (excluding size.exclude) against soft / hard; exit 0
//   open [--draft] [--no-review]
//                              from a worktree: push, pull request, tier label, reviewer, auto-merge
//   ship --message "<msg Refs #N>" -- <paths...>
//                              main-only: commit those paths, rebase, push main (what unattended
//                              writers do today); pull-request: a temporary worktree and a pull request
//   finish [<branch>]          after the merge: fast-forward main, remove a clean worktree, branch -d
//   sweep [--json]             list (never delete) worktrees and remote branches, age, PR, dirty
//   --test                     offline self-test (throwaway repos under the temp dir, fake gh)
//
// Exit 0 = done, 1 = refused or failed (reason on stderr). Every destructive step is guarded:
// a worktree goes only when its tree is clean, a branch only by `git branch -d`.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { databaytRepo, check as gateCheck } from "../issues/gate.mjs"
import { size, start, sweep, tier } from "./local.mjs"
import { finish, open, ship } from "./pr.mjs"
import { BOOLS, Refuse, ROOT, loadFlow, parseArgs, realGh } from "./lib.mjs"

function realCtx(o) {
  const flow = loadFlow()
  const cwd = path.resolve(o["repo-dir"] || process.cwd())
  return {
    flow,
    cwd,
    repo: o.repo || databaytRepo(cwd),
    gh: (a, x) => realGh(a, { cwd, ...x }),
    checkIssue: gateCheck,
    install: (d) => spawnSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: d, stdio: "inherit" }).status === 0,
    review: null,
    root: ROOT,
  }
}

export async function main(argv) {
  const [verb, ...rest] = argv
  const o = parseArgs(rest, BOOLS)
  if (verb === "--test") return (await import("./selftest.mjs")).run()
  const verbs = { start, tier, size, sweep, open, ship, finish }
  if (!verbs[verb]) {
    process.stderr.write("usage: flow.mjs start|tier|size|open|ship|finish|sweep ... | --test\n")
    return 1
  }
  try {
    await verbs[verb](realCtx(o), o)
    return 0
  } catch (e) {
    if (!(e instanceof Refuse)) throw e
    process.stderr.write(`flow ${verb}: ${e.message}\n`)
    return 1
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) process.exit(await main(process.argv.slice(2)))
