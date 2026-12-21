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
//   node .claude/scripts/ledger.mjs close --month 2026-11 [--json]
//       what that month's on-chain close needs: line count, total units, the Merkle root of the
//       proof lines and each leaf. Read-only: it signs nothing, sends nothing, reads no key
//   node .claude/scripts/ledger.mjs audit [--days 30] [--json]
//       read-only health of the "GitHub issues are the ledger" rule across the active repos:
//       commits with no issue ref, open issues missing rate/for/P#, closed issues with no verdict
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
//   - Accepted (databayt/kun#214) means: closed as completed on/after accept.score_from AND
//     (the closer leads that issue's dept (departments/team.json lead_of) or is an owner closer,
//     OR the accept loop left a PASS verdict) AND no `challenge` label AND (an accepted-by:<lead>
//     label from a lead who is not the contributor, OR the 48 h challenge window has passed).
//     Nobody is the only acceptor of their own work. Issues labelled dispatch, long or queue
//     never score; if they name a parent, the parent is recorded as having machine evidence.
//   - The contributor is the assignee (GitHub login mapped to a kun login through team.json);
//     with none, the login in a holder:<login> label; with none, for:<login>. One task, one
//     rate, shared.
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
// departments/team.json is the only identity map: github -> kun login, lead_of -> who accepts a dept.
export function identity(team = readJSON(path.join(KUN, "departments/team.json"), { people: [] })) {
  const gh2kun = {};
  const leads = {}; // dept or sub-department -> [github login, lower case]
  const leadsKun = {}; // dept or sub-department -> [kun login]
  const leadKun = new Set();
  for (const p of team.people || []) {
    const g = p.github ? String(p.github).toLowerCase() : null;
    if (g) gh2kun[g] = p.login;
    for (const d of p.lead_of || []) {
      leadKun.add(p.login);
      (leadsKun[d] ||= []).push(p.login);
      if (g) (leads[d] ||= []).push(g);
    }
  }
  const leadGh = [...new Set(Object.values(leads).flat())];
  return { gh2kun, leads, leadsKun, leadKun, leadGh };
}
export function policy() {
  const l = readJSON(path.join(KUN, ".claude/engine.json"), {}).ledger || {};
  const tax = readJSON(path.join(KUN, ".claude/issues.json"), {});
  const acc = tax.accept || {};
  const lg = tax.ledger || {};
  const id = identity();
  const owner = (Array.isArray(l.closers) && l.closers.length ? l.closers : ["abdout"]).map((x) => String(x).toLowerCase());
  return {
    ...id,
    owner_closers: owner,
    closers: [...new Set([...owner, ...id.leadGh])], // owner plus every lead, as GitHub logins
    from: acc.score_from || null,
    window_hours: acc.challenge_window_hours ?? 48,
    verdict_marker: acc.verdict_marker || "<!-- kun:accept-verdict -->",
    verdict_authors: (acc.verdict_authors && acc.verdict_authors.length ? acc.verdict_authors : owner).map((x) => String(x).toLowerCase()),
    challenge_label: lg.challenge || "challenge",
    accepted_by_prefix: lg.accepted_by_prefix || "accepted-by:",
    accepted_label: lg.accepted || "accepted",
    org: l.org || "databayt",
    pool_pct: l.pool_pct ?? 5,
    needs_fund_pct: l.needs_fund_pct ?? 2.5,
    rate_labels: l.rate_labels || ["rate:", "cu:"],
    require_label: l.require_label || null,
    salaries_file: (l.salaries_file || "~/.claude/state/team/salaries.json").replace(/^~/, HOME),
    people: {}, // names on the statement are kun logins; team.json is the source (no engine.json people)
    // engine.json may list its own skip_labels; the taxonomy's machine labels (incl. standing) always skip too
    skip_labels: [...new Set([...(Array.isArray(l.skip_labels) ? l.skip_labels : ["dispatch", "long", "queue", "standing"]), ...(Array.isArray(lg.machine) ? lg.machine : [])])],
    proof_dir: l.proof_dir || "ledger",
    since: /^\d{4}-\d{2}-\d{2}$/.test(l.since || "") ? l.since : "2026-01-01", // where "all time" starts
  };
}
const round = (x) => Math.round(x * 100) / 100;

