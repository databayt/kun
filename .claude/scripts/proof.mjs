#!/usr/bin/env node
// proof.mjs — checks for work whose result is not code (databayt/kun#571). A task names one of these as its `## Check`; it
// exits 0 only when the thing exists. It proves that the work is there; the separate reviewer judges whether it is good.
//
//   node .claude/scripts/proof.mjs comments <repo> <n,n,…> --since <YYYY-MM-DD> [--has "<word>"]   every issue has a comment of
//        this account since that day (a prompt or an engine comment does not count), with the word in it
//   node .claude/scripts/proof.mjs issue <repo> --label <a,b> --since <day> [--has "<word>"]       such an issue was opened
//   node .claude/scripts/proof.mjs stamps <tier,tier> --since <day>       engine.json sync carries a day since then; only read
//   node .claude/scripts/proof.mjs --test
//
// Outside kun call it as `node ~/kun/.claude/scripts/proof.mjs …`. Reads only. Node built-ins only.
import { spawnSync } from "node:child_process"
import fs from "node:fs"

const ENGINE = /^\s*(?:<!-- kun|Gabriel[:( ]|Not ready for the automatic)/
const since = (at, day) => String(at ?? "").slice(0, 10) >= day
export const commented = (comments, me, day, word) => comments.some((c) => c.login === me && since(c.at, day) && !ENGINE.test(c.body) && (!word || c.body.toLowerCase().includes(word.toLowerCase())))
export const opened = (issues, labels, day, word) => issues.some((i) => since(i.at, day) && i.labels.some((l) => labels.includes(l)) && (!word || `${i.title}\n${i.body}`.toLowerCase().includes(word.toLowerCase())))
export const unstamped = (sync, tiers, day, today) => tiers.filter((t) => !(typeof sync?.[t] === "string" && since(sync[t], day) && sync[t] <= today))

const gh = (args) => {
  const r = spawnSync("gh", args, { encoding: "utf8", maxBuffer: 1 << 26, timeout: 60000 })
  if (r.status !== 0) throw new Error("gh: " + String(r.stderr || r.error?.message).trim().slice(0, 200))
  return r.stdout.trim()
}
const lines = (s) => s.split("\n").filter(Boolean).map((l) => JSON.parse(l))
function test() {
  const fails = []
  const ok = (name, c) => (console.log((c ? "ok   " : "FAIL ") + name), c || fails.push(name))
  const cs = [{ login: "me", at: "2026-12-20T00:00:00Z", body: "PASS" }, { login: "eve", at: "2026-12-28T00:00:00Z", body: "PASS" }, { login: "me", at: "2026-12-28T00:00:00Z", body: "<!-- kun-prompt -->\nPASS" }]
  ok("an old comment, a stranger's and the prompt do not count", !commented(cs, "me", "2026-12-27", null))
  ok("mine since the day counts, with its word", commented([...cs, { login: "me", at: "2026-12-27T09:00:00Z", body: "Verdict: fail" }], "me", "2026-12-27", "verdict") && !commented([...cs, { login: "me", at: "2026-12-27T09:00:00Z", body: "hello" }], "me", "2026-12-27", "verdict"))
  const is = [{ at: "2026-12-28", labels: ["qa-blocked"], title: "QA exams", body: "" }]
  ok("an issue counts by day, label and word", opened(is, ["qa-signoff", "qa-blocked"], "2026-12-27", "exams") && !opened(is, ["qa-signoff"], "2026-12-27", null) && !opened(is, ["qa-blocked"], "2026-12-29", null))
  ok("a stamp must be a day in the range, not the future", unstamped({ a: "2026-12-28", b: "2026-11-01", c: "2027-05-01", d: null }, ["a", "b", "c", "d"], "2026-12-27", "2026-12-28").join() === "b,c,d")
  console.log(fails.length ? `proof: ${fails.length} failed` : "proof: all passed")
  return fails.length === 0
}
function main() {
  const argv = process.argv.slice(2)
  if (argv.includes("--test")) process.exit(test() ? 0 : 1)
  const flag = (n) => (argv.includes("--" + n) ? argv[argv.indexOf("--" + n) + 1] : null)
  const [kind, a, b] = argv
  const day = flag("since")
  if (!["comments", "issue", "stamps"].includes(kind) || !a || !/^\d{4}-\d\d-\d\d$/.test(day ?? "")) { console.error("usage: proof.mjs comments|issue|stamps … --since YYYY-MM-DD (see the header)"); process.exit(2) }
  let missing
  if (kind === "stamps") missing = unstamped(JSON.parse(fs.readFileSync(".claude/engine.json", "utf8")).sync, a.split(","), day, new Date().toISOString().slice(0, 10)).map((t) => `sync.${t} has no stamp since ${day}`)
  else if (kind === "comments") {
    const me = gh(["api", "user", "-q", ".login"])
    missing = String(b).split(",").filter((n) => !commented(lines(gh(["api", `repos/databayt/${a}/issues/${Number(n)}/comments?per_page=100`, "--paginate", "-q", ".[] | {login: .user.login, at: .created_at, body}"])), me, day, flag("has"))).map((n) => `${a}#${n} has no such comment since ${day}`)
  } else {
    const labels = String(flag("label")).split(",")
    const is = labels.flatMap((l) => lines(gh(["api", `repos/databayt/${a}/issues?state=all&since=${day}T00:00:00Z&per_page=100&labels=${encodeURIComponent(l)}`, "-q", ".[] | {at: .created_at, title, body: (.body // \"\"), labels: [.labels[].name]}"])))
    missing = opened(is, labels, day, flag("has")) ? [] : [`no ${labels.join(" or ")} issue in ${a} since ${day}`]
  }
  console.log(missing.length ? missing.join("\n") : "proof: it is there")
  process.exit(missing.length ? 1 : 0)
}
if (process.argv[1]?.endsWith("proof.mjs")) main()
