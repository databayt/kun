#!/usr/bin/env node
// gate.mjs — no issue, no commit (databayt/kun#214). No escape.
//
// One check, two doors:
//   - .claude/hooks/issue-gate.sh  (Claude Code PreToolUse on Bash) → `gate.mjs hook` reads the
//     hook JSON on stdin, finds a `git commit` in the command and checks its message.
//   - scripts/issues/commit-msg     (git hook, installed per clone by setup.sh) → `gate.mjs msg <file>`
//     covers people, agy and opencode — anything that runs git.
//
// A message passes when it names an issue that exists and is open, or that closed within
// issues.json → gate.closed_grace_hours (the commit that closes it). `#N` means the repo being
// committed to; `repo#N` and `databayt/repo#N` name another. Only repos whose origin is
// github.com/databayt/* are gated. When GitHub cannot be reached the ref is let through and
// written to ~/.claude/state/issue-gate.json as unverified; `ledger.mjs audit` reports it.
//
// A third door, for pull requests (databayt/kun#466): `gate.mjs pr --repo <name> --title <t> --body-file <f>`
// runs the same check on the title and body together (the pr.yml `issue-linked` job). It passes when
// either names an issue; GitHub's own `(#<pull request number>)` on a squash title resolves to a pull
// request, which this file counts as "not found", so it never satisfies the gate by itself.
//
// Exit 0 = allow, 2 = block (reason on stderr); `msg` and `pr` exit 1 on a block.
//   node scripts/issues/gate.mjs --test
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const STATE = () => path.join(os.homedir(), ".claude", "state", "issue-gate.json")

const tax = () => JSON.parse(fs.readFileSync(path.join(ROOT, ".claude", "issues.json"), "utf8"))

