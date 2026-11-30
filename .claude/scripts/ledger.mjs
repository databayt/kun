#!/usr/bin/env node
// ledger.mjs — the share-economy ledger: who did what, and how one month's money is shared.
//
//   node .claude/scripts/ledger.mjs scores [--month 2026-11] [--json]
//       accepted, rated tasks per person across the databayt org (one GitHub search)
//   node .claude/scripts/ledger.mjs split --money 1600 [--salaries <file>] [--month 2026-11]
//       the salary waterfall for one month's team money; what is left above every salary
//       is shared by that month's scores
//   node .claude/scripts/ledger.mjs statement --month 2026-11 --revenue 4000 --costs 900
//       the whole sheet: community pool, needs fund, the split, the scores
//   node .claude/scripts/ledger.mjs scores --json
//       the same scores as JSON: people by login with each task, the total, and what was skipped
//   node .claude/scripts/ledger.mjs proof [--month 2026-11] [--write]
//       one tamper-evident line per accepted, rated issue, appended to ledger/<year>.jsonl
//       (without --write it only prints the lines it would add; it never rewrites a line)
//   node .claude/scripts/ledger.mjs proof --verify [file]
//       replays the hash chain; prints "ok: N lines" or the first broken line (exit 1)
//   node .claude/scripts/ledger.mjs --test
//       the worked example from the contract page, to the dollar, plus the acceptance rules
//
// The rule is not invented here. It is the one the team can read on the contract page
// (hogwarts content/docs-en/shared-economy.mdx):
//   - 5% of revenue goes to the community pool; 2.5% of net profit to the needs fund.
//   - The money left after running costs and the pool is split equally. Whoever's equal
//     share is more than their written salary gets the salary and steps out; the rest is
//     split again among the others, lowest salary met first, until every salary is met.
//   - What is left above every salary is shared by score. That last step is a proposal the
//     team agrees on before the first month it applies.
//   - A score is the sum of a person's accepted tasks. Every task carries its rate before
//     anyone starts it (a `rate:<n>` label on the issue); it counts when it is accepted.
//   - Accepted means a person said yes: the issue was closed as completed AND the one who
//     closed it is in ledger.closers (empty list = anyone). A machine that closes its own
//     issue cannot mint points. Issues labelled dispatch, long or queue never score.
//   - The contributor is the assignee; with none, the login in a holder:<login> label; with
//     none, for:<login> (a teammate may have no GitHub account). One task, one rate, shared.
//   - Every accepted issue leaves one line in ledger/<year>.jsonl, each carrying the hash of
//     the line before it, so a changed or removed line breaks the chain.
//
// It is an accrual ledger, not payroll: it shows what the rule gives; paying follows revenue.
// Zero tokens. Percentages and label names are policy in engine.json → ledger. Salaries are
// private: they live in a file on the owner's machine (ledger.salaries_file), never in git.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { loadSprints, currentSprint } from "./sprint.mjs";

const HOME = os.homedir();
const KUN = process.env.KUN_DIR || path.join(HOME, "kun");
const readJSON = (p, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return d;
  }
};
export function policy() {
  const l = readJSON(path.join(KUN, ".claude/engine.json"), {}).ledger || {};
  return {
    org: l.org || "databayt",
    pool_pct: l.pool_pct ?? 5,
    needs_fund_pct: l.needs_fund_pct ?? 2.5,
    rate_labels: l.rate_labels || ["rate:", "cu:"],
    require_label: l.require_label || null,
    salaries_file: (l.salaries_file || "~/.claude/state/team/salaries.json").replace(/^~/, HOME),
    people: l.people || {},
    closers: Array.isArray(l.closers) ? l.closers : [], // empty = anyone may accept
    skip_labels: Array.isArray(l.skip_labels) ? l.skip_labels : ["dispatch", "long", "queue"],
    proof_dir: l.proof_dir || "ledger",
    since: /^\d{4}-\d{2}-\d{2}$/.test(l.since || "") ? l.since : "2026-01-01", // where "all time" starts
  };
}
const round = (x) => Math.round(x * 100) / 100;

