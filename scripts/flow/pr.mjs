// pr.mjs — the verbs that talk to GitHub: open, ship, finish, and the reviewer hand-off.
// Every verb gets `ctx` ({flow, cwd, repo, gh, checkIssue, review, root}); tests pass a fake gh.
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { refsIn } from "../issues/gate.mjs"
import { buildBody, branchName, changedFiles, currentBranch, flowOf, git, isDirty, mainCheckout, refuse, sizeOf, slugify, tierOf, typeFromSubject, worktrees } from "./lib.mjs"

const say = (s) => process.stdout.write(s + "\n")
const warn = (s) => process.stderr.write(s + "\n")
const slashRepo = (ctx) => `databayt/${ctx.repo}`
const LABEL_COLOR = { ship: "0e8a16", show: "fbca04", ask: "d93f0b" }
const TRAILER = /^\s*(Refs|Closes|Co-Authored-By|Claude-Session|Signed-off-by)\b/i

// ---- the reviewer ---------------------------------------------------------------------------
// One unattended review of the pull request's diff on the build lane (sonnet): kun-claude.sh names
// the run `flow:review` in the ledger; KUN_LANE=build fixes the model, so no engine.json entry is
// needed. A pending `review/agent` status goes up first, so a required check holds the merge until
// the reviewer has answered (a reviewer that dies leaves it pending: the safe side).
export function launchReview(ctx, { url, sha, branch }) {
  const tpl = fs.readFileSync(path.join(ctx.root, "scripts", "flow", "review-prompt.md"), "utf8")
  const prompt = tpl.replaceAll("{{repo}}", ctx.repo).replaceAll("{{pr_url}}", url).replaceAll("{{sha}}", sha).replaceAll("{{branch}}", branch)
  ctx.gh(["api", `repos/${slashRepo(ctx)}/statuses/${sha}`, "-f", "state=pending", "-f", "context=review/agent", "-f", "description=agent review running"])
  const bin = [path.join(os.homedir(), ".claude", "bin", "kun-claude.sh"), path.join(ctx.root, ".claude", "bin", "kun-claude.sh")].find((p) => fs.existsSync(p))
  if (!bin) return warn("reviewer not started: kun-claude.sh not found")
  const logs = path.join(os.homedir(), ".claude", "logs")
  fs.mkdirSync(logs, { recursive: true })
  const out = fs.openSync(path.join(logs, `flow-review-${ctx.repo}-${sha.slice(0, 8)}.log`), "a")
  // The reviewer reads a diff it did not write: its one write to the API is this commit's status.
  const args = ["-p", prompt, "--max-turns", "20", "--allowedTools", `Read,Bash(gh pr diff:*),Bash(gh pr view:*),Bash(gh pr comment:*),Bash(gh api repos/${slashRepo(ctx)}/statuses/${sha}:*)`]
  spawn(bin, args, { cwd: ctx.cwd, env: { ...process.env, KUN_JOB: "flow:review", KUN_LANE: "build" }, stdio: ["ignore", out, out], detached: true }).unref()
  say(`reviewer started (flow:review, build lane) — status review/agent is pending until it answers`)
}

