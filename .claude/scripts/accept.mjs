#!/usr/bin/env node
// accept.mjs — the accept loop (databayt/kun#214). Closes an issue as completed only when the
// evidence holds, leaves a verdict comment naming each piece, and lets the ledger score it.
//
//   node .claude/scripts/accept.mjs [--repo <r>] [--issue <repo>#<n>[,…]] [--dry-run] [--json] [--test]
//   --auto judges only the finished tasks of the automatic queue (queue + auto + queue:done); sub-tick runs it
//   --passes closes what passes and leaves every HOLD alone: no comment, no reopening; it lists them for a summary
//   --skip <repo>,<repo>#<n> leaves those out (a repo, or one issue)
//   (--issue judges exactly that issue, whatever its labels; with --dry-run it is a read-only probe)
//
// Candidates
//   - open issues labelled status:review across databayt (one search)
//   - issues closed as completed on/after accept.score_from (.claude/issues.json) that carry no
//     verdict comment and were closed by a commit (`Closes #N`): they are REOPENED (never in
//     --dry-run) and judged like the rest
// Never judged: dispatch / long / queue without auto / standing (machine runs credit their PARENT, they never score) and
// anything with an open `challenge` label — both are listed.
//
// Evidence, per issue
//   a  the Acceptance checklist in the body has at least one item and every item is `- [x]`
//   b  a commit on the default branch references the issue (issue timeline), OR a run receipt
//      comment (<!-- kun:receipt -->) with artifacts, OR a closed dispatch/long child that names
//      this issue as its parent
//   c  when a commit exists: the latest referencing commit's status + check-runs are green
//      (no CI at all = pass, with a note)
//   d  a rate: label and a contributor (for: / holder: label or an assignee)
//
// All of it holds -> a verdict comment (marker, PASS, one line per evidence, the dept lead(s),
// the 48 h challenge window), label `accepted`, closed as completed, then
// `ledger.mjs proof --write` for the current month. Anything missing -> a HOLD verdict listing
// exactly what is missing, posted only when it differs from the last verdict (no spam); the issue
// stays open. Points mint only after the challenge window, or at once when a lead who is not
// the contributor labels accepted-by:<lead> (ledger.mjs scoreIssues).
import { execFile, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { parentRefOf, verdictOfComments } from "./ledger.mjs";
import { isProvedReceipt } from "./lib/auto-run.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KUN = path.resolve(HERE, "..", "..");
const ORG = "databayt";
const readJSON = (p, d) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return d;
  }
};
const tax = () => readJSON(path.join(KUN, ".claude", "issues.json"), {});
const team = () => readJSON(path.join(KUN, "departments", "team.json"), { people: [] });

// ── pure logic ──────────────────────────────────────────────────────────────
export function checklist(body = "") {
  const items = [...String(body).matchAll(/^[ \t]*[-*][ \t]+\[([ xX])\]/gm)];
  return { total: items.length, done: items.filter((m) => m[1] !== " ").length };
}
const names = (i) => (i.labels || []).map((l) => (typeof l === "string" ? l : l.name));
export const deptOf = (labels) => (labels.find((l) => l.startsWith("dept:")) || "dept:tech").slice(5);

export const subOf = (labels) => (labels.find((l) => l.startsWith("sub:")) || "").slice(4) || null;

// Who accepts work of a dept (and its sub, when the issue names one: the sub's leads first, then
// the department's), as mentions: @github when the person has an account, else their name.
export function leadsFor(dept, t = team(), sub = null) {
  const of = (d) => (t.people || []).filter((p) => (p.lead_of || []).includes(d));
  const people = [...new Set([...(sub ? of(sub) : []), ...of(dept)])];
  return people.map((p) => (p.github ? `@${p.github}` : p.name || p.login));
}