// Refs in a message: [{repo, number}]; a bare #N takes defaultRepo.
export function refsIn(message, defaultRepo) {
  const out = []
  const seen = new Set()
  const add = (repo, n) => {
    const k = `${repo}#${n}`
    if (!seen.has(k)) {
      seen.add(k)
      out.push({ repo, number: Number(n) })
    }
  }
  // strip trailer lines that carry URLs with # fragments, and Co-Authored-By lines
  const text = String(message)
    .split("\n")
    .filter((l) => !/^\s*(Co-Authored-By|Claude-Session|Signed-off-by):/i.test(l))
    .join("\n")
  for (const m of text.matchAll(/(?:github\.com\/)?databayt\/([A-Za-z0-9_.-]+)(?:#|\/issues\/)(\d+)/g)) add(m[1], m[2])
  for (const m of text.matchAll(/(?<![\w/.-])([a-z][a-z0-9_-]*)#(\d+)/g)) add(m[1], m[2])
  if (defaultRepo) for (const m of text.matchAll(/(?<![\w/#-])#(\d+)\b/g)) add(defaultRepo, m[1])
  return out
}

// Messages git writes itself.
export const isAutoMessage = (msg) => /^(Merge (branch|pull request|remote-tracking)|Revert "|fixup! |squash! |amend! )/.test(String(msg).trim())

// The databayt repo name of a working tree, or null when it is not a databayt clone.
export function databaytRepo(cwd) {
  const r = spawnSync("git", ["-C", cwd || ".", "remote", "get-url", "origin"], { encoding: "utf8" })
  const m = /github\.com[:/]databayt\/([A-Za-z0-9_.-]+?)(?:\.git)?\s*$/.exec(r.stdout || "")
  return m ? m[1] : null
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE(), "utf8"))
  } catch {
    return { cache: {}, unverified: [] }
  }
}
function writeState(s) {
  try {
    fs.mkdirSync(path.dirname(STATE()), { recursive: true })
    fs.writeFileSync(STATE(), JSON.stringify(s, null, 1))
  } catch {
    /* a state write never blocks a commit */
  }
}

// {ok, reason, unverified}
export function lookup(ref, t, now = Date.now(), fetchIssue = ghIssue) {
  const s = readState()
  const key = `${ref.repo}#${ref.number}`
  const hit = s.cache[key]
  const fresh = hit && now - hit.at < t.gate.cache_hours * 3600e3
  let info = fresh ? hit : null
  if (!info) {
    const r = fetchIssue(ref)
    if (r === "unreachable") {
      s.unverified = [...(s.unverified ?? []), { ref: key, at: new Date(now).toISOString() }].slice(-500)
      writeState(s)
      return { ok: true, unverified: true }
    }
    info = { ...r, at: now }
    s.cache[key] = info
    writeState(s)
  }
  if (!info.exists) return { ok: false, reason: `databayt/${key} does not exist (or is a pull request)` }
  if (info.state === "open") return { ok: true }
  const closedAgo = now - Date.parse(info.closedAt || 0)
  if (closedAgo <= t.gate.closed_grace_hours * 3600e3) return { ok: true }
  return { ok: false, reason: `databayt/${key} closed ${Math.round(closedAgo / 3600e3)} h ago — reopen it or open a new issue for this work` }
}

function ghIssue(ref) {
  const r = spawnSync("gh", ["api", `repos/databayt/${ref.repo}/issues/${ref.number}`, "--jq", "{state, closed_at, pr: (.pull_request != null)}"], { encoding: "utf8", timeout: 15000 })
  if (r.error) return "unreachable"
  if (r.status !== 0) {
    if (/Not Found|404/.test(r.stderr || "")) return { exists: false }
    return "unreachable"
  }
  try {
    const j = JSON.parse(r.stdout)
    if (j.pr) return { exists: false }
    return { exists: true, state: j.state, closedAt: j.closed_at }
  } catch {
    return "unreachable"
  }
}

const HOW = "Every commit names its issue — no issue, no commit (databayt/kun#214). Find or create one first:\n  node ~/kun/scripts/issues/ensure.mjs --repo <repo> --title \"<what this commit does>\" --type <feature|bug|chore|docs|refactor|ops> [--for <login>]\nthen put `Refs #N` (or `Closes #N`, or databayt/<repo>#N) in the message."

// The verdict for one message in one repo: {ok, reason?}
export function check(message, repo, t = tax(), fetchIssue = ghIssue) {
  if (isAutoMessage(message)) return { ok: true }
  const refs = refsIn(message, repo)
  if (!refs.length) return { ok: false, reason: `This commit names no issue.\n${HOW}` }
  const bad = []
  for (const r of refs) {
    const v = lookup(r, t, Date.now(), fetchIssue)
    if (v.ok) return { ok: true, unverified: v.unverified }
    bad.push(v.reason)
  }
  return { ok: false, reason: `${bad.join("\n")}\n${HOW}` }
}

// Pull the commit message out of a shell command that runs `git commit`. Returns
// {commit:false} when there is no commit, {reuse:true} when it reuses an existing message.
export function messageFromCommand(cmd, cwd) {
  const s = String(cmd)
  const at = s.search(/\bgit\s+(?:-C\s+\S+\s+)?commit\b/)
  if (at < 0) return { commit: false }
  const tail = s.slice(at)
  if (/\s(--no-edit|-C\s|--reuse-message|-c\s|--reedit-message|--fixup|--squash)/.test(tail) && !/\s-m\s|--message/.test(tail)) return { commit: true, reuse: true }
  const f = /\s(?:-F|--file)[ =](\S+)/.exec(tail)
  if (f) {
    try {
      return { commit: true, message: fs.readFileSync(path.resolve(cwd || ".", f[1].replace(/^['"]|['"]$/g, "")), "utf8") }
    } catch {
      return { commit: true, message: tail }
    }
  }
  // -m "..." / heredoc / $(cat <<EOF ...): the refs are somewhere in the command text itself
  return { commit: true, message: s.slice(at) + "\n" + s.slice(0, at).replace(/[\s\S]*<<'?EOF'?/, "") }
}

// cd <dir> && git commit … — where the commit actually runs.
export function commitDir(cmd, cwd) {
  const m = /\bgit\s+-C\s+(\S+)\s+commit\b/.exec(cmd) || /(?:^|&&|;)\s*cd\s+("[^"]+"|'[^']+'|\S+)\s*&&[^;]*\bgit\s+commit\b/.exec(cmd)
  if (!m) return cwd
  const d = m[1].replace(/^['"]|['"]$/g, "").replace(/^~/, os.homedir())
  return path.resolve(cwd || ".", d)
}

function runHook() {
  let input = {}
  try {
    input = JSON.parse(fs.readFileSync(0, "utf8") || "{}")
  } catch {
    return 0
  }
  const cmd = input.tool_input?.command ?? ""
  const got = messageFromCommand(cmd, input.cwd)
  if (!got.commit || got.reuse) return 0
  const dir = commitDir(cmd, input.cwd)
  const repo = databaytRepo(dir)
  if (!repo) return 0
  const v = check(got.message, repo)
  if (v.ok) return 0
  process.stderr.write(`BLOCKED by the issue gate (${repo}): ${v.reason}\n`)
  return 2
}

function runMsg(file) {
  const message = fs.readFileSync(file, "utf8").replace(/^#.*$/gm, "")
  const repo = databaytRepo(process.cwd())
  if (!repo) return 0
  const v = check(message, repo)
  if (v.ok) return 0
  process.stderr.write(`\n✋ issue gate (${repo}): ${v.reason}\n\n`)
  return 1
}

// The verdict for a pull request: its title and body read as one message.
export function prVerdict(title, body, repo, t = tax(), fetchIssue = ghIssue) {
  return check(`${title}\n\n${body}`, repo, t, fetchIssue)
}

function runPr(argv) {
  const flag = (n) => {
    const i = argv.indexOf(`--${n}`)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const repo = flag("repo") || databaytRepo(process.cwd())
  const title = flag("title") ?? ""
  const file = flag("body-file")
  if (!repo) {
    process.stderr.write("usage: gate.mjs pr --repo <name> --title <t> --body-file <f>\n")
    return 1
  }
  let body = ""
  try {
    if (file) body = fs.readFileSync(file, "utf8")
  } catch {
    /* an unreadable body is an empty one: the title may still name the issue */
  }
  const v = prVerdict(title, body.replace(/<!--[\s\S]*?-->/g, ""), repo)
  if (v.ok) return 0
  process.stderr.write(`\n✋ issue gate (${repo}): this pull request names no open issue.\n${v.reason}\nPut \`Refs #N\` in the pull request body.\n\n`)
  return 1
}

function selfTest() {
  const t = tax()
  const ok = (c, m) => {
    if (!c) {
      console.error("FAIL " + m)
      process.exit(1)
    }
  }
  ok(JSON.stringify(refsIn("fix: x\n\nRefs #12", "kun")) === JSON.stringify([{ repo: "kun", number: 12 }]), "bare")
  ok(refsIn("Closes databayt/hogwarts#40 and mkan#3", "kun").map((r) => r.repo + r.number).join() === "hogwarts40,mkan3", "cross " + JSON.stringify(refsIn("Closes databayt/hogwarts#40 and mkan#3", "kun")))
  ok(refsIn("see https://github.com/databayt/seek/issues/9", "kun")[0].repo === "seek", "url")
  ok(refsIn("fix: x\n\nClaude-Session: https://claude.ai/code/session_01#4", "kun").length === 0, "trailer ignored")
  ok(refsIn("fix: no ref", "kun").length === 0, "none")
  const fake = (map) => (r) => map[`${r.repo}#${r.number}`] ?? { exists: false }
  const now = new Date().toISOString()
  const old = new Date(Date.now() - 72 * 3600e3).toISOString()
  // isolate from the real cache
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), "gate-"))
  const t2 = { ...t, gate: { ...t.gate, cache_hours: 0 } }
  ok(!check("fix: nothing", "kun", t2, fake({})).ok, "no ref blocks")
  ok(!check("fix: x Refs #99999", "kun", t2, fake({})).ok, "missing issue blocks")
  ok(check("fix: x Refs #5", "kun", t2, fake({ "kun#5": { exists: true, state: "open" } })).ok, "open passes")
  ok(check("fix: x Closes #6", "kun", t2, fake({ "kun#6": { exists: true, state: "closed", closedAt: now } })).ok, "just closed passes")
  ok(!check("fix: x Refs #7", "kun", t2, fake({ "kun#7": { exists: true, state: "closed", closedAt: old } })).ok, "long closed blocks")
  ok(check("fix: x Refs #8", "kun", t2, () => "unreachable").ok, "offline lets through")
  ok(check('Merge branch "main"', "kun", t2, fake({})).ok, "merge passes")
  const m = messageFromCommand(`cd ~/kun && git commit -m "$(cat <<'EOF'\nfix: x\n\nRefs #5\nEOF\n)" -- a.ts`, "/tmp")
  ok(m.commit && /Refs #5/.test(m.message), "heredoc message")
  ok(messageFromCommand("git status", "/").commit === false, "not a commit")
  ok(messageFromCommand("git commit --amend --no-edit", "/").reuse, "amend no-edit")
  ok(commitDir("cd ~/kun && git commit -m x", "/tmp") === path.join(os.homedir(), "kun"), "cd dir")
  // pr mode: title and body read together; the squash `(#PR)` suffix resolves to a pull request
  const issues = fake({ "kun#5": { exists: true, state: "open" } })
  ok(prVerdict("feat: x", "What\n\nRefs #5", "kun", t2, issues).ok, "pr: body names the issue")
  ok(prVerdict("feat: x (#5)", "", "kun", t2, issues).ok, "pr: title names the issue")
  ok(!prVerdict("feat: x", "no reference here", "kun", t2, issues).ok, "pr: no ref blocks")
  ok(!prVerdict("feat: x (#77)", "Refs #", "kun", t2, issues).ok, "pr: the squash (#PR) alone blocks")
  ok(prVerdict("feat: x (#77)", "Refs #5", "kun", t2, issues).ok, "pr: squash suffix beside a real ref passes")
  ok(!prVerdict("feat: x", "Refs #8", "kun", t2, fake({ "kun#8": { exists: true, state: "closed", closedAt: old } })).ok, "pr: long-closed blocks")
  ok(prVerdict("feat: x", "Refs #9", "kun", t2, () => "unreachable").ok, "pr: unreachable lets through")
  console.log("gate.mjs: ok")
}

// Run as a program only when this file is the entry: flow.mjs imports it for the parser and the check.
const direct = (() => {
  try {
    return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
})()
const [cmd, arg] = process.argv.slice(2)
if (direct) {
  if (cmd === "--test") selfTest()
  else if (cmd === "hook") process.exit(runHook())
  else if (cmd === "msg") process.exit(runMsg(arg))
  else if (cmd === "pr") process.exit(runPr(process.argv.slice(3)))
  else {
    console.error("usage: gate.mjs hook < hook.json | gate.mjs msg <file> | gate.mjs pr --repo <name> --title <t> --body-file <f> | gate.mjs --test")
    process.exit(1)
  }
}
