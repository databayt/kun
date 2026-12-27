#!/usr/bin/env node
// qa-snapshot.mjs — where each block's QA signoff stands, for the scorecard (kun#587).
//
//   node .claude/scripts/qa-snapshot.mjs
//
// Lists the issues the qa skill opens (qa-signoff, qa-blocked; one per block, named by block:<name>) in the product repos
// and writes counts per block and state to ~/.claude/state/tech/qa.json. No titles, bodies or people leave GitHub.
// Read only on GitHub. When any list fails nothing is written: the old file ages into `stale`, never into a smaller number.
// A block is signed only when its newest such issue is qa-signoff and closed as completed; a `not planned` close is a
// rejection, and an open or newer qa-blocked issue takes the signature back. Zero tokens, node built-ins only.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const QA_REPOS = ["hogwarts", "mkan"]
export const QA_LABELS = ["qa-signoff", "qa-blocked"]
export const QA_FILE = ".claude/state/tech/qa.json"
const LIMIT = 1000

const stateOf = (issue, names) => {
  const closed = issue.state === "CLOSED"
  if (closed && issue.stateReason !== "COMPLETED") return "rejected"
  if (names.includes("qa-blocked")) return "blocked"
  return closed ? "signed" : "waiting"
}

/** { repo: issues[] } from `gh issue list` → the file's body. An issue listed under both labels counts once. */
export function reduceQa(byRepo, asOf) {
  const blocks = []
  for (const [repo, issues] of Object.entries(byRepo)) {
    const mine = new Map()
    const unique = [...new Map(issues.map((i) => [i.number, i])).values()].sort((a, b) => a.number - b.number)
    for (const issue of unique) {
      const names = (issue.labels ?? []).map((l) => l.name)
      if (!names.some((n) => QA_LABELS.includes(n))) continue
      const state = stateOf(issue, names)
      for (const name of names.filter((n) => n.startsWith("block:"))) {
        const block = name.slice("block:".length)
        const row = mine.get(block) ?? { repo, block, latest: null, counts: { signed: 0, waiting: 0, blocked: 0, rejected: 0 } }
        row.latest = state // issue numbers rise with time, so the last one seen is the newest
        row.counts[state]++
        mine.set(block, row)
      }
    }
    blocks.push(...mine.values())
  }
  return { asOf, blocks }
}

function ghList(repo, label) {
  const r = spawnSync("gh", ["issue", "list", "--repo", `databayt/${repo}`, "--state", "all", "--label", label, "--limit", String(LIMIT), "--json", "number,state,stateReason,labels"], { encoding: "utf8", timeout: 60000, maxBuffer: 1 << 24 })
  if (r.status !== 0) throw new Error(`gh could not list ${label} in ${repo}`)
  const rows = JSON.parse(r.stdout)
  if (rows.length >= LIMIT) throw new Error(`${label} in ${repo} reached the limit of ${LIMIT}, the list may be cut`)
  return rows
}

function main() {
  try {
    const byRepo = Object.fromEntries(QA_REPOS.map((repo) => [repo, QA_LABELS.flatMap((label) => ghList(repo, label))]))
    const out = reduceQa(byRepo, new Date().toISOString())
    const file = path.join(os.homedir(), QA_FILE)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(out, null, 1)}\n`)
    fs.renameSync(`${file}.tmp`, file)
    console.log(`qa-snapshot: ${out.blocks.length} blocks with a QA issue, ${out.blocks.filter((b) => b.latest === "signed").length} signed`)
  } catch (e) {
    console.error(`qa-snapshot: ${e.message}; nothing written`)
    process.exit(1)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