// ── whole units ────────────────────────────────────────────────────────────
// A contract cannot replay floats, so the ledger counts in whole units: the milli-point.
// 1 point = 1000 units. A task's rate is rate × 1000 units, shared by n people so the parts
// SUM EXACTLY to the whole: each gets floor(units / n), and the remainder goes one unit at a
// time to the contributors in ascending login order (compared in lower case, so every machine
// agrees). 1 point shared by 3 is 333 + 333 + 334 units. Points are only units / 1000 on print.
export const UNIT = 1000;
export const toUnits = (points) => Math.round(Number(points) * UNIT);
const byLogin = (a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : a < b ? -1 : a > b ? 1 : 0);
export function splitUnits(units, logins) {
  if (!Number.isSafeInteger(units) || units < 0) throw new Error("splitUnits: units must be a whole number, zero or more");
  const who = [...new Set(logins)].sort(byLogin);
  if (!who.length) throw new Error("splitUnits: nobody to share with");
  const base = Math.floor(units / who.length);
  const extra = units - base * who.length;
  return who.map((login, k) => ({ login, units: base + (k < extra ? 1 : 0) }));
}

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
// assignees first (a GitHub login, mapped to its kun login); a teammate without a GitHub account is
// a holder:<login> or for:<login> label
export function contributors(i, labels = labelNames(i), gh2kun = {}) {
  const who = (i.assignees || []).map(loginOf).map((g) => gh2kun[String(g).toLowerCase()] || g);
  if (who.length) return who;
  for (const p of ["holder:", "for:"]) {
    const l = labels.find((x) => x.startsWith(p) && x.length > p.length);
    if (l) return [l.slice(p.length)];
  }
  return [];
}
// the parent a machine issue was filed for: kun block parent=<repo>#<n> or a "Parent: databayt/<repo>#<n>" line
export function parentRefOf(body = "") {
  const k = String(body).match(/<!--\s*kun:[^>]*?\bparent=(?:databayt\/)?([A-Za-z0-9_.-]+#\d+)/i);
  if (k) return k[1];
  const m = String(body).match(/^Parent:\s*(?:databayt\/)?([A-Za-z0-9_.-]+#\d+)\s*$/m);
  return m ? m[1] : null;
}
// The newest verdict among comments: "PASS" | "HOLD" | null.
// With `authors` (GitHub logins), only their comments count: anyone can type the marker, only
// the accept loop's own account (issues.json accept.verdict_authors) can mint a verdict.
export function verdictOfComments(comments, marker = "<!-- kun:accept-verdict -->", authors = null) {
  let v = null;
  const trusted = authors && authors.length ? new Set(authors.map((a) => String(a).toLowerCase())) : null;
  for (const c of comments || []) {
    if (trusted && !trusted.has(String(c.user?.login || "").toLowerCase())) continue;
    const b = String(c.body || "");
    const at = b.indexOf(marker);
    if (at < 0) continue;
    const m = b.slice(at + marker.length).match(/\b(PASS|HOLD)\b/);
    v = m ? m[1] : v;
  }
  return v;
}
// An accepted-by:<lead> label counts only when that lead (by their team.json github) or an owner
// closer added it — a label anyone with write access can type is not an acceptance.
export function acceptedByActorOk(actor, leadKunLogin, pol) {
  if (!actor) return false;
  const a = String(actor).toLowerCase();
  if ((pol.owner_closers || []).map((x) => x.toLowerCase()).includes(a)) return true;
  return (pol.gh2kun || {})[a] === leadKunLogin;
}
// who added a label to an issue (newest labeled event), via the issue's events
export function ghLabelActor(pol) {
  const seen = new Map();
  return (i, label) => {
    const k = idOf(i);
    if (!seen.has(k)) {
      let ev = [];
      try {
        ev = gh(["api", "-X", "GET", `repos/${pol.org}/${i.repo}/issues/${i.number}/events`, "-F", "per_page=100"]);
      } catch {}
      seen.set(k, Array.isArray(ev) ? ev : []);
    }
    const hit = [...seen.get(k)].reverse().find((e) => e.event === "labeled" && e.label?.name === label);
    return hit ? hit.actor?.login || null : null;
  };
}
// Is `closer` (a GitHub login) allowed to accept an issue of this dept (and sub-department)?
// A sub lead accepts that sub only; the department's leads accept the department and its subs.
function closerOk(closer, dept, pol, sub = null) {
  const owner = (pol.owner_closers || pol.closers || []).map((x) => x.toLowerCase());
  const leads = pol.leads || {};
  if (!owner.length && !Object.keys(leads).length) return true; // nobody configured: anyone
  const c = closer ? String(closer).toLowerCase() : null;
  if (!c) return false;
  if (owner.includes(c)) return true;
  if (sub && (leads[sub] || []).includes(c)) return true;
  if (dept && leads[dept]) return leads[dept].includes(c);
  return !dept && Object.values(leads).some((l) => l.includes(c));
}
// closerOf(issue) -> a login, or { login, commit_id }, or null. Tests pass a map; the real one asks GitHub.
// ctx = { verdictOf(issue) -> "PASS"|"HOLD"|null, now: ms } — only asked when it can change the answer.
export function scoreIssues(issues, pol, closerOf = null, ctx = {}) {
  const people = {};
  const accepted = [];
  const skipped = [];
  const machine = []; // machine issues that name a parent: that parent has machine evidence, nothing scores here
  const skipLabels = pol.skip_labels || ["dispatch", "long", "queue", "standing"];
  const now = ctx.now ?? Date.now();
  const gh2kun = pol.gh2kun || {};
  let unrated = 0;
  let before_cutoff = 0;
  for (const i of issues) {
    const labels = labelNames(i);
    const id = idOf(i);
    if (pol.require_label && !labels.includes(pol.require_label)) continue;
    if (pol.from && i.closed_at && i.closed_at.slice(0, 10) < pol.from) {
      before_cutoff++;
      continue;
    }
    const hit = labels.find((l) => skipLabels.includes(l));
    if (hit) {
      const parent = parentRefOf(i.body);
      if (parent) machine.push({ issue: id, parent });
      skipped.push({ issue: id, why: `labelled ${hit}: machine work never scores${parent ? ` (credits parent ${parent})` : ""}` });
      continue;
    }
    const rateLabel = labels.find((l) => pol.rate_labels.some((p) => l.startsWith(p)));
    const rate = rateLabel ? Number(rateLabel.split(":")[1]) : NaN;
    const who = [...new Set(contributors(i, labels, gh2kun))];
    if (!(rate > 0) || !who.length) {
      unrated++;
      skipped.push({ issue: id, why: !(rate > 0) ? "no rate label" : "no assignee, holder or for label" });
      continue;
    }
    const c = closerOf ? closerOf(i) : null;
    const closer = c && typeof c === "object" ? c.login : c || null;
    const dept = (labels.find((l) => l.startsWith("dept:")) || "").slice(5) || null;
    const sub = (labels.find((l) => l.startsWith("sub:")) || "").slice(4) || null;
    let verdict;
    const passed = () => (verdict === undefined ? (verdict = ctx.verdictOf ? ctx.verdictOf(i) : null) : verdict) === "PASS";
    const leadClose = (pol.closers || []).length || Object.keys(pol.leads || {}).length ? closerOk(closer, dept, pol, sub) : true;
    if (!leadClose && !passed()) {
      skipped.push({ issue: id, why: closer ? `closed by ${closer}, not an accepted closer` : "closer unknown, so not accepted" });
      continue;
    }
    const closerKun = closer ? gh2kun[String(closer).toLowerCase()] || closer : null;
    const leadKun = pol.leadKun || new Set();
    const accBy = labels.filter((l) => l.startsWith(pol.accepted_by_prefix || "accepted-by:")).map((l) => l.slice((pol.accepted_by_prefix || "accepted-by:").length));
    const byOk = (x) => (ctx.labelActor ? acceptedByActorOk(ctx.labelActor(i, (pol.accepted_by_prefix || "accepted-by:") + x), x, pol) : true);
    // accepted-by:<x> counts only from a lead of this issue's dept or sub (or an owner), never the contributor.
    const ownerKun = (pol.owner_closers || []).map((o) => gh2kun[String(o).toLowerCase()] || String(o).toLowerCase());
    const lk = pol.leadsKun || {};
    const deptLeads = dept && lk[dept] ? [...lk[dept], ...((sub && lk[sub]) || []), ...ownerKun] : null;
    const isLead = (x) => (deptLeads ? deptLeads.includes(x) : leadKun.size ? leadKun.has(x) : true);
    const otherLead = accBy.filter((x) => isLead(x) && !who.includes(x) && byOk(x));
    if (closerKun && who.includes(closerKun) && !otherLead.length && !passed()) {
      skipped.push({ issue: id, why: "self-accepted: the closer is the contributor and no PASS verdict or other lead's accepted-by exists" });
      continue;
    }
    if (labels.includes(pol.challenge_label || "challenge")) {
      skipped.push({ issue: id, why: "held: open challenge label" });
      continue;
    }
    if (pol.window_hours && !otherLead.length && i.closed_at) {
      const left = Date.parse(i.closed_at) + pol.window_hours * 3600e3 - now;
      if (left > 0) {
        skipped.push({ issue: id, why: `challenge window open for ${Math.ceil(left / 3600e3)} more hour(s)` });
        continue;
      }
    }
    const units = toUnits(rate);
    for (const part of splitUnits(units, who)) {
      const name = pol.people[part.login] || part.login;
      people[name] ||= { login: part.login, name, score: 0, units: 0, tasks: [] };
      people[name].units += part.units; // one task, one rate: shared by its assignees, to the unit
      people[name].score = people[name].units / UNIT;
      people[name].tasks.push({ issue: id, rate, share: part.units / UNIT, units: part.units });
    }
    accepted.push({ issue: id, rate, units, people: who, closed_at: i.closed_at || null, closed_by: closer, ref: (c && typeof c === "object" && c.commit_id) || null, _i: i });
  }
  return { people, unrated, counted: accepted.length, accepted, skipped, machine, before_cutoff };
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
    out.push(...items.map((i) => ({ number: i.number, title: i.title, repo: i.repository_url.split("/").pop(), body: i.body || "", labels: i.labels, assignees: i.assignees, closed_at: i.closed_at })));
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
// the newest verdict comment on an issue (one request; asked only when it can change the answer)
export function ghVerdict(pol) {
  const seen = new Map();
  return (i) => {
    const k = idOf(i);
    if (!seen.has(k)) {
      let v = null;
      try {
        v = verdictOfComments(gh(["api", "-X", "GET", `repos/${pol.org}/${i.repo}/issues/${i.number}/comments`, "-F", "per_page=100"]), pol.verdict_marker, pol.verdict_authors);
      } catch {}
      seen.set(k, v);
    }
    return seen.get(k);
  };
}
function liveScores(pol, month) {
  return scoreIssues(fetchIssues(pol, month), pol, pol.closers.length ? ghCloser(pol.org) : null, { verdictOf: ghVerdict(pol), labelActor: ghLabelActor(pol) });
}
export function scoresJson(s, month) {
  const people = {};
  let total_units = 0;
  for (const v of Object.values(s.people)) {
    people[v.login] = { name: v.name, score: v.score, units: v.units, tasks: v.tasks };
    total_units += v.units;
  }
  return { month, people, total: total_units / UNIT, total_units, skipped: s.skipped };
}

// The three windows in one object. Pure: issues and windows in, object out.
//   win = { at, sprint: { number, title, from, to } | null, month: "YYYY-MM", all_from: "YYYY-MM-DD", today: "YYYY-MM-DD" }
// An issue belongs to a window by the date it was closed; the acceptance rules are scoreIssues' own.
export function buildSummary(win, issues, pol, closerOf = null, ctx = {}) {
  const seen = new Map(); // one GitHub lookup per issue, however many windows it lands in
  const closer = closerOf ? (i) => (seen.has(idOf(i)) ? seen.get(idOf(i)) : (seen.set(idOf(i), closerOf(i)), seen.get(idOf(i)))) : null;
  const within = (from, to) => issues.filter((i) => i.closed_at && i.closed_at.slice(0, 10) >= from && i.closed_at.slice(0, 10) <= to);
  const win_ = (from, to) => {
    const { people, total, total_units } = scoresJson(scoreIssues(within(from, to), pol, closer, ctx), "");
    return { people, total, total_units };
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
  return buildSummary({ at: new Date().toISOString(), sprint, month, all_from: pol.since, today }, issues, pol, pol.closers.length ? ghCloser(pol.org) : null, { verdictOf: ghVerdict(pol), labelActor: ghLabelActor(pol) });
}

// ── the proof chain ────────────────────────────────────────────────────────
const ZERO = "0".repeat(64);
const KEYS = ["n", "issue", "rate", "people", "cu", "closed_at", "closed_by", "ref", "prev"];
// cu_units (the exact figure) sits after cu. A line written before it existed has no such field,
// and its hash covers exactly the fields it has, so old chains still verify.
const keysOf = (line) => (line.cu_units === undefined ? KEYS : [...KEYS.slice(0, 5), "cu_units", ...KEYS.slice(5)]);
// keys in fixed order, no spaces, no hash key: the same bytes on every machine
export const canonical = (line) => JSON.stringify(Object.fromEntries(keysOf(line).map((k) => [k, line[k] === undefined ? null : line[k]])));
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
    const line = { n: existing.length + out.length + 1, issue: a.issue, rate: a.rate, people: a.people, cu: a.rate, cu_units: a.units ?? toUnits(a.rate), closed_at: a.closed_at, closed_by: a.closed_by, ref: a.ref || refOf(a) || null, prev };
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

// ── the month's close ──────────────────────────────────────────────────────
// What the on-chain close of one month needs, from that month's proof lines. Pure and read-only:
// it never signs, never sends and never reads a key. The contract (contracts/src/Ledger.sol)
// replays the same rule, so the two must not drift:
//   leaf   = sha256(0x00 || the line's canonical bytes)  (Node has sha256 built in, the EVM has a precompile)
//   parent = sha256(0x01 || left || right), both as 32-byte values, the smaller one first
//   an odd node at the end of a level is carried up unchanged
// The two prefix bytes keep a leaf and an inner node apart: without them, 64 bytes that happen to be
// two hashes could be offered as a line, and a "line" could stand in for a whole branch.
const LEAF_TAG = Buffer.from([0x00]);
const NODE_TAG = Buffer.from([0x01]);
const sha = (buf) => crypto.createHash("sha256").update(buf).digest();
const hexOf = (buf) => "0x" + buf.toString("hex");
const bytesOf = (h) => {
  if (!/^0x[0-9a-f]{64}$/i.test(h)) throw new Error("expected a 32-byte 0x-hex value");
  return Buffer.from(h.slice(2), "hex");
};
const pair = (a, b) => hexOf(sha(Buffer.concat([NODE_TAG, ...(Buffer.compare(a, b) <= 0 ? [a, b] : [b, a])])));
export const leafOf = (line) => hexOf(sha(Buffer.concat([LEAF_TAG, Buffer.from(canonical(line), "utf8")])));
function levels(leaves) {
  const out = [leaves.map(bytesOf)];
  while (out[out.length - 1].length > 1) {
    const cur = out[out.length - 1];
    const next = [];
    for (let k = 0; k < cur.length; k += 2) next.push(k + 1 < cur.length ? bytesOf(pair(cur[k], cur[k + 1])) : cur[k]);
    out.push(next);
  }
  return out;
}
export function merkleRoot(leaves) {
  if (!leaves.length) return null; // an empty month has no root
  const top = levels(leaves).pop();
  return hexOf(top[0]);
}
// The sibling values from a leaf up to the root. A carried node has no sibling, so that level adds none.
export function merkleProof(leaves, index) {
  if (!Number.isInteger(index) || index < 0 || index >= leaves.length) throw new Error("merkleProof: no such leaf");
  const proof = [];
  let at = index;
  for (const level of levels(leaves).slice(0, -1)) {
    const sib = at ^ 1;
    if (sib < level.length) proof.push(hexOf(level[sib]));
    at = Math.floor(at / 2);
  }
  return proof;
}
export function merkleVerify(root, leaf, proof) {
  let h = bytesOf(leaf);
  for (const p of proof) h = bytesOf(pair(h, bytesOf(p)));
  return hexOf(h) === root.toLowerCase();
}
// lines: the proof lines in file order (already chain-verified); month: "YYYY-MM", from closed_at.
export function closeMonth(lines, month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("month must look like 2026-11");
  const mine = lines.filter((l) => String(l.closed_at || "").slice(0, 7) === month);
  const total = mine.reduce((sum, l) => sum + BigInt(l.cu_units ?? toUnits(l.cu ?? l.rate)), 0n); // an old line has no cu_units
  const leaves = mine.map(leafOf);
  return { month, yyyymm: Number(month.replace("-", "")), lines: mine.length, total_units: total.toString(), root: merkleRoot(leaves), leaves };
}

// One writer at a time: a folder is made or it is not. One left by a killed run is taken over after an hour.
export function proofLock(dir, now = Date.now()) {
  const lock = path.join(dir, ".lock");
  fs.mkdirSync(dir, { recursive: true });
  try {
    if (now - fs.statSync(lock).mtimeMs > 3600000) fs.rmdirSync(lock);
  } catch {}
  try {
    fs.mkdirSync(lock);
  } catch {
    return null;
  }
  return () => {
    try {
      fs.rmdirSync(lock);
    } catch {}
  };
}

// ── output ─────────────────────────────────────────────────────────────────
const money = (x) => `$${Number(x).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
function printScores(s, month, pol = policy()) {
  console.log(`scores — ${month}: ${s.counted} accepted and rated task(s); ${s.skipped.length} closed task(s) do not count`);
  if (!pol.closers.length) console.log("  note: no closers or leads configured, so anyone who closed an issue counts as accepting it");
  if (pol.from) console.log(`  counting issues closed on/after ${pol.from}${s.before_cutoff ? ` (${s.before_cutoff} earlier ignored)` : ""}`);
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

// ── audit: is every piece of work on an issue? ─────────────────────────────
// Read-only. Per active databayt repo (pushed within --days, with a local clone under ~/<repo>):
// commits on main with no issue ref, open issues missing rate/for/P#, closed-as-completed issues
// since accept.score_from with no verdict and no accepted-by, refs the commit gate could not verify.
export function openIssueGaps(issues, tax) {
  const lg = tax.ledger || {};
  const pr = new Set(tax.priority?.labels || ["P0", "P1", "P2", "P3"]);
  const legacy = tax.legacy || {};
  const out = [];
  for (const i of issues) {
    const labels = labelNames(i);
    if (labels.some((l) => (lg.machine || ["dispatch", "long", "queue", "standing"]).includes(l))) continue;
    const missing = [];
    if (!labels.some((l) => pr.has(l) || pr.has(legacy[l]))) missing.push("P#");
    if (!labels.some((l) => l.startsWith(lg.rate_prefix || "rate:") || l.startsWith("cu:"))) missing.push("rate");
    if (!labels.some((l) => l.startsWith(lg.for_prefix || "for:") || l.startsWith(lg.holder_prefix || "holder:")) && !(i.assignees || []).length) missing.push("for");
    if (missing.length) out.push({ number: i.number, title: i.title, missing });
  }
  return out;
}
function gitLog(dir, days) {
  const branch = spawnSync("git", ["-C", dir, "rev-parse", "--verify", "-q", "main"], { encoding: "utf8" }).status === 0 ? "main" : "HEAD";
  const r = spawnSync("git", ["-C", dir, "log", branch, `--since=${days} days ago`, "--no-merges", "--format=%H%x1f%an%x1f%s%n%b%x1e"], { encoding: "utf8", maxBuffer: 1 << 26 });
  if (r.status !== 0) return [];
  return r.stdout.split("\x1e").map((x) => x.trim()).filter(Boolean).map((x) => {
    const [head, author, ...msg] = x.split("\x1f");
    return { sha: head, author, message: msg.join("\x1f") };
  });
}
async function audit(pol, days, asJson) {
  const { refsIn, databaytRepo, isAutoMessage } = await import("../../scripts/issues/gate.mjs");
  const tax = readJSON(path.join(KUN, ".claude/issues.json"), {});
  const repos = gh(["repo", "list", pol.org, "--json", "name,pushedAt", "--limit", "200", "--no-archived"]);
  const cut = Date.now() - days * 86400e3;
  const active = repos.filter((r) => Date.parse(r.pushedAt) >= cut).map((r) => r.name).sort();
  const report = [];
  const byAuthor = {};
  for (const name of active) {
    const dir = path.join(HOME, name);
    const row = { repo: name, clone: false, commits: 0, noRef: 0, noRefSamples: [], openGaps: [] };
    if (fs.existsSync(dir) && databaytRepo(dir) === name) {
      row.clone = true;
      for (const c of gitLog(dir, days)) {
        if (isAutoMessage(c.message)) continue;
        row.commits++;
        const has = refsIn(c.message, name).length > 0;
        const au = String(c.author).toLowerCase();
        byAuthor[au] ||= { commits: 0, withRef: 0 };
        byAuthor[au].commits++;
        if (has) byAuthor[au].withRef++;
        else {
          row.noRef++;
          if (row.noRefSamples.length < 3) row.noRefSamples.push(`${c.sha.slice(0, 7)} ${c.message.split("\n")[0].slice(0, 70)}`);
        }
      }
    }
    try {
      row.openGaps = openIssueGaps(gh(["issue", "list", "--repo", `${pol.org}/${name}`, "--state", "open", "--limit", "500", "--json", "number,title,labels,assignees"]), tax);
    } catch {}
    report.push(row);
  }
  // closed-as-completed since score_from: no verdict and no accepted-by
  const from = pol.from;
  const noVerdict = [];
  if (from && from <= new Date().toISOString().slice(0, 10)) {
    const q = `org:${pol.org} is:issue is:closed reason:completed closed:>=${from}`;
    const items = gh(["api", "-X", "GET", "search/issues", "-f", `q=${q}`, "-F", "per_page=100"]).items || [];
    const verdictOf = ghVerdict(pol);
    for (const i of items) {
      const labels = labelNames(i);
      if (labels.some((l) => l.startsWith(pol.accepted_by_prefix))) continue;
      const it = { repo: i.repository_url.split("/").pop(), number: i.number };
      if (!verdictOf(it)) noVerdict.push(`${it.repo}#${it.number} ${String(i.title).slice(0, 60)}`);
    }
  }
  const state = readJSON(path.join(HOME, ".claude/state/issue-gate.json"), { unverified: [] });
  const unverified = (state.unverified || []).filter((u) => Date.parse(u.at) >= cut).map((u) => u.ref);
  const authors = Object.entries(byAuthor).map(([a, v]) => ({ author: a, ...v, share: v.commits ? Math.round((100 * v.withRef) / v.commits) : 0 })).sort((x, y) => y.commits - x.commits);
  const totals = {
    repos: active.length,
    clones: report.filter((r) => r.clone).length,
    commits: report.reduce((a, r) => a + r.commits, 0),
    commits_no_ref: report.reduce((a, r) => a + r.noRef, 0),
    open_issues_missing: report.reduce((a, r) => a + r.openGaps.length, 0),
    closed_no_verdict: noVerdict.length,
    unverified_refs: unverified.length,
  };
  const out = { days, from, repos: report, closed_no_verdict: noVerdict, unverified, authors, totals };
  if (asJson) return console.log(JSON.stringify(out, null, 1));
  console.log(`audit — last ${days} days, ${active.length} active repo(s), ${totals.clones} with a local clone`);
  console.log(`${"repo".padEnd(22)} ${"commits".padStart(7)} ${"no-ref".padStart(6)} ${"open gaps".padStart(9)}`);
  for (const r of report) console.log(`${r.repo.padEnd(22)} ${(r.clone ? String(r.commits) : "-").padStart(7)} ${(r.clone ? String(r.noRef) : "-").padStart(6)} ${String(r.openGaps.length).padStart(9)}`);
  console.log(`${"TOTAL".padEnd(22)} ${String(totals.commits).padStart(7)} ${String(totals.commits_no_ref).padStart(6)} ${String(totals.open_issues_missing).padStart(9)}`);
  if (authors.length) {
    console.log("\nref share per author (commits naming an issue):");
    for (const a of authors) console.log(`  ${a.author.padEnd(20)} ${a.withRef}/${a.commits} (${a.share}%)`);
  }
  const gaps = report.flatMap((r) => r.openGaps.map((g) => `${r.repo}#${g.number} [${g.missing.join(",")}] ${g.title.slice(0, 55)}`));
  if (gaps.length) console.log(`\nopen issues missing rate/for/P# (${gaps.length}, first 10):\n  ` + gaps.slice(0, 10).join("\n  "));
  console.log(`\nclosed as completed since ${from || "(no cutoff)"} with no verdict and no accepted-by: ${noVerdict.length}`);
  for (const n of noVerdict.slice(0, 10)) console.log("  " + n);
  console.log(`unverified refs in ~/.claude/state/issue-gate.json (last ${days} d): ${unverified.length}`);
  for (const u of unverified.slice(0, 10)) console.log("  " + u);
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
  const pol0 = { rate_labels: ["rate:", "cu:"], require_label: null, people: {}, closers: ["abdout"], skip_labels: ["dispatch", "long", "queue", "standing"] };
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
  const f2s = scoreIssues([{ number: 20, repo: "r", labels: ["rate:5", "standing", "for:x"], assignees: ["x"] }], pol0, closedBy({ 20: "abdout" }));
  t("a standing issue scores nothing even with a rate label", !Object.keys(f2s.people).length && f2s.skipped.length === 1 && /standing/.test(f2s.skipped[0].why));
  t("the real policy skips standing whatever engine.json lists", policy().skip_labels.includes("standing"));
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
  // whole units: the parts of a shared task always sum to the whole
  const parts = (u, who) => splitUnits(u, who).map((p) => p.units);
  t("units: 5 points shared by 2 is 2500 + 2500", parts(5000, ["b", "a"]).join() === "2500,2500");
  t("units: 5 points shared by 3 is 1667 + 1667 + 1666 (the extra goes first in login order)", parts(5000, ["c", "a", "b"]).join() === "1667,1667,1666");
  const one3 = splitUnits(1000, ["a", "b", "c"]);
  t("units: 1 point shared by 3, login order, sums to 1000", one3.map((p) => p.login + p.units).join() === "a334,b333,c333" && one3.reduce((s, p) => s + p.units, 0) === 1000);
  let sums = true;
  for (let u = 0; u <= 60; u++) for (let n = 1; n <= 7; n++) sums &&= splitUnits(u, Array.from({ length: n }, (_, k) => "p" + k)).reduce((s, p) => s + p.units, 0) === u;
  t("units: the parts always sum to the whole (0..60 units, 1..7 people)", sums);
  const u3 = scoreIssues([{ number: 1, repo: "r", labels: ["rate:1"], assignees: ["c", "a", "b"] }], { ...pol0, closers: [] });
  t("units: scores carry exact units, and the points are units / 1000", u3.people.a.units === 334 && u3.people.b.units === 333 && u3.people.a.score === 0.334 && u3.people.c.tasks[0].units === 333 && scoresJson(u3, "x").total_units === 1000);
  const oldLine = (n, prev) => {
    const l = { n, issue: "r#" + n, rate: 2, people: ["x"], cu: 2, closed_at: "2026-11-0" + n + "T00:00:00Z", closed_by: "abdout", ref: null, prev };
    l.hash = crypto.createHash("sha256").update(JSON.stringify({ n: l.n, issue: l.issue, rate: l.rate, people: l.people, cu: l.cu, closed_at: l.closed_at, closed_by: l.closed_by, ref: l.ref, prev: l.prev })).digest("hex");
    return l;
  };
  const o1 = oldLine(1, ZERO);
  t("proof: a line written before cu_units still verifies, and new lines carry it", verifyChain([o1, oldLine(2, o1.hash)]).ok && chain[0].cu_units === 1000 && chain[2].cu_units === 3000 && canonical(o1).indexOf("cu_units") < 0);
  const tamperU = chain.map((l) => ({ ...l }));
  tamperU[0].cu_units = 1;
  t("proof: a changed cu_units breaks the chain", !verifyChain(tamperU).ok);
  // the month's close: tree, proofs, a changed line
  const leavesN = (n) => Array.from({ length: n }, (_, k) => leafOf({ ...chain[0], n: k + 1 }));
  let treeOk = true;
  for (const n of [1, 2, 3, 5, 8]) {
    const lv = leavesN(n);
    const root = merkleRoot(lv);
    for (let k = 0; k < n; k++) treeOk &&= merkleVerify(root, lv[k], merkleProof(lv, k));
  }
  t("merkle: 1, 2, 3, 5 and 8 leaves, every leaf's proof verifies", treeOk);
  const lv3 = leavesN(3);
  const [h0, h1, h2] = lv3.map(bytesOf);
  const want3 = pair(bytesOf(pair(h0, h1)), h2);
  t("merkle: one leaf is its own root; three leaves carry the odd one up", merkleRoot(leavesN(1)) === leavesN(1)[0] && merkleRoot(lv3) === want3 && merkleProof(lv3, 2).length === 1 && merkleProof(lv3, 0).length === 2);
  const lv5 = leavesN(5);
  t("merkle: a wrong proof or a wrong leaf fails", !merkleVerify(merkleRoot(lv5), lv5[0], merkleProof(lv5, 1)) && !merkleVerify(merkleRoot(lv5), lv3[0].replace(/.$/, "0"), merkleProof(lv5, 0)));
  const c1 = closeMonth(chain, "2026-11");
  const chg = chain.map((l) => ({ ...l }));
  chg[1].people = ["z"];
  t("close: a changed line changes the root", c1.lines === 3 && c1.total_units === "6000" && c1.yyyymm === 202611 && c1.root === merkleRoot(chain.map(leafOf)) && closeMonth(chg, "2026-11").root !== c1.root);
  const c0 = closeMonth(chain, "2026-10");
  t("close: an empty month has no root and no total", c0.root === null && c0.lines === 0 && c0.total_units === "0" && c0.leaves.length === 0);
  t("close: an old line counts its cu in units", closeMonth([o1], "2026-11").total_units === "2000");
  const polS = { ...pol0, closers: ["abdout"] };
  const mk = (number, closed_at, rate = 4) => ({ number, repo: "r", labels: ["rate:" + rate], assignees: ["x"], closed_at });
  const win = { at: "t", sprint: { number: 2, title: "Sprint 2", from: "2026-11-22", to: "2026-12-05" }, month: "2026-11", all_from: "2026-01-01", today: "2026-11-30" };
  const sm = buildSummary(win, [mk(1, "2026-11-25T10:00:00Z", 4), mk(2, "2026-10-20T10:00:00Z", 3), mk(3, "2026-11-10T10:00:00Z", 2), mk(4, "2026-11-26T10:00:00Z", 9)], polS, closedBy({ 1: "abdout", 2: "abdout", 3: "abdout", 4: "bot" }));
  t("summary: a task closed in the sprint counts in sprint, month and all", sm.sprint.total === 4 && sm.month.total === 6 && sm.all.total === 9 && sm.sprint.people.x.tasks[0].issue === "r#1");
  t("summary: last month's task is only in all; an unaccepted closer counts nowhere", !sm.month.people.x.tasks.some((k) => k.issue === "r#2") && sm.all.people.x.tasks.length === 3 && sm.sprint.number === 2 && sm.all.from === "2026-01-01");
  const sn = buildSummary({ ...win, sprint: null }, [], polS);
  t("summary: no sprint is null and no issues is empty people", sn.sprint === null && sn.month.total === 0 && Object.keys(sn.all.people).length === 0);
  // ── #214 acceptance rules ──
  const ID = identity({ people: [{ login: "abdout", github: "abdout", lead_of: ["tech"] }, { login: "sedon", github: "sedonlead", lead_of: ["video"] }, { login: "samia", github: "samia-gh", lead_of: [] }, { login: "aseel", github: null, lead_of: [] }, { login: "moed", github: "moed-gh", lead_of: ["voiceover"] }] });
  const polA = { rate_labels: ["rate:", "cu:"], require_label: null, people: {}, skip_labels: ["dispatch", "long", "queue", "standing"], ...ID, owner_closers: ["abdout"], closers: ["abdout", "sedonlead", "moed-gh"], from: "2026-12-06", window_hours: 48, challenge_label: "challenge", accepted_by_prefix: "accepted-by:" };
  const NOW = Date.parse("2026-12-20T00:00:00Z");
  const old = "2026-12-10T00:00:00Z"; // 10 days before NOW: the window has passed
  const mkA = (number, labels, o = {}) => ({ number, repo: "r", labels: ["rate:3", ...labels], assignees: [], closed_at: old, body: "", ...o });
  const scoreA = (iss, closers, verdicts = {}) => scoreIssues(iss, polA, (i) => closers[i.number] || null, { now: NOW, verdictOf: (i) => verdicts[i.number] || null });
  const g1 = scoreA([mkA(1, ["for:samia", "dept:video"])], { 1: "sedonlead" });
  t("accept: the dept lead closing someone else's work counts", g1.people.samia?.score === 3);
  const g2 = scoreA([mkA(2, ["for:abdout", "dept:tech"])], { 2: "abdout" });
  t("accept: self-accepted (closer is the contributor, no verdict) is skipped with the reason", !g2.counted && /self-accepted/.test(g2.skipped[0].why));
  const g2b = scoreA([mkA(3, ["for:abdout", "dept:tech"])], { 3: "abdout" }, { 3: "PASS" });
  t("accept: a PASS verdict lets a self-closed issue count", g2b.people.abdout?.score === 3);
  const g2c = scoreA([mkA(4, ["for:samia", "dept:tech"])], { 4: "stranger" }, { 4: "PASS" });
  t("accept: verdict acceptance works when the closer is not a lead", g2c.people.samia?.score === 3);
  const g2d = scoreA([mkA(5, ["for:samia", "dept:tech"])], { 5: "stranger" }, { 5: "HOLD" });
  t("accept: a HOLD verdict from a non-lead closer does not count", !g2d.counted && /not an accepted closer/.test(g2d.skipped[0].why));
  const g2e = scoreA([mkA(6, ["for:abdout", "dept:video", "accepted-by:sedon"])], { 6: "abdout" });
  t("accept: another lead's accepted-by clears a self-closed issue", g2e.people.abdout?.score === 3);
  const g3 = scoreA([mkA(7, ["for:samia", "dept:video", "challenge"])], { 7: "sedonlead" });
  t("accept: an open challenge label holds the issue", !g3.counted && /challenge/.test(g3.skipped[0].why));
  const g4 = scoreA([mkA(8, ["for:samia", "dept:video"], { closed_at: "2026-12-19T00:00:00Z" })], { 8: "sedonlead" });
  t("accept: inside the 48 h window the issue waits", !g4.counted && /window open/.test(g4.skipped[0].why));
  const g4b = scoreA([mkA(9, ["for:samia", "dept:video", "accepted-by:sedon"], { closed_at: "2026-12-19T00:00:00Z" })], { 9: "sedonlead" });
  t("accept: accepted-by from a lead skips the window", g4b.people.samia?.score === 3);
  const g5 = scoreA([mkA(10, ["for:samia", "dept:video"], { closed_at: "2026-12-01T00:00:00Z" })], { 10: "sedonlead" });
  t("accept: --from cutoff ignores earlier closes", !g5.counted && g5.before_cutoff === 1 && !g5.skipped.length);
  const g6 = scoreA([mkA(11, ["long", "for:samia"], { body: "<!-- kun: task=x; parent=hogwarts#40 -->" }), mkA(12, ["dispatch"], { body: "Parent: databayt/mkan#7" })], { 11: "abdout", 12: "abdout" });
  t("accept: machine issues never score but name their parent", !g6.counted && g6.machine.map((m) => m.parent).join() === "hogwarts#40,mkan#7");
  const g7 = scoreA([mkA(13, ["dept:video", "for:samia"])], { 13: "abdout" });
  t("accept: the owner closer accepts any dept", g7.people.samia?.score === 3);
  const g8 = scoreA([mkA(14, ["dept:tech", "for:samia"])], { 14: "sedonlead" });
  t("accept: a lead of another dept is not the closer for this one", !g8.counted);
  const s1 = scoreA([mkA(30, ["for:samia", "dept:video", "sub:voiceover"])], { 30: "moed-gh" });
  t("sub: the sub lead accepts work of the sub", s1.people.samia?.score === 3);
  const s2 = scoreA([mkA(31, ["for:samia", "dept:video"])], { 31: "moed-gh" });
  t("sub: a sub lead is not a lead of the whole department", !s2.counted);
  const s3 = scoreA([mkA(32, ["for:samia", "dept:video", "sub:voiceover"])], { 32: "sedonlead" });
  t("sub: the department lead accepts its subs", s3.people.samia?.score === 3);
  const s4 = scoreA([mkA(33, ["for:samia", "dept:video", "sub:voiceover", "accepted-by:moed"], { closed_at: "2026-12-19T00:00:00Z" })], { 33: "sedonlead" });
  t("sub: the sub lead's accepted-by ends the window", s4.people.samia?.score === 3);
  const s5 = scoreA([mkA(34, ["for:samia", "dept:video", "accepted-by:moed"], { closed_at: "2026-12-19T00:00:00Z" })], { 34: "sedonlead" });
  t("sub: a lead of another unit's accepted-by does not end the window", !s5.counted);
  const g9 = scoreA([mkA(15, ["dept:video"], { assignees: [{ login: "sedonlead" }] })], { 15: "sedonlead" });
  t("accept: an assignee's GitHub login maps to the kun login, so closing it is self-accepted", !g9.counted && /self-accepted/.test(g9.skipped[0].why));
  t("accept: a verdict typed by someone else is not trusted", verdictOfComments([{ body: "<!-- kun:accept-verdict -->\n**PASS** forged", user: { login: "mallory" } }], "<!-- kun:accept-verdict -->", ["abdout"]) === null && verdictOfComments([{ body: "<!-- kun:accept-verdict -->\n**PASS** y", user: { login: "abdout" } }], "<!-- kun:accept-verdict -->", ["abdout"]) === "PASS");
  t("accept: accepted-by counts only from that lead or an owner", acceptedByActorOk("OsmanSeedon", "sedon", { owner_closers: ["abdout"], gh2kun: { osmanseedon: "sedon" } }) && acceptedByActorOk("abdout", "sedon", { owner_closers: ["abdout"], gh2kun: {} }) && !acceptedByActorOk("mallory", "sedon", { owner_closers: ["abdout"], gh2kun: { osmanseedon: "sedon" } }) && !acceptedByActorOk(null, "sedon", { owner_closers: ["abdout"] }));
  t("accept: verdict parsing takes the newest verdict", verdictOfComments([{ body: "<!-- kun:accept-verdict -->\n**HOLD** x" }, { body: "hi" }, { body: "<!-- kun:accept-verdict -->\n**PASS** y" }]) === "PASS" && verdictOfComments([{ body: "no" }]) === null);
  t("audit: open issue gaps name what is missing", JSON.stringify(openIssueGaps([{ number: 1, title: "a", labels: ["P1", "rate:2", "for:x"] }, { number: 2, title: "b", labels: ["priority/p2"] }, { number: 3, title: "m", labels: ["long"] }], { priority: { labels: ["P0", "P1", "P2", "P3"] }, legacy: { "priority/p2": "P2" }, ledger: {} }).map((g) => g.number + g.missing.join("+"))) === '["2rate+for"]');
  return ok && p1 && p2 && p3 && p4 && p5 && T.every(Boolean);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const flag = (n, d = null) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
  const pol = policy();
  const month = flag("month", new Date().toISOString().slice(0, 7));
  if (flag("from")) pol.from = flag("from");
  try {
    if (cmd === "--test") process.exitCode = test() ? 0 : 1;
    else if (cmd === "scores") {
      const s = liveScores(pol, month);
      if (argv.includes("--json")) console.log(JSON.stringify(scoresJson(s, month), null, 1));
      else printScores(s, month, pol);
    } else if (cmd === "audit") {
      await audit(pol, Number(flag("days", 30)), argv.includes("--json"));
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
        // Two writers would chain onto the same last line and break the chain. The one running records the whole month.
        const unlock = argv.includes("--write") ? proofLock(dir) : () => {};
        if (!unlock) {
          console.log(`proof — ${month}: another proof is being written`);
          process.exit(0);
        }
        process.on("exit", unlock);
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
    } else if (cmd === "close") {
      const given = flag("month");
      if (!given) throw new Error("close needs --month YYYY-MM");
      const dir = path.join(KUN, pol.proof_dir);
      const file = path.join(dir, `${given.slice(0, 4)}.jsonl`);
      const lines = readLines(file);
      if (lines.some((l) => l.__bad)) throw new Error(`${file} has a line that is not valid JSON`);
      const check = verifyChain(lines);
      if (!check.ok) throw new Error(`${file} is broken at line ${check.line} (${check.why}); not closing a month on it`);
      const c = closeMonth(lines, given);
      if (argv.includes("--json")) console.log(JSON.stringify(c, null, 1));
      else {
        console.log(`close — ${c.month} (${c.yyyymm}): ${c.lines} line(s), ${c.total_units} units`);
        console.log(c.root ? `root ${c.root}` : "no root: this month has no proof lines, so there is nothing to close");
        console.log("nothing was signed or sent; the owners close the month on-chain");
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
      console.log("ledger.mjs scores [--month YYYY-MM] [--from YYYY-MM-DD] [--json] | audit [--days N] [--json] | summary [--json] | proof [--month YYYY-MM] [--write] | proof --verify [file] | close --month YYYY-MM [--json] | split --money N | statement --month YYYY-MM --revenue N --costs N | --test");
    }
  } catch (e) {
    console.error(`ledger: ${e.message}`);
    process.exit(1);
  }
}
