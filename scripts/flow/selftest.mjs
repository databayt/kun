// selftest.mjs — `flow.mjs --test`: offline. The pure parts, then the git verbs in throwaway repos
// under the temp dir (a bare repo is their origin) with a fake `gh` and a fake issue check. No network.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { finish, open, ship } from "./pr.mjs"
import { size, start, sweep, tier } from "./local.mjs"
import { Refuse, branchName, buildBody, git, globToRegex, loadFlow, matchesAny, parseArgs, sizeOf, slugify, tierOf, typeFromSubject } from "./lib.mjs"

let n = 0
const ok = (c, m) => {
  n++
  if (!c) {
    console.error("FAIL " + m)
    process.exit(1)
  }
}
const refused = async (fn, re, m) => {
  try {
    await fn()
  } catch (e) {
    return ok(e instanceof Refuse && re.test(e.message), `${m}: wrong refusal "${e.message}"`)
  }
  ok(false, `${m}: should have been refused`)
}
// Run fn with stdout/stderr captured; returns what was printed.
const quiet = async (fn) => {
  let out = ""
  const w = process.stdout.write, e = process.stderr.write
  process.stdout.write = (s) => ((out += s), true)
  process.stderr.write = (s) => ((out += s), true)
  try {
    await fn()
  } finally {
    process.stdout.write = w
    process.stderr.write = e
  }
  return out
}

