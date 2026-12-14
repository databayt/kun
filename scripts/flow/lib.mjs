// lib.mjs — the pure parts of flow.mjs (databayt/kun#466): globs, tiers, names, sizes, the pull
// request body, and the thin git / gh runners the verbs share. Nothing here touches GitHub on its
// own; every verb takes the `gh` runner as an argument so tests pass a fake.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")

export const loadFlow = (root = ROOT) => JSON.parse(fs.readFileSync(path.join(root, ".claude", "flow.json"), "utf8"))

// A repo that flow.json does not list is main-only.
export const flowOf = (flow, repo) => flow.repos?.[repo]?.flow ?? "main-only"

// ** crosses folders, * stays inside one, `**/` also matches no folder at all.
export function globToRegex(glob) {
  let re = ""
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?"
        i += 2
      } else {
        re += ".*"
        i += 1
      }
    } else if (c === "*") re += "[^/]*"
    else if (c === "?") re += "[^/]"
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&")
  }
  return new RegExp(`^${re}$`)
}
export const matchesAny = (file, globs) => (globs ?? []).some((g) => globToRegex(g).test(file))

// ask: any path matches `ask`; ship: every path matches `ship`; otherwise show. No paths is show.
export function tierOf(files, flow) {
  if (!files.length) return "show"
  if (files.some((f) => matchesAny(f, flow.tiers.ask))) return "ask"
  if (files.every((f) => matchesAny(f, flow.tiers.ship))) return "ship"
  return "show"
}

export const slugify = (s, max = 40) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "")

// <type>/<issue>-<slug> (the branch) and <type>-<issue>-<slug> (its folder).
export function branchName(type, issue, slug, flow) {
  if (!flow.branch.types.includes(type)) refuse(`type "${type}" is not one of ${flow.branch.types.join(", ")}`)
  if (!/^\d+$/.test(String(issue))) refuse(`issue must be a number, got "${issue}"`)
  const s = slugify(slug) || "work"
  return { branch: `${type}/${issue}-${s}`, dirName: `${type}-${issue}-${s}` }
}

// `git diff --numstat` text → {lines, over, files}, minus the excluded globs. Binary files count 0.
export function sizeOf(numstat, flow) {
  let lines = 0
  const files = []
  for (const row of String(numstat).split("\n")) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(row)
    if (!m || matchesAny(m[3], flow.size.exclude)) continue
    const n = (Number(m[1]) || 0) + (Number(m[2]) || 0)
    lines += n
    files.push({ file: m[3], lines: n })
  }
  const over = lines > flow.size.hard ? "hard" : lines > flow.size.soft ? "soft" : null
  return { lines, over, soft: flow.size.soft, hard: flow.size.hard, files }
}
export const sizeLine = (s) => `${s.lines} changed lines (soft ${s.soft}, hard ${s.hard})${s.over ? ` — over ${s.over}` : " — ok"}`

// Fill the pull request template (ref is `#12` or `databayt/repo#12`): issue line, the ticked tier, the size, and what-and-why from the commit body.
export function buildBody(template, { ref, tier, size, why }) {
  let b = String(template).replace(/^Refs #[ \t]*$/m, `Refs ${ref}`)
  b = b.replace(new RegExp(`^- \\[ \\] ${tier}\\b`, "m"), `- [x] ${tier}`)
  if (why) b = b.replace(/^<!--[^\n]*what changed and why[^\n]*-->$/im, why.trim())
  return `${b.trimEnd()}\n\nSize: ${size.lines} changed lines${size.over ? ` (over ${size.over}: state the reason above)` : ""}.\n`
}

// Branch type from a conventional commit subject; chore when it names none we know.
export function typeFromSubject(subject, flow) {
  const m = /^([a-z]+)(?:\([^)]*\))?!?:/.exec(String(subject))
  return m && flow.branch.types.includes(m[1]) ? m[1] : "chore"
}

// ---- runners --------------------------------------------------------------------------------
export function git(dir, args, opts = {}) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts })
  return { ok: r.status === 0, out: (r.stdout ?? "").replace(/\n$/, ""), err: (r.stderr ?? "").trim(), status: r.status }
}
// The real gh: {ok, out, err}. Tests inject their own.
export function realGh(args, { input, cwd } = {}) {
  const r = spawnSync("gh", args, { encoding: "utf8", input, cwd, timeout: 60000, maxBuffer: 16 * 1024 * 1024 })
  return { ok: !r.error && r.status === 0, out: (r.stdout ?? "").trim(), err: String(r.stderr || r.error?.message || "").trim() }
}

// The main checkout of any working tree of a repo (a worktree's common git dir sits in the main one).
export function mainCheckout(dir) {
  const c = git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"])
  if (!c.ok) return null
  return path.basename(c.out) === ".git" ? path.dirname(c.out) : null
}
export function changedFiles(dir, base) {
  const r = git(dir, ["diff", "--name-only", "--no-renames", `${base}...HEAD`])
  if (!r.ok) refuse(`git diff ${base}...HEAD failed: ${r.err}`)
  return r.out.split("\n").filter(Boolean)
}
export const currentBranch = (dir) => git(dir, ["branch", "--show-current"]).out

// [{path, branch, head}] for every worktree of the repo, main checkout first.
export function worktrees(dir) {
  const out = git(dir, ["worktree", "list", "--porcelain"]).out
  return out
    .split("\n\n")
    .filter(Boolean)
    .map((blk) => {
      const o = {}
      for (const l of blk.split("\n")) {
        const [k, ...v] = l.split(" ")
        o[k] = v.join(" ")
      }
      return { path: o.worktree, branch: (o.branch ?? "").replace("refs/heads/", ""), head: o.HEAD }
    })
}
export const isDirty = (dir) => git(dir, ["status", "--porcelain"]).out !== ""

export const freeGb = (dir) => {
  const s = fs.statfsSync(dir)
  return (s.bavail * s.bsize) / 2 ** 30
}

// bools: flags that take no value (so `--json 12` leaves 12 positional).
export const BOOLS = new Set(["json", "draft", "no-install", "force-flow", "no-review"])
export function parseArgs(argv, bools = BOOLS) {
  const o = { _: [], rest: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--") {
      o.rest = argv.slice(i + 1)
      break
    }
    if (a.startsWith("--")) {
      const k = a.slice(2)
      const next = argv[i + 1]
      if (bools.has(k) || next === undefined || next.startsWith("--")) o[k] = true
      else {
        o[k] = next
        i++
      }
    } else o._.push(a)
  }
  return o
}

export class Refuse extends Error {}
export const refuse = (msg) => {
  throw new Refuse(msg)
}