// Combine a commit's combined status and check-runs: success | failure | pending | cancelled | none.
export function ciState(status, checks) {
  const states = [];
  // A host that answers "Account is blocked" never built the commit: that is about the account, not the code.
  const said = status?.statuses || [];
  const real = said.filter((x) => !/^account is blocked\b/i.test(x.description || ""));
  if (real.length < said.length) for (const x of real) states.push(x.state === "success" || x.state === "pending" ? x.state : "failure");
  else if (status && status.total_count > 0) states.push(status.state === "success" ? "success" : status.state === "pending" ? "pending" : "failure");
  const runs = checks?.check_runs || [];
  for (const r of runs) {
    if (r.status !== "completed") states.push("pending");
    else if (["success", "neutral", "skipped"].includes(r.conclusion)) states.push("success");
    else if (r.conclusion === "cancelled") states.push("cancelled");
    else states.push("failure");
  }
  if (!states.length) return "none";
  if (states.includes("failure")) return "failure";
  if (states.includes("pending")) return "pending";
  if (states.includes("cancelled")) return "cancelled";
  return "success";
}

// A push that comes right after a commit cancels that commit's CI, which says nothing about it. The next commits hold the same
// change, so their CI speaks for it. later: their states, oldest first.
export function supersededCi(ci, later) {
  if (ci !== "cancelled") return ci;
  const said = later.filter((x) => x !== "cancelled" && x !== "none");
  return said.includes("success") ? "success" : said[0] || ci;
}