// ── the split ──────────────────────────────────────────────────────────────
// salaries: { name: monthly amount }. Returns each person's share, who had their salary met,
// and what is left above every salary.
export function split(money, salaries) {
  const paid = {};
  const met = [];
  let left = Math.max(0, Number(money) || 0);
  let active = Object.keys(salaries).filter((n) => Number(salaries[n]) > 0);
  const unwritten = Object.keys(salaries).filter((n) => !(Number(salaries[n]) > 0));
  for (const n of active) paid[n] = 0;
  while (active.length && left > 0) {
    const share = left / active.length;
    const capped = active.filter((n) => salaries[n] <= share + 1e-9);
    if (!capped.length) {
      for (const n of active) paid[n] = share;
      left = 0;
      break;
    }
    for (const n of capped) {
      paid[n] = salaries[n];
      left -= salaries[n];
      met.push(n);
    }
    active = active.filter((n) => !capped.includes(n));
  }
  return { paid: Object.fromEntries(Object.entries(paid).map(([k, v]) => [k, round(v)])), met, above: active.length ? 0 : round(left), unwritten };
}
export function byScore(amount, scores) {
  const total = Object.values(scores).reduce((a, b) => a + b, 0);
  if (!(amount > 0) || !(total > 0)) return {};
  return Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, round((amount * v) / total)]));
}

// ── the scores ─────────────────────────────────────────────────────────────
function monthRange(month) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${month}-01`, `${month}-${String(last).padStart(2, "0")}`];
}
const labelNames = (i) => (i.labels || []).map((l) => (typeof l === "string" ? l : l.name));
const loginOf = (x) => (typeof x === "string" ? x : x.login);
const idOf = (i) => (i.repo ? `${i.repo}#${i.number}` : `#${i.number ?? "?"}`);
// assignees first; a teammate without a GitHub account is a holder:<login> or for:<login> label
export function contributors(i, labels = labelNames(i)) {
  const who = (i.assignees || []).map(loginOf);
  if (who.length) return who;
  for (const p of ["holder:", "for:"]) {
    const l = labels.find((x) => x.startsWith(p) && x.length > p.length);
    if (l) return [l.slice(p.length)];
  }
  return [];
}
// closerOf(issue) → a login, or { login, commit_id }, or null. Tests pass a map; the real one asks GitHub.
export function scoreIssues(issues, pol, closerOf = null) {
  const people = {};
  const accepted = [];
  const skipped = [];
  const skipLabels = pol.skip_labels || ["dispatch", "long", "queue"];
  const closers = pol.closers || [];
  let unrated = 0;
  for (const i of issues) {
    const labels = labelNames(i);
    const id = idOf(i);
    if (pol.require_label && !labels.includes(pol.require_label)) continue;
    const hit = labels.find((l) => skipLabels.includes(l));
    if (hit) {
      skipped.push({ issue: id, why: `labelled ${hit}: machine work never scores` });
      continue;
    }
    const rateLabel = labels.find((l) => pol.rate_labels.some((p) => l.startsWith(p)));
    const rate = rateLabel ? Number(rateLabel.split(":")[1]) : NaN;
    const who = contributors(i, labels);
    if (!(rate > 0) || !who.length) {
      unrated++;
      skipped.push({ issue: id, why: !(rate > 0) ? "no rate label" : "no assignee, holder or for label" });
      continue;
    }
    const c = closerOf ? closerOf(i) : null;
    const closer = c && typeof c === "object" ? c.login : c || null;
    if (closers.length && !closers.includes(closer)) {
      skipped.push({ issue: id, why: closer ? `closed by ${closer}, not an accepted closer` : "closer unknown, so not accepted" });
      continue;
    }
    const share = round(rate / who.length);
    for (const login of who) {
      const name = pol.people[login] || login;
      people[name] ||= { login, name, score: 0, tasks: [] };
      people[name].score = round(people[name].score + rate / who.length); // one task, one rate: shared by its assignees
      people[name].tasks.push({ issue: id, rate, share });
    }
    accepted.push({ issue: id, rate, people: who, closed_at: i.closed_at || null, closed_by: closer, ref: (c && typeof c === "object" && c.commit_id) || null, _i: i });
  }
  return { people, unrated, counted: accepted.length, accepted, skipped };
}
function gh(args) {
  const r = spawnSync("gh", args, { encoding: "utf8", timeout: 60000, maxBuffer: 1 << 26, windowsHide: true });
  if (r.status !== 0) throw new Error(`gh ${args[1] || ""} failed: ${(r.stderr || "").slice(0, 200)}`);
  return JSON.parse(r.stdout || "[]");
}
// The real closer: the actor of the last "closed" event on the issue (a reopen and re-close counts the last).
export function ghCloser(org) {
  return (i) => {
    let last = null;
    for (let page = 1; page <= 10; page++) {
      const ev = gh(["api", "-X", "GET", `repos/${org}/${i.repo}/issues/${i.number}/events`, "-F", "per_page=100", "-F", `page=${page}`]);
      for (const e of ev) if (e.event === "closed") last = { login: e.actor?.login || null, commit_id: e.commit_id || null };
      if (ev.length < 100) break;
    }
    return last;
  };
}
// sha256 of the newest kun receipt comment, when the issue has one
function ghReceiptHash(org, i) {
  const cs = gh(["api", "-X", "GET", `repos/${org}/${i.repo}/issues/${i.number}/comments`, "-F", "per_page=100"]);
  const r = cs.filter((c) => (c.body || "").includes("<!-- kun:receipt -->")).pop();
  return r ? crypto.createHash("sha256").update(r.body).digest("hex") : null;
}
// Closed-as-completed issues between two dates (YYYY-MM-DD, both inclusive).
function fetchRange(pol, from, to) {
  const q = `org:${pol.org} is:issue is:closed reason:completed closed:${from}..${to}`;
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const items = gh(["api", "-X", "GET", "search/issues", "-f", `q=${q}`, "-F", "per_page=100", "-F", `page=${page}`]).items || [];
    out.push(...items.map((i) => ({ number: i.number, title: i.title, repo: i.repository_url.split("/").pop(), labels: i.labels, assignees: i.assignees, closed_at: i.closed_at })));
    if (items.length < 100) break;
  }
  return out;
}
const fetchIssues = (pol, month) => fetchRange(pol, ...monthRange(month));
// One search holds at most 1000 results, so a long range is fetched a month at a time.
function fetchSpan(pol, from, to) {
  const out = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number);
  for (;;) {
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    const [a, b] = monthRange(ym);
    if (a > to) break;
    out.push(...fetchRange(pol, a < from ? from : a, b > to ? to : b));
    if (++m > 12) (m = 1), y++;
  }
  return out;
}
function liveScores(pol, month) {
  const s = scoreIssues(fetchIssues(pol, month), pol, pol.closers.length ? ghCloser(pol.org) : null);
  return s;
}
export function scoresJson(s, month) {
  const people = {};
  let total = 0;
  for (const v of Object.values(s.people)) {
    people[v.login] = { name: v.name, score: v.score, tasks: v.tasks };
    total = round(total + v.score);
  }
  return { month, people, total, skipped: s.skipped };
}