// ---- open -----------------------------------------------------------------------------------
export function open(ctx, o) {
  const { flow, cwd } = ctx
  const branch = currentBranch(cwd)
  if (!branch || branch === "main") refuse("on main: open runs from a worktree on a change branch (flow start <issue>)")
  if (isDirty(cwd)) refuse("the tree is dirty: commit or discard first")
  if (!ctx.repo) refuse("this is not a databayt clone (origin is not github.com/databayt/*)")
  const base = o.base || "origin/main"
  const log = git(cwd, ["log", "--reverse", "--format=%B%x00", `${base}..HEAD`])
  const msgs = log.out.split("\0").map((m) => m.trim()).filter(Boolean)
  if (!msgs.length) refuse(`no commits on ${branch} beyond ${base}`)
  let ref = null
  const reasons = []
  for (const m of msgs) {
    const v = ctx.checkIssue(m, ctx.repo)
    if (v.ok) {
      const r = refsIn(m, ctx.repo)[0]
      ref = r.repo === ctx.repo ? `#${r.number}` : `databayt/${r.repo}#${r.number}`
      break
    }
    reasons.push(v.reason)
  }
  if (!ref) refuse(`no commit on the branch names an open issue (Refs #N):\n${reasons[0] ?? ""}`)
  const tier = tierOf(changedFiles(cwd, base), flow)
  const size = sizeOf(git(cwd, ["diff", "--numstat", "--no-renames", `${base}...HEAD`]).out, flow)
  const [subject, ...bodyLines] = msgs[0].split("\n")
  const why = bodyLines.filter((l) => !TRAILER.test(l)).join("\n").trim()
  const own = path.join(cwd, ".github", "pull_request_template.md")
  const tpl = fs.readFileSync(fs.existsSync(own) ? own : path.join(ctx.root, ".github", "pull_request_template.md"), "utf8")
  const body = buildBody(tpl, { ref, tier, size, why })
  const label = flow.tiers.labels[tier]
  const sha = git(cwd, ["rev-parse", "HEAD"]).out
  const p = git(cwd, ["push", "-u", "origin", branch])
  if (!p.ok) refuse(`git push failed: ${p.err}`)
  const repo = slashRepo(ctx)
  const existing = ctx.gh(["pr", "view", branch, "--repo", repo, "--json", "url", "--jq", ".url"])
  let url = existing.ok ? existing.out : ""
  if (!url) {
    ctx.gh(["label", "create", label, "--repo", repo, "--color", LABEL_COLOR[tier] ?? "ededed", "--force"])
    const c = ctx.gh(["pr", "create", "--repo", repo, "--head", branch, "--base", "main", "--title", subject, "--body-file", "-", "--label", label, ...(o.draft ? ["--draft"] : [])], { input: body })
    if (!c.ok) refuse(`gh pr create failed: ${c.err}`)
    url = c.out.split("\n").pop()
  }
  if (!o["no-review"] && flow.tiers.agent_review.includes(tier)) (ctx.review ?? launchReview)(ctx, { url, sha, branch })
  if (o.draft) say("draft: auto-merge not enabled")
  else if (flow.tiers.auto_merge.includes(tier)) {
    // No --delete-branch: gh would try to leave the branch this worktree is on. The repo setting
    // deletes the remote branch on merge, and `flow finish` removes the local one.
    const m = ctx.gh(["pr", "merge", url, "--auto", "--squash"])
    say(m.ok ? `auto-merge enabled (squash) once the required checks pass` : `auto-merge NOT enabled: ${m.err}`)
  } else say(`tier ${tier}: a person must merge it (auto-merge not enabled)`)
  say(url)
  return url
}

// ---- ship -----------------------------------------------------------------------------------
function cleanPaths(main, paths) {
  if (!paths.length) refuse("usage: flow ship --message \"<msg Refs #N>\" -- <paths...>")
  return paths.map((p) => {
    const abs = path.resolve(main, p)
    if (!abs.startsWith(main + path.sep)) refuse(`${p} is outside the repo`)
    return path.relative(main, abs)
  })
}