export async function run() {
  const flow = loadFlow()
  // ---- pure ----
  ok(globToRegex("**/*.md").test("README.md") && globToRegex("**/*.md").test("a/b/c.md") && !globToRegex("**/*.md").test("a/b.mdx"), "glob **/*.md")
  ok(globToRegex("docs/**").test("docs/a/b.txt") && !globToRegex("docs/**").test("xdocs/a"), "glob docs/**")
  ok(globToRegex("src/auth.*").test("src/auth.ts") && !globToRegex("src/auth.*").test("src/auth/x.ts"), "glob literal + *")
  ok(globToRegex("scripts/**/prod*").test("scripts/prod.sh") && globToRegex("scripts/**/prod*").test("scripts/db/prod-reset.mjs"), "glob mid **")
  ok(globToRegex("**/types.ts").test("types.ts") && globToRegex("**/types.ts").test("a/b/types.ts") && !globToRegex("**/types.ts").test("a/mytypes.ts"), "glob **/name")
  ok(matchesAny("pnpm-lock.yaml", flow.size.exclude) && !matchesAny("src/a.ts", flow.size.exclude), "matchesAny")
  ok(tierOf(["docs/a.mdx", "README.md"], flow) === "ship", "tier ship")
  ok(tierOf(["docs/a.mdx", "src/a.ts"], flow) === "show", "tier show")
  ok(tierOf(["docs/a.mdx", "prisma/schema.prisma"], flow) === "ask", "tier ask beats ship")
  ok(tierOf(["src/app/auth/login.ts"], flow) === "ask" && tierOf([".claude/hooks/x.sh"], flow) === "ask", "tier ask paths")
  ok(tierOf([], flow) === "show", "tier empty")
  ok(slugify("Fix: the Login redirect (again)!") === "fix-the-login-redirect-again" && slugify("x".repeat(80)).length === 40, "slugify")
  ok(JSON.stringify(branchName("feat", 12, "Hello World", flow)) === JSON.stringify({ branch: "feat/12-hello-world", dirName: "feat-12-hello-world" }), "branchName")
  let bad = false
  try { branchName("wip", 1, "x", flow) } catch { bad = true }
  ok(bad, "branchName rejects an unknown type")
  const sz = sizeOf("10\t5\tsrc/a.ts\n900\t100\tpnpm-lock.yaml\n3\t0\tsrc/types.ts\n-\t-\timg.png\n300\t100\tb.ts", flow)
  ok(sz.lines === 415 && sz.over === "soft", `size exclusion (${sz.lines})`)
  ok(sizeOf("600\t500\ta.ts", flow).over === "hard" && sizeOf("1\t1\ta.ts", flow).over === null, "size hard / none")
  const tpl = fs.readFileSync(new URL("../../.github/pull_request_template.md", import.meta.url), "utf8")
  const body = buildBody(tpl, { ref: "#12", tier: "show", size: sz, why: "Because." })
  ok(/^Refs #12$/m.test(body) && /^- \[x\] show/m.test(body) && /^- \[ \] ship/m.test(body) && /Because\./.test(body) && /Size: 415/.test(body), "buildBody")
  ok(typeFromSubject("fix(x): y", flow) === "fix" && typeFromSubject("whatever", flow) === "chore", "typeFromSubject")
  const a = parseArgs(["12", "--json", "13", "--type", "fix", "--message", "m", "--", "a", "--b"])
  ok(a._.join() === "12,13" && a.json === true && a.type === "fix" && a.rest.join() === "a,--b", "parseArgs")

  // ---- git, in throwaway repos ----
  process.env.GIT_CONFIG_GLOBAL = "/dev/null"
  process.env.GIT_CONFIG_NOSYSTEM = "1"
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "flow-"))
  const sh = (d, ...a) => {
    const r = git(d, a)
    if (!r.ok) throw new Error(`git ${a.join(" ")}: ${r.err}`)
    return r.out
  }
  const fresh = (name) => {
    const dir = path.join(tmp, name)
    fs.mkdirSync(dir)
    sh(dir, "init", "-q", "--bare", "-b", "main", "origin.git")
    const w = path.join(dir, "work")
    sh(dir, "clone", "-q", path.join(dir, "origin.git"), w)
    sh(w, "config", "user.email", "t@t")
    sh(w, "config", "user.name", "t")
    sh(w, "checkout", "-q", "-b", "main")
    fs.writeFileSync(path.join(w, ".gitignore"), ".claude/worktrees/\n.env\n")
    fs.writeFileSync(path.join(w, "a.txt"), "a\n")
    fs.writeFileSync(path.join(w, "c.txt"), "c\n")
    fs.mkdirSync(path.join(w, "src"))
    fs.writeFileSync(path.join(w, "src", "x.ts"), "export const x = 1\n")
    sh(w, "add", "-A")
    sh(w, "commit", "-q", "-m", "init")
    sh(w, "push", "-q", "-u", "origin", "main")
    return w
  }
  const calls = []
  const gh = (reply = {}) => (args) => {
    calls.push(args.join(" "))
    const key = Object.keys(reply).find((k) => args.join(" ").startsWith(k))
    const r = key ? reply[key] : { ok: true, out: "" }
    return { err: "", ...r }
  }
  const mk = (cwd, over = {}) => ({
    flow: { ...flow, repos: { ...flow.repos, test: { flow: "pull-request" } }, worktree: { ...flow.worktree, min_free_gb: 0 } },
    cwd,
    repo: "test",
    gh: gh(),
    checkIssue: (m) => (/Refs #\d+/.test(m) ? { ok: true } : { ok: false, reason: "no issue" }),
    install: () => true,
    review: () => {}, // never the real reviewer
    root: path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", ".."),
    ...over,
  })

  // start
  const w1 = fresh("start")
  fs.writeFileSync(path.join(w1, ".env"), "SECRET=1\n")
  const mainOnly = mk(w1, { flow: { ...flow, repos: { test: { flow: "main-only" } }, worktree: { ...flow.worktree, min_free_gb: 0 } } })
  await refused(() => start(mainOnly, { _: ["12"], slug: "x", "no-install": true }), /main-only until its flip/, "start refuses a main-only repo")
  let out = await quiet(() => start(mainOnly, { _: ["12"], slug: "Hello World", "no-install": true, "force-flow": true }))
  const wt = out.trim().split("\n").pop()
  ok(wt === path.join(fs.realpathSync(w1), ".claude", "worktrees", "feat-12-hello-world") || wt.endsWith(".claude/worktrees/feat-12-hello-world"), `start prints the path (${wt})`)
  ok(sh(wt, "branch", "--show-current") === "feat/12-hello-world", "start: branch")
  ok(sh(wt, "rev-parse", "HEAD") === sh(w1, "rev-parse", "origin/main"), "start: from origin/main")
  ok(fs.lstatSync(path.join(wt, ".env")).isSymbolicLink() && fs.readlinkSync(path.join(wt, ".env")) === path.join(fs.realpathSync(w1), ".env"), "start: .env is a symlink, not a copy")
  await refused(() => start({ ...mainOnly, flow: { ...mainOnly.flow, worktree: { ...mainOnly.flow.worktree, max_per_repo: 1 } } }, { _: ["13"], slug: "y", "no-install": true, "force-flow": true }), /worktrees already/, "start: max_per_repo")
  await refused(() => start({ ...mainOnly, flow: { ...mainOnly.flow, worktree: { ...mainOnly.flow.worktree, min_free_gb: 1e9 } } }, { _: ["14"], slug: "y", "no-install": true, "force-flow": true }), /GB free/, "start: min_free_gb")
  await refused(() => start(mainOnly, { _: ["15"], slug: "y", type: "wip", "no-install": true, "force-flow": true }), /not one of/, "start: unknown type")
  const titled = mk(w1, { gh: gh({ "issue view": { ok: true, out: "Fix the Login redirect, please" } }), flow: mk(w1).flow })
  out = await quiet(() => start(titled, { _: ["16"], "no-install": true }))
  ok(out.trim().endsWith("feat-16-fix-the-login-redirect-please"), `start: slug from the issue title (${out.trim()})`)

  // tier + size + open
  const commitIn = (d, file, text, msg) => {
    fs.mkdirSync(path.dirname(path.join(d, file)), { recursive: true })
    fs.writeFileSync(path.join(d, file), text)
    sh(d, "add", "-A")
    sh(d, "commit", "-q", "-m", msg)
  }
  const ctx = mk(wt)
  commitIn(wt, "src/y.ts", "export const y = 2\n", "feat: add y\n\nWe need y for z.\n\nRefs #12")
  out = await quiet(() => tier(ctx, {}))
  ok(out.trim() === "show", "tier verb: show")
  out = await quiet(() => size(ctx, { json: true }))
  ok(JSON.parse(out).lines === 1, "size verb")
  const reviewed = []
  const octx = mk(wt, { review: (c, a) => reviewed.push(a) })
  calls.length = 0
  out = await quiet(() => open(octx, {}))
  ok(sh(path.join(path.dirname(w1), "origin.git"), "branch", "--list", "feat/12-hello-world").includes("feat/12-hello-world"), "open pushed the branch")
  const create = calls.find((c) => c.startsWith("pr create"))
  ok(create && /--title feat: add y/.test(create) && /--label show/.test(create) && /--head feat\/12-hello-world/.test(create), `open: pr create (${create})`)
  ok(calls.some((c) => c.startsWith("label create show")), "open: label created")
  ok(calls.some((c) => /^pr merge .* --auto --squash/.test(c)), "open: auto-merge for show")
  ok(reviewed.length === 1 && reviewed[0].sha === sh(wt, "rev-parse", "HEAD"), "open: the reviewer started once for show")
  calls.length = 0
  reviewed.length = 0
  await quiet(() => open(octx, { "no-review": true, draft: true }))
  ok(reviewed.length === 0 && !calls.some((c) => c.startsWith("pr merge")), "open: --no-review and --draft")
  fs.writeFileSync(path.join(wt, "dirty.txt"), "x")
  await refused(() => open(octx, {}), /dirty/, "open refuses a dirty tree")
  fs.rmSync(path.join(wt, "dirty.txt"))
  await refused(() => open({ ...octx, checkIssue: () => ({ ok: false, reason: "closed" }) }, {}), /names an open issue/, "open refuses with no open issue")
  await refused(() => open(mk(w1), {}), /on main/, "open refuses on main")
  // ask: no auto-merge
  const w2 = fresh("ask")
  await quiet(() => start(mk(w2), { _: ["20"], slug: "wf", "no-install": true }))
  const wt2 = path.join(w2, ".claude", "worktrees", "feat-20-wf")
  commitIn(wt2, ".github/workflows/a.yml", "name: a\n", "ci: a workflow\n\nRefs #20")
  calls.length = 0
  out = await quiet(() => open(mk(wt2, { review: () => {} }), {}))
  ok(!calls.some((c) => c.startsWith("pr merge")) && /a person must merge/.test(out) && /--label ask/.test(calls.find((c) => c.startsWith("pr create"))), "open: ask is not auto-merged")

  // ship, main-only: commits exactly the named paths, pushes main
  const w3 = fresh("ship")
  fs.writeFileSync(path.join(w3, "a.txt"), "a2\n")
  fs.writeFileSync(path.join(w3, "new.txt"), "n\n")
  fs.writeFileSync(path.join(w3, "c.txt"), "c2 (not mine)\n")
  const shipMain = mk(w3, { flow: { ...flow, repos: { test: { flow: "main-only" } } } })
  await refused(() => ship(shipMain, { message: "chore: x Refs #1", rest: ["../outside.txt"] }), /outside the repo/, "ship refuses a path outside")
  await quiet(() => ship(shipMain, { message: "chore: ship a and new\n\nRefs #1", rest: ["a.txt", "new.txt"] }))
  const origin3 = path.join(path.dirname(w3), "origin.git")
  ok(sh(origin3, "log", "-1", "--format=%s", "main") === "chore: ship a and new", "ship main-only: pushed to main")
  ok(sh(origin3, "show", "main:a.txt") === "a2" && sh(origin3, "show", "main:new.txt") === "n" && sh(origin3, "show", "main:c.txt") === "c", "ship main-only: only the named paths")
  ok(fs.readFileSync(path.join(w3, "c.txt"), "utf8") === "c2 (not mine)\n" && sh(w3, "status", "--porcelain") === " M c.txt", "ship main-only: the other path stays modified")
  out = await quiet(() => ship(shipMain, { message: "chore: again Refs #1", rest: ["a.txt"] }))
  ok(/nothing to commit/.test(out), "ship main-only: nothing to commit")

  // ship, pull-request: a temporary worktree, a pull request, the main checkout untouched
  calls.length = 0
  fs.writeFileSync(path.join(w3, "a.txt"), "a3\n")
  const shipPr = mk(w3, { review: () => {} })
  out = await quiet(() => ship(shipPr, { message: "docs: a three\n\nRefs #7", rest: ["a.txt"] }))
  ok(calls.some((c) => c.startsWith("pr create") && /--label show/.test(c)) && calls.some((c) => /^pr merge .* --auto --squash/.test(c)), "ship pull-request: opened and auto-merge")
  ok(!fs.existsSync(path.join(w3, ".claude", "worktrees")) || fs.readdirSync(path.join(w3, ".claude", "worktrees")).length === 0, "ship pull-request: the temporary worktree is gone")
  ok(sh(origin3, "branch", "--list", "docs/7-*").includes("docs/7-a-three"), "ship pull-request: the branch is on origin")
  ok(sh(origin3, "show", "main:a.txt") === "a2", "ship pull-request: main itself is untouched")
  ok(fs.readFileSync(path.join(w3, "a.txt"), "utf8") === "a3\n" && sh(w3, "branch", "--show-current") === "main", "ship pull-request: the main checkout's files and branch are as they were")

  // finish: refusals first (unmerged, dirty), then the real thing
  const w4 = fresh("finish")
  await quiet(() => start(mk(w4), { _: ["30"], slug: "done", "no-install": true }))
  const wt4 = path.join(w4, ".claude", "worktrees", "feat-30-done")
  commitIn(wt4, "src/z.ts", "export const z = 1\n", "feat: z\n\nRefs #30")
  const view = (state) => mk(w4, { gh: gh({ "pr view": { ok: true, out: JSON.stringify({ state, number: 9 }) } }) })
  await refused(() => finish(view("OPEN"), { _: ["feat/30-done"] }), /not merged/, "finish refuses an unmerged pull request")
  ok(fs.existsSync(wt4) && sh(w4, "branch", "--list", "feat/30-done") !== "", "finish: unmerged removed nothing")
  fs.writeFileSync(path.join(wt4, "scratch.txt"), "wip")
  await refused(() => finish(view("MERGED"), { _: ["feat/30-done"] }), /uncommitted work/, "finish refuses a dirty tree")
  ok(fs.existsSync(path.join(wt4, "scratch.txt")), "finish: dirty removed nothing")
  await refused(() => finish(mk(w4, { gh: gh({ "pr view": { ok: false, err: "no pull requests found" } }) }), { _: ["feat/30-done"] }), /no pull request found/, "finish refuses with no pull request")
  fs.rmSync(path.join(wt4, "scratch.txt"))
  sh(wt4, "push", "-q", "origin", "HEAD:main") // the merge, as a fast-forward
  out = await quiet(() => finish(view("MERGED"), { _: ["feat/30-done"] }))
  ok(!fs.existsSync(wt4), "finish: clean merged worktree removed")
  ok(sh(w4, "branch", "--list", "feat/30-done") === "", "finish: branch deleted with -d")
  ok(fs.existsSync(path.join(w4, "src", "z.ts")), "finish: main fast-forwarded")
  // a merged branch whose commits git cannot see on main is kept, not forced
  await quiet(() => start(mk(w4), { _: ["31"], slug: "squashed", "no-install": true }))
  const wt5 = path.join(w4, ".claude", "worktrees", "feat-31-squashed")
  commitIn(wt5, "src/q.ts", "export const q = 1\n", "feat: q\n\nRefs #31")
  out = await quiet(() => finish(view("MERGED"), { _: ["feat/31-squashed"] }))
  ok(!fs.existsSync(wt5) && sh(w4, "branch", "--list", "feat/31-squashed") !== "" && /kept/.test(out), "finish: an unmerged-looking branch is kept (never -D)")

  // sweep
  const w6 = fresh("sweep")
  await quiet(() => start(mk(w6), { _: ["40"], slug: "s", "no-install": true }))
  fs.writeFileSync(path.join(w6, ".claude", "worktrees", "feat-40-s", "d.txt"), "d")
  out = await quiet(() => sweep(mk(w6, { gh: gh({ "pr list": { ok: true, out: JSON.stringify([{ headRefName: "feat/40-s", number: 5, state: "OPEN" }]) } }) }), { json: true }))
  const sw = JSON.parse(out)
  ok(sw.rows.length === 1 && sw.rows[0].dirty && sw.rows[0].pr.number === 5 && sw.rows[0].stale === false, "sweep lists worktree, pr, dirty")
  ok(fs.existsSync(path.join(w6, ".claude", "worktrees", "feat-40-s")), "sweep deletes nothing")

  fs.rmSync(tmp, { recursive: true, force: true })
  console.log(`flow.mjs: ok (${n} checks)`)
  return 0
}