// The three windows in one object. Pure: issues and windows in, object out.
//   win = { at, sprint: { number, title, from, to } | null, month: "YYYY-MM", all_from: "YYYY-MM-DD", today: "YYYY-MM-DD" }
// An issue belongs to a window by the date it was closed; the acceptance rules are scoreIssues' own.
export function buildSummary(win, issues, pol, closerOf = null) {
  const seen = new Map(); // one GitHub lookup per issue, however many windows it lands in
  const closer = closerOf ? (i) => (seen.has(idOf(i)) ? seen.get(idOf(i)) : (seen.set(idOf(i), closerOf(i)), seen.get(idOf(i)))) : null;
  const within = (from, to) => issues.filter((i) => i.closed_at && i.closed_at.slice(0, 10) >= from && i.closed_at.slice(0, 10) <= to);
  const win_ = (from, to) => {
    const { people, total } = scoresJson(scoreIssues(within(from, to), pol, closer), "");
    return { people, total };
  };
  const [m1, m2] = monthRange(win.month);
  return {
    at: win.at,
    sprint: win.sprint ? { ...win.sprint, ...win_(win.sprint.from, win.sprint.to) } : null,
    month: { month: win.month, ...win_(m1, m2) },
    all: { from: win.all_from, ...win_(win.all_from, win.today) },
  };
}
function liveSummary(pol) {
  const today = new Date().toISOString().slice(0, 10);
  const s = currentSprint(loadSprints(KUN), today);
  const sprint = s ? { number: s.number, title: s.title ?? `Sprint ${s.number}`, from: s.start, to: s.end } : null;
  const month = today.slice(0, 7);
  const issues = fetchSpan(pol, pol.since, today);
  return buildSummary({ at: new Date().toISOString(), sprint, month, all_from: pol.since, today }, issues, pol, pol.closers.length ? ghCloser(pol.org) : null);
}