export const isReceiptWithArtifacts = (body = "") => body.includes("<!-- kun:receipt -->") && (/https?:\/\//.test(body) || /artifacts?/i.test(body));

// f = { repo, number, labels, body, comments[], commits[{sha,url}], ci: "success"|"failure"|"pending"|"none", children[ref], assignees[] }
// -> { skip: reason } | { pass, evidence: [{key, ok, text}], missing: [string] }
export function evaluate(f, tx = tax()) {
  const labels = f.labels;
  const lg = tx.ledger || {};
  const machine = lg.machine || ["dispatch", "long", "queue", "standing"];
  // A sprint task of the automatic queue (queue + auto) is judged like a person's, and on top of that needs the engine's
  // own receipt: its check passed and a separate reviewer agreed. Anyone can type a receipt; only ours counts.
  const auto = labels.includes("queue") && labels.includes("auto");
  const m = labels.find((l) => machine.includes(l) && !(auto && l === "queue"));
  if (m) return { skip: `labelled ${m}: machine runs never score and are never accepted (they credit their parent)` };
  if (labels.includes(lg.challenge || "challenge")) return { skip: "open challenge label" };
  const evidence = [];
  const add = (key, ok, text) => evidence.push({ key, ok, text });
  const cl = checklist(f.body);
  add("checklist", cl.total > 0 && cl.done === cl.total, cl.total === 0 ? "the body has no acceptance checklist (add `## Acceptance` with `- [ ]` items)" : cl.done === cl.total ? `acceptance checklist ${cl.done}/${cl.total} done` : `acceptance checklist ${cl.done}/${cl.total} done: tick or finish the rest`);
  const commits = f.commits || [];
  const receipts = (f.comments || []).filter((c) => isReceiptWithArtifacts(c.body));
  const children = f.children || [];
  const proof = [];
  if (commits.length) proof.push(`${commits.length} commit(s) on the default branch, latest ${commits[commits.length - 1].url || commits[commits.length - 1].sha.slice(0, 7)}`);
  if (receipts.length) proof.push(`run receipt with artifacts (${receipts[receipts.length - 1].html_url || "comment"})`);
  if (children.length) proof.push(`machine run(s) closed as completed: ${children.join(", ")}`);
  add("work", proof.length > 0, proof.length ? proof.join("; ") : "no commit on the default branch references this issue, and no run receipt or finished machine run (put `Refs #N` / `Closes #N` in the commit)");
  if (commits.length) {
    const ci = f.ci || "none";
    add("ci", ci === "success" || ci === "none", ci === "success" ? "CI is green on the latest referencing commit" : ci === "none" ? "no CI is configured for the latest referencing commit (passes, noted)" : `CI is ${ci} on the latest referencing commit`);
  }
  if (auto) {
    const proved = (f.comments || []).some((c) => (tx.accept?.receipt_authors || tx.accept?.verdict_authors || []).includes(c.user?.login) && isProvedReceipt(c.body));
    add("review", proved, proved ? "the task's check passed and a separate reviewer agreed" : "no engine receipt says that the check passed and a separate reviewer agreed: a person closes this one");
  }
  const rate = labels.find((l) => l.startsWith(lg.rate_prefix || "rate:") || l.startsWith("cu:"));
  const who = labels.find((l) => l.startsWith(lg.holder_prefix || "holder:") || l.startsWith(lg.for_prefix || "for:")) || ((f.assignees || []).length ? "assignee" : null);
  add("ledger", !!rate && !!who, rate && who ? `rated (${rate}) and held by ${who === "assignee" ? f.assignees.map((a) => a.login || a).join(", ") : who}` : `${!rate ? "no rate: label" : ""}${!rate && !who ? " and " : ""}${!who ? "no for:/holder: label or assignee" : ""}`);
  const missing = evidence.filter((e) => !e.ok).map((e) => e.text);
  return { pass: missing.length === 0, evidence, missing };
}

export function buildVerdict(res, f, tx = tax(), t = team()) {
  const marker = tx.accept?.verdict_marker || "<!-- kun:accept-verdict -->";
  const hours = tx.accept?.challenge_window_hours ?? 48;
  const leads = leadsFor(deptOf(f.labels), t, subOf(f.labels));
  const who = leads.length ? leads.join(", ") : "the department lead";
  const lines = [marker];
  if (res.pass) {
    lines.push("**PASS** — every piece of evidence holds:", "");
    for (const e of res.evidence) lines.push(`- [x] ${e.text}`);
    lines.push("", `${who}: this is closed as completed. Anyone may add the \`challenge\` label within ${hours} h to hold it; points mint after that window, or at once when a lead other than the contributor labels \`accepted-by:<lead>\`.`);
  } else {
    lines.push("**HOLD** — kept open; still missing:", "");
    for (const e of res.evidence) lines.push(`- [${e.ok ? "x" : " "}] ${e.text}`);
    lines.push("", `${who}: nothing to do until the box(es) above are ticked; this loop judges again on its next pass.`);
  }
  return lines.join("\n");
}

// A HOLD already posted word for word is not posted again.
export function sameAsLast(comments, body, marker) {
  const last = [...(comments || [])].reverse().find((c) => String(c.body || "").includes(marker));
  return !!last && String(last.body).trim() === body.trim();
}

// Is this issue left out by --skip? An entry is a whole repo or one issue.
export const isSkipped = (c, list) => String(list || "").split(",").map((x) => x.trim().replace(/^databayt\//, "")).some((x) => x && (x === c.repo || x === `${c.repo}#${c.number}`));

// ── GitHub (read) ───────────────────────────────────────────────────────────
function gh(args, input) {
  const r = spawnSync("gh", args, { encoding: "utf8", input, timeout: 60000, maxBuffer: 1 << 26 });
  if (r.error || r.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")}: ${String(r.stderr || r.error?.message || "failed").trim().split("\n")[0]}`);
  return r.stdout;
}
const api = (p, ...more) => JSON.parse(gh(["api", "-X", "GET", p, "-F", "per_page=100", ...more]) || "null");
// The same read without blocking: judging an issue is mostly waiting for GitHub, so a few are read at once.
const execFileP = promisify(execFile);
async function read(p) {
  try {
    const { stdout } = await execFileP("gh", ["api", "-X", "GET", p, "-F", "per_page=100"], { encoding: "utf8", timeout: 60000, maxBuffer: 1 << 26 });
    return JSON.parse(stdout || "null");
  } catch (e) {
    throw new Error(`gh api: ${String(e.stderr || e.message || "failed").trim().split("\n")[0]}`);
  }
}
const defaults = new Map();
function defaultBranch(repo) {
  if (!defaults.has(repo)) defaults.set(repo, read(`repos/${ORG}/${repo}`).then((r) => r.default_branch));
  return defaults.get(repo);
}
// At most `n` at a time, results in the order asked. A failure is returned as { error }, never thrown.
export async function pooled(list, n, fn) {
  const out = new Array(list.length);
  let next = 0;
  const lane = async () => {
    while (next < list.length) {
      const i = next++;
      try {
        out[i] = await fn(list[i]);
      } catch (error) {
        out[i] = { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, lane));
  return out;
}
// Is the commit part of the default branch's history?
async function onDefault(repo, sha) {
  try {
    const c = await read(`repos/${ORG}/${repo}/compare/${sha}...${await defaultBranch(repo)}`);
    return c.status === "ahead" || c.status === "identical";
  } catch {
    return false;
  }
}

async function gather(c) {
  const t = tax();
  const machine = t.ledger?.machine || ["dispatch", "long", "queue", "standing"];
  const base = `repos/${ORG}/${c.repo}/issues/${c.number}`;
  const [comments, timeline] = await Promise.all([read(`${base}/comments`), read(`${base}/timeline`)]);
  const seen = new Set();
  const commits = [];
  const children = [];
  for (const e of timeline || []) {
    const sha = e.event === "referenced" || e.event === "closed" ? e.commit_id : null;
    if (sha && !seen.has(sha)) {
      seen.add(sha);
      const m = /repos\/([^/]+)\/([^/]+)\/commits\//.exec(e.commit_url || "");
      const repo = m ? m[2] : c.repo;
      if (!m || m[1] === ORG) commits.push({ sha, repo, url: `https://github.com/${ORG}/${repo}/commit/${sha}`, at: e.created_at });
    }
    const src = e.event === "cross-referenced" ? e.source?.issue : null;
    if (src && src.state === "closed" && (src.state_reason || "completed") === "completed" && (src.labels || []).some((l) => machine.includes(l.name))) {
      const pr = parentRefOf(src.body || "");
      if (pr === `${c.repo}#${c.number}`) children.push(`${(src.repository_url || "").split("/").pop()}#${src.number}`);
    }
  }
  const landed = [];
  for (const k of commits) landed.push(await onDefault(k.repo, k.sha));
  const good = commits.filter((_, i) => landed[i]).slice(-10);
  let ci = "none";
  if (good.length) {
    const last = good[good.length - 1];
    try {
      const stateOf = async (sha) => ciState(...(await Promise.all([read(`repos/${ORG}/${last.repo}/commits/${sha}/status`), read(`repos/${ORG}/${last.repo}/commits/${sha}/check-runs`)])));
      ci = await stateOf(last.sha);
      if (ci === "cancelled") {
        const newest = (await read(`repos/${ORG}/${last.repo}/commits`)).map((x) => x.sha);
        ci = supersededCi(ci, await Promise.all(newest.slice(0, Math.max(0, newest.indexOf(last.sha))).reverse().slice(0, 8).map(stateOf)));
      }
    } catch {
      ci = "none";
    }
  }
  return { ...c, comments, commits: good, ci, children, closedByCommit: (timeline || []).filter((e) => e.event === "closed").pop()?.commit_id || null };
}

function candidates(onlyRepo, from, only = null, autoOnly = false) {
  if (only) {
    return only.split(",").map((ref) => {
      const [repo, n] = ref.trim().replace(/^databayt\//, "").split("#");
      const i = api(`repos/${ORG}/${repo}/issues/${n}`);
      return { repo, number: Number(n), title: i.title, labels: names(i), body: i.body || "", assignees: i.assignees || [], state: i.state, url: i.html_url, closedAt: i.closed_at };
    });
  }
  const out = [];
  const raw = JSON.parse(gh(["search", "issues", "--owner", ORG, "--state", "open", "--label", "status:review", ...(autoOnly ? ["--label", "queue", "--label", "auto", "--label", "queue:done"] : []), "--limit", "200", "--json", "repository,number,title,labels,body,assignees,state,url"]) || "[]");
  for (const i of raw) out.push({ repo: i.repository.name, number: i.number, title: i.title, labels: names(i), body: i.body || "", assignees: i.assignees || [], state: "open", url: i.url });
  if (!autoOnly && from && from <= new Date().toISOString().slice(0, 10)) {
    const q = `org:${ORG} is:issue is:closed reason:completed closed:>=${from}`;
    const items = api("search/issues", "-f", `q=${q}`).items || [];
    for (const i of items) {
      const repo = i.repository_url.split("/").pop();
      const labels = names(i);
      if (labels.includes("accepted") || labels.some((l) => l.startsWith("accepted-by:")) || labels.some((l) => (tax().ledger?.machine || []).includes(l))) continue;
      out.push({ repo, number: i.number, title: i.title, labels, body: i.body || "", assignees: i.assignees || [], state: "closed", url: i.html_url, closedAt: i.closed_at });
    }
  }
  return out.filter((c) => !onlyRepo || c.repo === onlyRepo);
}

// ── GitHub (write) ──────────────────────────────────────────────────────────
const issueArgs = (c) => [String(c.number), "--repo", `${ORG}/${c.repo}`];
const comment = (c, body) => gh(["issue", "comment", ...issueArgs(c), "--body-file", "-"], body);
const tryGh = (args) => {
  try {
    gh(args);
    return true;
  } catch {
    return false;
  }
};

async function run(opts) {
  const tx = tax();
  const t = team();
  const marker = tx.accept?.verdict_marker || "<!-- kun:accept-verdict -->";
  const results = [];
  let passes = 0;
  // Reads run five at a time; judging and every write stay one by one, in order.
  const list = candidates(opts.repo, tx.accept?.score_from, opts.only, opts.auto).filter((c) => !isSkipped(c, opts.skip));
  const facts = await pooled(list, 5, gather);
  for (const [n, c] of list.entries()) {
    const id = `${c.repo}#${c.number}`;
    try {
      const f = facts[n];
      if (f.error) throw f.error;
      if (c.state === "closed") {
        // judged already (a verdict exists) or not closed by a commit: leave it alone
        if (verdictOfComments(f.comments, marker, tx.accept?.verdict_authors) || !f.closedByCommit) continue;
      }
      const res = evaluate(f, tx);
      if (res.skip) {
        results.push({ issue: id, state: c.state, result: "skipped", why: res.skip });
        continue;
      }
      const body = buildVerdict(res, f, tx, t);
      const row = { issue: id, state: c.state, result: res.pass ? "PASS" : "HOLD", missing: res.missing, evidence: res.evidence.map((e) => e.text), posted: false };
      if (!opts.dryRun && !(opts.passesOnly && !res.pass)) {
        if (c.state === "closed" && !res.pass) {
          tryGh(["issue", "reopen", ...issueArgs(c)]);
          tryGh(["issue", "edit", ...issueArgs(c), "--add-label", "status:review"]);
          row.reopened = true;
        } else if (c.state === "closed") row.reopened = false; // passing and already closed: comment + label only
        if (res.pass) {
          comment(c, body);
          tryGh(["issue", "edit", ...issueArgs(c), "--add-label", "accepted"]);
          tryGh(["issue", "edit", ...issueArgs(c), "--remove-label", "status:review"]);
          if (c.state === "open") gh(["issue", "close", ...issueArgs(c), "--reason", "completed"]);
          row.posted = true;
          passes++;
        } else if (opts.auto && f.ci === "pending") row.why = "CI is still running: judged on a later pass"; // every 15 minutes, so no comment
        else if (!sameAsLast(f.comments, body, marker)) {
          comment(c, body);
          row.posted = true;
        }
      }
      results.push(row);
    } catch (e) {
      results.push({ issue: id, state: c.state, result: "error", why: e.message });
    }
  }
  let proof = null;
  const proofArgs = [path.join(HERE, "ledger.mjs"), "proof", "--write", "--month", new Date().toISOString().slice(0, 7)];
  if (!opts.dryRun && passes > 0 && (opts.only || opts.auto)) {
    // The proof reads the whole month and takes minutes. Whoever judged one issue (a plan's next step) waits for the verdict only.
    spawn("node", proofArgs, { detached: true, stdio: "ignore" }).unref();
    proof = "started in the background";
  } else if (!opts.dryRun && passes > 0) {
    const r = spawnSync("node", proofArgs, { encoding: "utf8" });
    proof = (r.stdout || r.stderr || "").trim().split("\n").slice(-2).join(" | ");
  }
  return { dryRun: !!opts.dryRun, results, passes, proof };
}

// ── tests ───────────────────────────────────────────────────────────────────
async function test() {
  const fails = [];
  const ok = (name, c) => {
    console.log(`${c ? "ok  " : "FAIL"} ${name}`);
    if (!c) fails.push(name);
  };
  const tx = { ledger: { rate_prefix: "rate:", for_prefix: "for:", holder_prefix: "holder:", machine: ["dispatch", "long", "queue", "standing"], challenge: "challenge" }, accept: { verdict_marker: "<!-- kun:accept-verdict -->", challenge_window_hours: 48 } };
  const t = { people: [{ login: "abdout", name: "Abdout", github: "abdout", lead_of: ["tech"] }, { login: "abobaker", name: "Abobaker", github: null, lead_of: ["business"] }] };
  const good = { repo: "kun", number: 1, labels: ["P1", "rate:3", "for:aseel", "dept:tech"], body: "## Acceptance\n- [x] a\n- [X] b", comments: [], commits: [{ sha: "abcdef1234", url: "https://github.com/databayt/kun/commit/abcdef1" }], ci: "success", assignees: [] };
  ok("checklist counts boxes", JSON.stringify(checklist("- [x] a\n  * [ ] b\ntext")) === '{"total":2,"done":1}' && checklist("none").total === 0);
  const r1 = evaluate(good, tx);
  ok("all evidence -> pass", r1.pass && r1.evidence.length === 4);
  ok("empty checklist holds", !evaluate({ ...good, body: "no list" }, tx).pass);
  ok("an unticked box holds", /1\/2/.test(evaluate({ ...good, body: "- [x] a\n- [ ] b" }, tx).missing[0]));
  ok("no commit, receipt or child holds", !evaluate({ ...good, commits: [] }, tx).pass);
  ok("a receipt with artifacts replaces the commit", evaluate({ ...good, commits: [], comments: [{ body: "<!-- kun:receipt -->\nartifacts: https://x/y.png" }] }, tx).pass);
  ok("a receipt with no artifacts does not", !evaluate({ ...good, commits: [], comments: [{ body: "<!-- kun:receipt -->\ndone" }] }, tx).pass);
  ok("a closed machine child is evidence", evaluate({ ...good, commits: [], children: ["kun#9"] }, tx).pass);
  ok("red CI holds, no CI passes with a note", !evaluate({ ...good, ci: "failure" }, tx).pass && evaluate({ ...good, ci: "none" }, tx).pass && evaluate({ ...good, ci: "none" }, tx).evidence.some((e) => /passes, noted/.test(e.text)));
  ok("a cancelled run is no verdict: the next commits' CI speaks", ciState({ total_count: 0 }, { check_runs: [{ status: "completed", conclusion: "success" }, { status: "completed", conclusion: "cancelled" }] }) === "cancelled" && supersededCi("cancelled", ["cancelled", "failure", "success"]) === "success" && supersededCi("cancelled", ["none", "pending"]) === "pending" && supersededCi("cancelled", ["failure"]) === "failure" && supersededCi("cancelled", []) === "cancelled" && supersededCi("failure", ["success"]) === "failure" && !evaluate({ ...good, ci: "cancelled" }, tx).pass);
  ok("pending CI holds", !evaluate({ ...good, ci: "pending" }, tx).pass);
  ok("no rate holds", /no rate/.test(evaluate({ ...good, labels: ["for:x"] }, tx).missing[0]));
  ok("no contributor holds; an assignee is enough", !evaluate({ ...good, labels: ["rate:2"] }, tx).pass && evaluate({ ...good, labels: ["rate:2"], assignees: [{ login: "x" }] }, tx).pass);
  ok("machine labels are skipped", !!evaluate({ ...good, labels: [...good.labels, "long"] }, tx).skip && !!evaluate({ ...good, labels: [...good.labels, "dispatch"] }, tx).skip);
  const tq = { ...tx, accept: { ...tx.accept, verdict_authors: ["abdout"] } };
  const proof = "<!-- kun:receipt -->\n<!-- kun:auto-review check=pass; review=approve -->\nArtifacts: https://x/y";
  const autoIssue = (login, body) => ({ ...good, labels: [...good.labels, "queue", "auto"], comments: [{ body, user: { login } }] });
  ok("an automatic task passes on the engine's receipt", evaluate(autoIssue("abdout", proof), tq).pass);
  ok("and holds on nothing, on a stranger's receipt, on one with no check", !evaluate(autoIssue("abdout", "done"), tq).pass && !evaluate(autoIssue("eve", proof), tq).pass && !evaluate(autoIssue("abdout", proof.replace("check=pass", "check=none")), tq).pass);
  const tw = { ...tq, accept: { ...tq.accept, receipt_authors: ["abdout", "moedck"] } };
  ok("a queue computer's receipt counts, and still not a stranger's", evaluate(autoIssue("moedck", proof), tw).pass && !evaluate(autoIssue("moedck", proof), tq).pass && !evaluate(autoIssue("eve", proof), tw).pass);
  ok("a queue issue without auto, or an automatic container, is still skipped", !!evaluate({ ...good, labels: [...good.labels, "queue"] }, tq).skip && !!evaluate({ ...good, labels: [...good.labels, "auto", "standing"] }, tq).skip);
  ok("a standing issue is skipped even with a rate label", /standing/.test(evaluate({ ...good, labels: [...good.labels, "standing"] }, tx).skip || ""));
  ok("a challenge label is skipped", /challenge/.test(evaluate({ ...good, labels: [...good.labels, "challenge"] }, tx).skip));
  ok("ci: status and checks combine", ciState({ total_count: 1, state: "success" }, { check_runs: [{ status: "completed", conclusion: "success" }] }) === "success" && ciState({ total_count: 0 }, { check_runs: [] }) === "none" && ciState({ total_count: 1, state: "success" }, { check_runs: [{ status: "completed", conclusion: "failure" }] }) === "failure" && ciState(null, { check_runs: [{ status: "in_progress" }] }) === "pending" && ciState({ total_count: 1, state: "pending" }, null) === "pending");
  const vercel = (description, state = "failure") => ({ context: "Vercel", state, description });
  const said = (...statuses) => ({ total_count: statuses.length, state: "failure", statuses });
  const run1 = (conclusion) => ({ check_runs: [{ status: "completed", conclusion }] });
  ok("ci: a blocked host account is no verdict; a failed build and a failed test still are", ciState(said(vercel("Account is blocked.")), run1("success")) === "success" && ciState(said(vercel("Account is blocked.")), { check_runs: [] }) === "none" && ciState(said(vercel("Account is blocked.")), run1("failure")) === "failure" && ciState(said(vercel("Deployment has failed")), run1("success")) === "failure" && ciState(said(vercel("Account is blocked."), vercel("Deployment has failed")), run1("success")) === "failure");
  ok("leads: @github when set, else the name", leadsFor("tech", t).join() === "@abdout" && leadsFor("business", t).join() === "Abobaker" && leadsFor("video", t).length === 0);
  const ts = { people: [...t.people, { login: "huwaida", name: "Huwaida", github: null, lead_of: ["coordination"] }] };
  ok("leads: a sub's leads first, then the department's", leadsFor("business", ts, "coordination").join() === "Huwaida,Abobaker" && leadsFor("business", ts).join() === "Abobaker");
  const pass = buildVerdict(r1, good, tx, t);
  ok("PASS verdict: marker first, PASS, evidence lines, lead, window", pass.startsWith(tx.accept.verdict_marker) && /\*\*PASS\*\*/.test(pass) && pass.split("\n").filter((l) => l.startsWith("- [x]")).length === 4 && /@abdout/.test(pass) && /48 h/.test(pass));
  const hold = buildVerdict(evaluate({ ...good, commits: [] }, tx), { ...good, labels: ["rate:1", "for:x", "dept:business"] }, tx, t);
  ok("HOLD verdict lists what is missing and mentions by name when no account", /\*\*HOLD\*\*/.test(hold) && /- \[ \] no commit/.test(hold) && /Abobaker/.test(hold) && !/@Abobaker/.test(hold));
  ok("verdict_of reads what the ledger reads", verdictOfComments([{ body: pass }], tx.accept.verdict_marker) === "PASS" && verdictOfComments([{ body: hold }], tx.accept.verdict_marker) === "HOLD");
  ok("a HOLD is not posted twice", sameAsLast([{ body: hold }], hold, tx.accept.verdict_marker) && !sameAsLast([{ body: hold }], hold + "x", tx.accept.verdict_marker) && !sameAsLast([], hold, tx.accept.verdict_marker));
  ok("--skip leaves out a repo or one issue, and nothing that only looks like it", isSkipped({ repo: "bizra", number: 4 }, "bizra,mkan#165") && isSkipped({ repo: "mkan", number: 165 }, "bizra, databayt/mkan#165") && !isSkipped({ repo: "mkan", number: 16 }, "bizra,mkan#165") && !isSkipped({ repo: "mkan", number: 165 }, null));
  let most = 0;
  let busy = 0;
  const got = await pooled([30, 5, 1, 10], 2, async (ms) => {
    most = Math.max(most, ++busy);
    await new Promise((done) => setTimeout(done, ms));
    busy--;
    if (ms === 1) throw new Error("no");
    return ms;
  });
  ok("reads are pooled: in order, never more than asked, a failure stays with its own issue", most === 2 && got[0] === 30 && got[1] === 5 && got[2].error.message === "no" && got[3] === 10);
  ok("a changed HOLD is posted after a PASS-free history", !sameAsLast([{ body: "hello" }], hold, tx.accept.verdict_marker));
  return fails.length === 0;
}

// ── main ────────────────────────────────────────────────────────────────────
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes("--test")) process.exit((await test()) ? 0 : 1);
  const flag = (n) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : null);
  try {
    const out = await run({ repo: flag("repo"), only: flag("issue"), auto: argv.includes("--auto"), passesOnly: argv.includes("--passes"), skip: flag("skip"), dryRun: argv.includes("--dry-run") });
    if (argv.includes("--json")) console.log(JSON.stringify(out, null, 1));
    else {
      console.log(`accept${out.dryRun ? " (dry run: nothing posted, closed or reopened)" : ""} — ${out.results.length} candidate(s), ${out.results.filter((r) => r.result === "PASS").length} PASS, ${out.results.filter((r) => r.result === "HOLD").length} HOLD, ${out.results.filter((r) => r.result === "skipped").length} skipped`);
      for (const r of out.results) {
        console.log(`  ${r.issue.padEnd(22)} ${r.result.padEnd(8)} ${r.state}${r.posted ? "  (posted)" : ""}`);
        for (const m of r.missing || []) console.log(`      missing: ${m}`);
        if (r.why) console.log(`      ${r.why}`);
      }
      if (out.proof) console.log(`ledger proof: ${out.proof}`);
    }
  } catch (e) {
    console.error(`accept: ${e.message}`);
    process.exit(1);
  }
}