export function ship(ctx, o) {
  const message = typeof o.message === "string" ? o.message : refuse("--message is required")
  const main = mainCheckout(ctx.cwd) ?? refuse("not a git working tree")
  const paths = cleanPaths(main, o.rest)
  const { flow } = ctx
  if (flowOf(flow, ctx.repo) !== "pull-request") {
    if (currentBranch(main) !== "main") refuse(`the main checkout is on ${currentBranch(main)}, not main`)
    git(main, ["add", "-A", "--", ...paths])
    const c = git(main, ["commit", "-m", message, "--", ...paths])
    if (!c.ok) {
      if (/nothing (added )?to commit|no changes added/i.test(c.out + c.err)) return say("nothing to commit")
      refuse(`git commit failed: ${c.err || c.out}`)
    }
    const r = git(main, ["pull", "--rebase", "--autostash", "origin", "main"])
    if (!r.ok) refuse(`git pull --rebase failed (your commit is local): ${r.err}`)
    const p = git(main, ["push", "origin", "main"])
    if (!p.ok) refuse(`git push origin main failed (your commit is local): ${p.err}`)
    return say("shipped to main")
  }
  // pull-request: the named paths go through a temporary worktree; the main checkout is left as it is.
  const issue = refsIn(message, ctx.repo).find((r) => r.repo === ctx.repo)?.number ?? refuse("the message must name an issue of this repo (Refs #N)")
  const subject = message.split("\n")[0]
  const type = typeFromSubject(subject, flow)
  const slug = `${slugify(subject.replace(/^[a-z]+(\([^)]*\))?!?:\s*/, ""), 30)}-${Date.now().toString(36).slice(-4)}`
  const { branch, dirName } = branchName(type, issue, slug, flow)
  const tmp = path.join(main, flow.worktree.dir, `ship-${dirName}`)
  const f = git(main, ["fetch", "origin"])
  if (!f.ok) refuse(`git fetch origin failed: ${f.err}`)
  fs.mkdirSync(path.dirname(tmp), { recursive: true })
  const w = git(main, ["worktree", "add", "--no-track", "-b", branch, tmp, "origin/main"])
  if (!w.ok) refuse(`git worktree add failed: ${w.err}`)
  for (const p of paths) {
    const src = path.join(main, p)
    const dst = path.join(tmp, p)
    if (fs.existsSync(src)) {
      fs.mkdirSync(path.dirname(dst), { recursive: true })
      fs.cpSync(src, dst, { recursive: true })
    } else fs.rmSync(dst, { recursive: true, force: true })
  }
  git(tmp, ["add", "-A", "--", ...paths])
  const c = git(tmp, ["commit", "-m", message])
  if (!c.ok) {
    if (/nothing to commit/i.test(c.out + c.err)) {
      git(main, ["worktree", "remove", tmp])
      git(main, ["branch", "-d", branch])
      return say("nothing to commit")
    }
    refuse(`git commit failed (work is in ${tmp}): ${c.err || c.out}`)
  }
  const url = open({ ...ctx, cwd: tmp }, {})
  const rm = git(main, ["worktree", "remove", tmp])
  if (!rm.ok) warn(`temporary worktree kept at ${tmp}: ${rm.err}`)
  else git(main, ["branch", "-d", branch])
  return url
}

// ---- finish ---------------------------------------------------------------------------------
export function finish(ctx, o) {
  const main = mainCheckout(ctx.cwd) ?? refuse("not a git working tree")
  const branch = o._?.[0] || currentBranch(ctx.cwd)
  if (!branch || branch === "main") refuse("name the change branch: flow finish <branch>")
  if (!ctx.repo) refuse("this is not a databayt clone")
  const wt = worktrees(main).find((w) => w.branch === branch)
  const v = ctx.gh(["pr", "view", branch, "--repo", slashRepo(ctx), "--json", "state,number"])
  if (!v.ok) refuse(`no pull request found for ${branch}: ${v.err}`)
  const pr = JSON.parse(v.out)
  if (pr.state !== "MERGED") refuse(`pull request #${pr.number} is ${pr.state}, not merged: nothing removed`)
  if (wt && isDirty(wt.path)) refuse(`${wt.path} has uncommitted work: nothing removed`)
  const f = git(main, ["fetch", "origin"])
  if (!f.ok) refuse(`git fetch origin failed: ${f.err}`)
  if (currentBranch(main) === "main") {
    const ff = git(main, ["merge", "--ff-only", "origin/main"])
    say(ff.ok ? "main fast-forwarded" : `main NOT fast-forwarded (${ff.err.split("\n")[0]}): left as it is`)
  } else say(`main checkout is on ${currentBranch(main)}: main left as it is`)
  if (wt) {
    const rm = git(main, ["worktree", "remove", wt.path])
    if (!rm.ok) refuse(`could not remove ${wt.path}: ${rm.err}`)
    say(`removed ${wt.path}`)
  }
  const d = git(main, ["branch", "-d", branch])
  say(d.ok ? `deleted local branch ${branch}` : `local branch ${branch} kept: ${d.err.split("\n")[0]} (a squash merge looks unmerged to git; check, then delete it by hand)`)
  say(main)
}