// ── the proof chain ────────────────────────────────────────────────────────
const ZERO = "0".repeat(64);
const KEYS = ["n", "issue", "rate", "people", "cu", "closed_at", "closed_by", "ref", "prev"];
// keys in fixed order, no spaces, no hash key: the same bytes on every machine
export const canonical = (line) => JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, line[k] === undefined ? null : line[k]])));
export const hashLine = (line) => crypto.createHash("sha256").update(canonical(line)).digest("hex");
export function verifyChain(lines) {
  let prev = ZERO;
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k];
    if (!l || typeof l !== "object") return { ok: false, line: k + 1, why: "not an object" };
    if (l.n !== k + 1) return { ok: false, line: k + 1, why: `n is ${l.n}, expected ${k + 1}` };
    if (l.prev !== prev) return { ok: false, line: k + 1, why: "prev does not match the line before" };
    if (l.hash !== hashLine(l)) return { ok: false, line: k + 1, why: "hash does not match the line's content" };
    prev = l.hash;
  }
  return { ok: true, count: lines.length };
}
// New lines for accepted issues not yet in `existing`, oldest first. refOf(entry) supplies a receipt hash when GitHub gave no commit.
export function buildProof(accepted, existing, refOf = () => null) {
  const have = new Set(existing.map((l) => l.issue));
  const todo = accepted.filter((a) => !have.has(a.issue)).sort((x, y) => String(x.closed_at).localeCompare(String(y.closed_at)) || x.issue.localeCompare(y.issue));
  const out = [];
  let prev = existing.length ? existing[existing.length - 1].hash : ZERO;
  for (const a of todo) {
    const line = { n: existing.length + out.length + 1, issue: a.issue, rate: a.rate, people: a.people, cu: a.rate, closed_at: a.closed_at, closed_by: a.closed_by, ref: a.ref || refOf(a) || null, prev };
    line.hash = hashLine(line);
    out.push(line);
    prev = line.hash;
  }
  return out;
}
function readLines(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter((x) => x.trim()).map((x, k) => {
    try {
      return JSON.parse(x);
    } catch {
      return { __bad: k + 1 };
    }
  });
}
function verifyFile(file) {
  const lines = readLines(file);
  const bad = lines.find((l) => l.__bad);
  if (bad) return { ok: false, line: bad.__bad, why: "not valid JSON" };
  return verifyChain(lines);
}

// ── output ─────────────────────────────────────────────────────────────────
const money = (x) => `$${Number(x).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
function printScores(s, month, pol = policy()) {
  console.log(`scores — ${month}: ${s.counted} accepted and rated task(s); ${s.skipped.length} closed task(s) do not count`);
  if (!pol.closers.length) console.log("  note: ledger.closers is empty, so anyone who closed an issue counts as accepting it");
  const rows = Object.entries(s.people).sort((a, b) => b[1].score - a[1].score);
  if (!rows.length) console.log("  nobody has a score yet: a task counts when its issue carries a rate label (rate:<n>) and an assignee, and is closed as completed");
  for (const [name, v] of rows) console.log(`  ${name.padEnd(18)} ${String(v.score).padStart(8)}   ${v.tasks.length} task(s)`);
  for (const k of s.skipped) console.log(`  skipped ${k.issue}: ${k.why}`);
}
function printSplit(r, salaries, scoreShare) {
  for (const [n, v] of Object.entries(r.paid)) console.log(`  ${n.padEnd(18)} ${money(v).padStart(10)}${r.met.includes(n) ? "   salary met" : `   of ${money(salaries[n])}`}${scoreShare[n] ? `   + ${money(scoreShare[n])} by score` : ""}`);
  for (const n of r.unwritten) console.log(`  ${n.padEnd(18)} ${"—".padStart(10)}   no salary written: the rule can only pay what is written`);
  if (r.above > 0) console.log(`  above every salary: ${money(r.above)}${Object.keys(scoreShare).length ? " — shared by score (a proposal until the team agrees)" : " — no scores this month, so it is not shared yet"}`);
}

function test() {
  const S = { A: 300, B: 500, C: 800, D: 1000 };
  const want = { 800: [200, 200, 200, 200], 1600: [300, 433.33, 433.33, 433.33], 2200: [300, 500, 700, 700], 2600: [300, 500, 800, 1000] };
  let ok = true;
  for (const [m, w] of Object.entries(want)) {
    const got = Object.values(split(Number(m), S).paid);
    const pass = got.every((g, i) => Math.abs(g - w[i]) < 0.01);
    console.log(`${pass ? "ok  " : "FAIL"} team money ${money(m)} → ${got.map(money).join("  ")}`);
    ok &&= pass;
  }
  const over = split(3000, S);
  const p1 = over.above === 400 && over.met.length === 4;
  console.log(`${p1 ? "ok  " : "FAIL"} $3,000 → every salary met, $${over.above} above`);
  const bs = byScore(400, { A: 3, B: 1 });
  const p2 = bs.A === 300 && bs.B === 100;
  console.log(`${p2 ? "ok  " : "FAIL"} $400 by score 3:1 → A ${money(bs.A)}, B ${money(bs.B)}`);
  const sc = scoreIssues(
    [
      { labels: ["rate:5"], assignees: ["x"] },
      { labels: [{ name: "cu:3" }], assignees: [{ login: "x" }, { login: "y" }] },
      { labels: ["bug"], assignees: ["x"] },
      { labels: ["rate:8"], assignees: [] },
    ],
    { rate_labels: ["rate:", "cu:"], require_label: null, people: { y: "Yasin" } }
  );
  const p3 = sc.people.x.score === 6.5 && sc.people.Yasin.score === 1.5 && sc.unrated === 2;
  console.log(`${p3 ? "ok  " : "FAIL"} scores: a shared task splits its rate; unrated and unassigned tasks do not count`);
  const p4 = split(500, { A: 300, B: 0 }).unwritten.join() === "B";
  console.log(`${p4 ? "ok  " : "FAIL"} a person with no written salary is named, not paid`);
  const zero = split(0, S);
  const p5 = Object.values(zero.paid).every((v) => v === 0) && zero.met.length === 0 && zero.above === 0;
  console.log(`${p5 ? "ok  " : "FAIL"} team money $0 → nobody is paid, no salary is met, nothing above the salaries`);
  const pol0 = { rate_labels: ["rate:", "cu:"], require_label: null, people: {}, closers: ["abdout"], skip_labels: ["dispatch", "long", "queue"] };
  const closedBy = (m) => (i) => m[i.number] || null;
  const T = [];
  const t = (name, pass) => {
    console.log(`${pass ? "ok  " : "FAIL"} ${name}`);
    T.push(!!pass);
  };
  const f1 = scoreIssues([{ number: 1, repo: "r", labels: ["rate:4", "holder:sam"], assignees: [] }, { number: 2, repo: "r", labels: ["rate:2", "for:lina"], assignees: [] }, { number: 3, repo: "r", labels: ["rate:6", "holder:sam", "for:lina"], assignees: [] }], pol0, closedBy({ 1: "abdout", 2: "abdout", 3: "abdout" }));
  t("holder:<login> and for:<login> stand in for a missing assignee (holder wins)", f1.people.sam.score === 10 && f1.people.lina.score === 2);
  const f2 = scoreIssues([{ number: 4, repo: "r", labels: ["rate:5", "dispatch"], assignees: ["x"] }, { number: 5, repo: "r", labels: ["long", "rate:5"], assignees: ["x"] }], pol0, closedBy({ 4: "abdout", 5: "abdout" }));
  t("a dispatch or long issue never scores and is listed as skipped", !Object.keys(f2.people).length && f2.skipped.length === 2);
  const f3 = scoreIssues([{ number: 6, repo: "r", labels: ["rate:5"], assignees: ["x"] }, { number: 7, repo: "r", labels: ["rate:3"], assignees: ["x"] }], pol0, closedBy({ 6: "github-actions[bot]", 7: "abdout" }));
  t("closed by someone outside closers does not score and is skipped", f3.people.x.score === 3 && f3.skipped.length === 1 && f3.skipped[0].issue === "r#6");
  const f4 = scoreIssues([{ number: 8, repo: "r", labels: ["rate:5"], assignees: ["x"] }], { ...pol0, closers: [] }, closedBy({ 8: "anyone" }));
  t("closers empty accepts anyone", f4.people.x.score === 5);
  const f5 = scoreIssues([{ number: 9, repo: "r", labels: ["rate:5"], assignees: ["x", "y"], closed_at: "2026-11-02T10:00:00Z" }], { ...pol0, people: { x: "Xavi" } }, closedBy({ 9: "abdout" }));
  const j = scoresJson(f5, "2026-11");
  t("scores --json shape", j.month === "2026-11" && j.total === 5 && j.people.x.name === "Xavi" && j.people.x.tasks[0].share === 2.5 && j.people.y.tasks[0].rate === 5 && Array.isArray(j.skipped));
  const acc = [3, 1, 2].map((d) => ({ issue: `r#${d}`, rate: d, people: ["x"], closed_at: `2026-11-0${d}T00:00:00Z`, closed_by: "abdout", ref: null }));
  const chain = buildProof(acc, []);
  t("proof builds a chain of three, oldest first", chain.length === 3 && chain[0].issue === "r#1" && chain[0].prev === ZERO && chain[1].prev === chain[0].hash && verifyChain(chain).ok);
  const hacked = chain.map((l) => ({ ...l }));
  hacked[1].rate = 99;
  const vb = verifyChain(hacked);
  t("the chain fails after one byte of a middle line changes", !vb.ok && vb.line === 2);
  const dropped = verifyChain([chain[0], chain[2]]);
  t("the chain fails when a line is removed", !dropped.ok && dropped.line === 2);
  const more = buildProof([...acc, { issue: "r#4", rate: 4, people: ["y"], closed_at: "2026-11-09T00:00:00Z", closed_by: "abdout", ref: "abc" }], chain);
  t("proof does not repeat an issue already in the file", more.length === 1 && more[0].issue === "r#4" && more[0].n === 4 && more[0].prev === chain[2].hash && verifyChain([...chain, ...more]).ok);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-"));
  const file = path.join(tmp, "2026.jsonl");
  fs.writeFileSync(file, chain.map((l) => JSON.stringify(l)).join("\n") + "\n");
  t("verify reads a file and passes", verifyFile(file).ok === true && verifyFile(file).count === 3);
  fs.writeFileSync(file, chain.map((l) => JSON.stringify(l)).join("\n").replace('"rate":2', '"rate":9') + "\n");
  t("verify reports a tampered file", verifyFile(file).ok === false);
  fs.rmSync(tmp, { recursive: true, force: true });
  const polS = { ...pol0, closers: ["abdout"] };
  const mk = (number, closed_at, rate = 4) => ({ number, repo: "r", labels: ["rate:" + rate], assignees: ["x"], closed_at });
  const win = { at: "t", sprint: { number: 2, title: "Sprint 2", from: "2026-11-22", to: "2026-12-05" }, month: "2026-11", all_from: "2026-01-01", today: "2026-11-30" };
  const sm = buildSummary(win, [mk(1, "2026-11-25T10:00:00Z", 4), mk(2, "2026-10-20T10:00:00Z", 3), mk(3, "2026-11-10T10:00:00Z", 2), mk(4, "2026-11-26T10:00:00Z", 9)], polS, closedBy({ 1: "abdout", 2: "abdout", 3: "abdout", 4: "bot" }));
  t("summary: a task closed in the sprint counts in sprint, month and all", sm.sprint.total === 4 && sm.month.total === 6 && sm.all.total === 9 && sm.sprint.people.x.tasks[0].issue === "r#1");
  t("summary: last month's task is only in all; an unaccepted closer counts nowhere", !sm.month.people.x.tasks.some((k) => k.issue === "r#2") && sm.all.people.x.tasks.length === 3 && sm.sprint.number === 2 && sm.all.from === "2026-01-01");
  const sn = buildSummary({ ...win, sprint: null }, [], polS);
  t("summary: no sprint is null and no issues is empty people", sn.sprint === null && sn.month.total === 0 && Object.keys(sn.all.people).length === 0);
  return ok && p1 && p2 && p3 && p4 && p5 && T.every(Boolean);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const flag = (n, d = null) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
  const pol = policy();
  const month = flag("month", new Date().toISOString().slice(0, 7));
  try {
    if (cmd === "--test") process.exitCode = test() ? 0 : 1;
    else if (cmd === "scores") {
      const s = liveScores(pol, month);
      if (argv.includes("--json")) console.log(JSON.stringify(scoresJson(s, month), null, 1));
      else printScores(s, month, pol);
    } else if (cmd === "summary") {
      const s = liveSummary(pol);
      if (argv.includes("--json")) console.log(JSON.stringify(s, null, 1));
      else {
        const n = (w) => `${Object.keys(w.people).length} people, ${w.total} points`;
        console.log(s.sprint ? `sprint ${s.sprint.number} (${s.sprint.from}..${s.sprint.to}): ${n(s.sprint)}` : "sprint: none is current");
        console.log(`month ${s.month.month}: ${n(s.month)}`);
        console.log(`all time since ${s.all.from}: ${n(s.all)}`);
      }
    } else if (cmd === "proof") {
      const dir = path.join(KUN, pol.proof_dir);
      if (argv.includes("--verify")) {
        const given = argv[argv.indexOf("--verify") + 1];
        const files = given && !given.startsWith("--") ? [given] : fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().map((f) => path.join(dir, f)) : [];
        let total = 0;
        for (const f of files) {
          const r = verifyFile(f);
          if (!r.ok) {
            console.log(`broken: ${f} line ${r.line}: ${r.why}`);
            process.exit(1);
          }
          total += r.count;
        }
        console.log(`ok: ${total} lines`);
      } else {
        const s = liveScores(pol, month);
        const file = path.join(dir, `${month.slice(0, 4)}.jsonl`);
        const existing = readLines(file);
        const check = verifyChain(existing);
        if (existing.length && !check.ok) throw new Error(`${file} is broken at line ${check.line} (${check.why}); not appending`);
        const fresh = buildProof(s.accepted, existing, (a) => ghReceiptHash(pol.org, a._i));
        for (const l of fresh) console.log(JSON.stringify(l));
        if (!fresh.length) console.log(`proof — ${month}: nothing new to record`);
        else if (argv.includes("--write")) {
          fs.mkdirSync(dir, { recursive: true });
          fs.appendFileSync(file, fresh.map((l) => JSON.stringify(l)).join("\n") + "\n");
          console.log(`wrote ${fresh.length} line(s) to ${file}`);
        } else console.log(`dry run: ${fresh.length} line(s) not written; add --write to append them to ${file}`);
      }
    } else if (cmd === "split" || cmd === "statement") {
      const salaries = readJSON(flag("salaries", pol.salaries_file), null);
      if (!salaries) {
        console.error(`ledger: no salaries file at ${flag("salaries", pol.salaries_file)} — write {"Name": monthly amount, …} there; it stays on this machine`);
        process.exit(1);
      }
      let team = Number(flag("money", 0));
      if (cmd === "statement") {
        const revenue = Number(flag("revenue", 0));
        const costs = Number(flag("costs", 0));
        const pool = round((revenue * pol.pool_pct) / 100);
        const net = revenue - costs - pool;
        const needs = net > 0 ? round((net * pol.needs_fund_pct) / 100) : 0;
        team = round(Math.max(0, net - needs));
        console.log(`statement — ${month}\n  revenue ${money(revenue)} · running costs ${money(costs)}\n  community pool (${pol.pool_pct}% of revenue) ${money(pool)}\n  needs fund (${pol.needs_fund_pct}% of net profit) ${money(needs)}\n  team money ${money(team)}\n`);
      }
      let scores = {};
      try {
        const s = liveScores(pol, month);
        scores = Object.fromEntries(Object.entries(s.people).map(([k, v]) => [k, v.score]));
      } catch (e) {
        console.error(`ledger: scores unavailable (${e.message}); the split is shown without them`);
      }
      const r = split(team, salaries);
      console.log(`split of ${money(team)} — ${month}`);
      printSplit(r, salaries, byScore(r.above, scores));
    } else {
      console.log("ledger.mjs scores [--month YYYY-MM] [--json] | summary [--json] | proof [--month YYYY-MM] [--write] | proof --verify [file] | split --money N | statement --month YYYY-MM --revenue N --costs N | --test");
    }
  } catch (e) {
    console.error(`ledger: ${e.message}`);
    process.exit(1);
  }
}
