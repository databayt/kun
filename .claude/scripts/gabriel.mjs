#!/usr/bin/env node
// gabriel.mjs — Gabriel (جبريل), the messenger.
//
// Kun is the word: what should be, declared once in the registry, the lane table and the
// rules. Gabriel carries a command to whoever runs it and brings the answer back. He is a
// thin front for pieces that already exist — the router (resolve.mjs), the runner and its
// ledger (bin/kun-claude.sh), the watcher (aware.mjs) and the notifier (lib/notify.sh) —
// plus the two things that were missing: a run contract and a queue with a human gate.
//
//   gabriel route "<prompt>"             where the words land (repo, block) and on which lane
//   gabriel run [opts] -- "<task>"       one bounded piece of work, under the mandate
//       --repo <id> | --dir <path>       where (default: the current directory)
//       --lane <lane>                    lookup · research · build (default) · judge
//       --job <name>                     ledger name (default gabriel:<repo>)
//       --turns <n> --minutes <n>        the budget (defaults: engine.json → queue)
//       --mode <permission-mode>         default auto
//       --full                           keep skills and MCP (default: lean)
//       --dry                            print the command and the contract, run nothing
//   gabriel status                       one screen: machine, power, jobs, queue, last runs
//   gabriel dark                         screen off now; the Mac keeps working
//   gabriel sleep                        the one manual way to sleep a Mac in server mode
//   gabriel queue list                   open asks and where each stands
//   gabriel queue add [--for <repo>] [--lane <lane>] "<ask>"
//   gabriel queue approve <n> [lane]     the owner's yes (the same as commenting "yes")
//   gabriel queue tick [--dry]           one pass: refuse, ask, wait or run — owner Mac only
//   gabriel queue run <repo>#<n>         one issue from the opened-issue queue (dispatch/issue-worker.mjs calls it)
//   gabriel queue clear                  free a task whose run was cut off (sub-tick calls it)
//   gabriel queue resume                 open the automatic door again after it stopped itself
//   gabriel plan "<ask>" [--repo r] [--for login] [--dry] [--steps-file f] [--json]
//                                        an ask → a parent issue + one sub-issue per step (≤8,
//                                        validated, mandate hits labelled needs-owner)
//   gabriel plan next <parent> [--json]  run the next unblocked step (max 2 running at once) and judge it at once
//   gabriel plan stop <step>             a step whose run was killed may run again
//   gabriel plan change <parent> <n> <text>   a change to a step that has not started, written into its issue
//   gabriel plan status <parent> [--json] each step: state, dept, lane, blocked-by, evidence
//   gabriel plan results <parent> [--json] each step's answer: whole when it ran here, else as its issue says
//   gabriel plan sweep [--dry]          close every plan whose steps are all closed (the maintain tick)
//   gabriel score [--days N] [--json]    one scorecard for the order chain: gate, runs, steps vs targets
//   gabriel node init [--runner c|d] [--window 22:00-06:00] [--repos a,b] [--runs 3]
//   gabriel node status                  this machine as a node: window, budget, last night
//   gabriel node tick [--dry] [--now]    in its window, take one `night-ok` issue and run it
//
// Properties, each one checkable:
//   faithful        every report cites its evidence (ledger line, commit, progress note);
//                   a run without evidence is reported as unverified
//   by command only nothing is published, deployed, spent or sent to a person unattended
//                   (engine.json → mandate; hooks/mandate-guard.sh blocks the commands)
//   strong          a run has a budget, leaves a progress note, and resumes from it
//   obeyed          a run takes its lane from the table and cannot renegotiate it
//
// The queue. A teammate asks; the ask is an issue labelled `queue` in engine.json →
// queue.repo. Nothing runs on the owner's account until the owner himself says yes on that
// issue (a comment from queue.approver starting with "yes"; "yes judge" also grants the
// lane). An ask from someone without write access to the repo is refused, an ask the
// mandate keeps for the owner is refused with the rule named, and the daily cap holds the
// rest. State lives in labels (queue:asked, queue:running, queue:done, queue:failed).
// A yes covers the ask as it read when Gabriel asked: he posts a fingerprint of the title and
// body, and a yes counts only if it comes after that fingerprint and the ask still matches
// it. An ask edited after it was approved is asked again, never run.
//
// The auto door (databayt/kun#376). An issue labelled `queue` + `auto`, in any databayt repo, runs
// WITHOUT the owner's yes when (1) its author is the engine's own gh login (the account gh runs as
// on this Mac) and (2) the `fp=` in its kun marker still equals sha256(title + body without the
// marker): the engine wrote it and nobody has edited it since. Anything else falls back to the
// yes path above. Auto runs have their own cap, queue.daily_cap_auto (default 4). The run prompt is
// lib/auto-run.mjs does the task (databayt/kun#571): an own copy, the task's check, a separate reviewer, one more try, then the
// engine lands it and accept.mjs --auto closes it. A word the mandate keeps for the owner makes the task ask, never close.
// The prompt is the latest `<!-- kun-prompt -->` comment the engine posted (prompt.mjs compile --post). Because the
// sprint mirror files every task of a sub-sprint at once, an auto issue with no such comment yet waits
// (sub-tick.mjs compiles one a day); queue.auto_require_prompt: false lets it run on the ask itself.
//
// Nodes. Any machine with ~/.claude/.kun-node.json is a node: its owner, the runner it uses
// (`c` Claude Code on the owner's own plan, `d` the DeepSeek lane with the owner's own key),
// the lanes it may take, the hours its owner offers, and a nightly budget. GitHub is the
// tracker: an issue labelled `night-ok` (by the node's owner or the queue's approver — a
// label from anyone else is ignored) is a piece a node may take; it claims one by
// assigning itself and adding `claimed:<node>`, runs it under the same contract and mandate
// as any other run, and hands it back if the run fails. Three failures park the node for
// the night. Nothing is scheduled by this script: the node's owner arms the tick.
//
// Zero tokens except for `run`. Never blocks a caller: errors print and exit non-zero.

import { maskKeys, maskPublic, refusePublic } from "./lib/public-guard.mjs";
import { STEP_AGENTS, acceptanceOf, agentTask, pickAgent, runAgent } from "./lib/step-agent.mjs";
import { dataOpen } from "./lib/data-policy.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { subdepartments } from "../../scripts/issues/depts.mjs";
import { bodyFp, fpOf } from "./lib/fingerprint.mjs";
import { runWhy } from "./lib/run-why.mjs";
import { compileIssue, latestPrompt, promptText } from "./prompt.mjs";
import { loadTools, paidReady, pickTool, together, toolRule, toolsLine } from "./lib/plan-tools.mjs";
import { claudeCall } from "./lib/claude-call.mjs";
import { repoCwd } from "./dispatch/lib.mjs";
import { widenPath } from "./dispatch/windows.mjs";
import { diffOf, finishAuto, makeCopy, patchOf, runCheck, tickAll } from "./lib/auto-run.mjs";

const HOME = os.homedir();
const KUN = process.env.KUN_DIR || path.join(HOME, "kun");
const SCRIPTS = path.join(KUN, ".claude/scripts");
const STATE = process.env.GABRIEL_STATE || path.join(HOME, ".claude/state/gabriel");
const WRAPPER = path.join(HOME, ".claude/bin/kun-claude.sh");
const LANE_ORDER = ["lookup", "mechanical", "research", "build", "judge"];

const readJSON = (p, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return d;
  }
};
const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 120000, maxBuffer: 1 << 26, ...opts });
  return { ok: r.status === 0, code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim(), timedOut: r.error?.code === "ETIMEDOUT" };
};
const engine = () => readJSON(path.join(KUN, ".claude/engine.json"), {});
const tilde = (p) => (p && p.startsWith(HOME) ? "~" + p.slice(HOME.length) : p);
const die = (msg, code = 1) => {
  console.error(`gabriel: ${msg}`);
  process.exit(code);
};

export function policy(e = engine()) {
  const q = e.queue || {};
  return {
    repo: q.repo || "databayt/kun",
    label: q.label || "queue",
    approver: q.approver || "abdout",
    daily_cap: q.daily_cap ?? 5,
    daily_cap_auto: q.daily_cap_auto ?? 4,
    auto_require_prompt: q.auto_require_prompt ?? true,
    lane_default: q.lane_default || "build",
    lane_ceiling: q.lane_ceiling || "build",
    turns: q.turns ?? 40,
    minutes: q.minutes ?? 30,
    cutoff: e.issues?.cutoff || null,
    ask_patterns: (e.mandate?.ask_patterns || []).map((p) => ({ rule: p.rule, re: new RegExp(p.pattern, "iu") })),
    lanes: e.lanes || {},
  };
}

// ── flags ──────────────────────────────────────────────────────────────────
function parse(argv, valued) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      rest.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const k = a.slice(2);
      flags[k] = valued.includes(k) ? argv[++i] : true;
    } else rest.push(a);
  }
  return { flags, rest };
}

// ── route ──────────────────────────────────────────────────────────────────
function route(text) {
  if (!text) die('route needs a prompt: gabriel route "fix the admission form"');
  const r = sh("node", [path.join(SCRIPTS, "resolve.mjs"), "--project", process.cwd(), text]);
  let res = null;
  try {
    res = JSON.parse(r.out);
  } catch {}
  if (!res) die(`the router gave no answer (${r.err || "no output"})`);
  const L = [];
  L.push(`here     ${res.project || "not a known repo"}`);
  for (const x of res.repos) L.push(`repo     ${x.id} → ${tilde(x.path)}`);
  for (const b of res.local) L.push(`block    ${b.key} → ${b.path}`);
  for (const b of res.named) L.push(`block    ${b.repo}/${b.key} → ${b.path}`);
  for (const b of res.global) L.push(`block    ${b.repo}/${b.key} → ${b.path} (unique keyword)`);
  if (res.skill) L.push(`skill    ${res.skill.name} → lane ${res.skill.lane} (${res.skill.model}, ${res.skill.effort}, forked)`);
  for (const s of res.skills || []) L.push(`skill    ${s.names.join(" or ")} ← "${s.phrase}"${s.lane ? ` → lane ${s.lane}` : ""}`);
  const lanes = engine().lanes || {};
  const row = (n) => (lanes[n]?.model ? `${n} ${lanes[n].model}·${lanes[n].effort}` : null);
  L.push(`lanes    ${["lookup", "research", "build", "judge"].map(row).filter(Boolean).join("  ")}  (by the work, not by the feature)`);
  console.log(L.join("\n"));
}

// ── run ────────────────────────────────────────────────────────────────────
export function contract(note, mandate, copy = false) {
  const may = (mandate?.unattended || ["read", "build", "test", "commit and push to main after green", "draft"]).join(", ");
  const not = (mandate?.needs_owner || ["publish", "deploy to production", "spend money", "message a person", "delete data", "change model or billing settings"]).join(", ");
  return [
    "",
    "---",
    "Run contract (Gabriel). This is one bounded piece of work, run unattended.",
    `1. Before you start, read the progress note if it exists (${note}) and \`git log -5 --oneline\`: resume, do not restart.`,
    copy
      ? "2. Do the one task above, in this folder only: it is your own copy of the repo. Do not touch ~/kun or any other checkout, and do not commit or push. When you end, the engine runs the task's check, a separate reviewer reads your work, and the engine lands it."
      : "2. Do the one task above. Stay on `main`; commit only what is green, by explicit path, and push.",
    `3. You may: ${copy ? "read, build, test, edit files here, draft, comment on the task's issue" : may}.`,
    `4. You must not: ${not}. If the task needs one of these, stop and say exactly what is needed — the owner does it himself.`,
    `5. Before you end (done, blocked, or out of budget), write the progress note at ${note}: what is done, what is next, and the evidence (commit hashes, test output, URLs). Report only what the evidence shows; say plainly what you did not verify.`,
  ].join("\n");
}

function repoDir(id) {
  const idx = readJSON(path.join(HOME, ".claude/kun-index.json"), {});
  // a teammate's computer has no index: kun is this checkout, the rest is where the Kun app cloned it
  return idx?.repos?.[id]?.path || (process.platform === "win32" ? (id === "kun" ? KUN : repoCwd(id)) : null);
}

export function runTask(opts, task) {
  const e = engine();
  const pol = policy(e);
  const lane = opts.lane || pol.lane_default;
  const row = pol.lanes[lane];
  if (!row?.model) return { ok: false, error: `no such lane "${lane}" (engine.json → lanes)` };
  if (/fable|mythos/i.test(row.model)) return { ok: false, error: `lane "${lane}" runs on ${row.model} — attended only, never through Gabriel` };
  let dir = opts.dir ? path.resolve(opts.dir) : opts.repo ? repoDir(opts.repo) : process.cwd();
  if (!dir || !fs.existsSync(dir)) return { ok: false, error: `no local clone for "${opts.repo || opts.dir}"` };
  dir = fs.realpathSync(dir);
  const job = opts.job || `gabriel:${opts.repo || path.basename(dir)}`;
  const note = path.join(STATE, "notes", `${job.replace(/[^A-Za-z0-9_.-]+/g, "-")}.md`);
  fs.mkdirSync(path.dirname(note), { recursive: true });
  const prompt = `${task}\n${contract(note, e.mandate, !!opts.copy)}`;
  const turns = String(opts.turns || pol.turns);
  const minutes = Number(opts.minutes || pol.minutes);
  // auto: ordinary build work goes through unprompted and the classifier stops the risky
  // rest — the same mode kun's other loops run in. The notes folder is added so the run can
  // write its progress note outside the repo.
  const call = claudeCall({ prompt, json: true, turns, minutes, mode: opts.mode, dirs: [path.dirname(note)], job, lane, env: opts.full ? { KUN_LEAN: "0" } : {} }, { engine: e });
  const env = call.env;
  // runner d: the same wrapper and ledger, but the binary underneath is the DeepSeek lane
  if (opts.runner === "d") env.KUN_CLAUDE_REAL = path.join(HOME, ".claude/bin/kun-d.sh");
  if (opts.dry) {
    return { ok: true, dry: true, job, lane, model: row.model, effort: row.effort, dir, note, turns, minutes, prompt };
  }
  if (call.cmd === WRAPPER && !fs.existsSync(WRAPPER)) return { ok: false, error: `${tilde(WRAPPER)} is not installed — run kun's setup.sh` };
  const t0 = Date.now();
  const r = sh(call.cmd, call.args, { cwd: dir, env, timeout: call.timeout, input: call.input });
  r.timedOut ||= r.code === 124;
  let out = null;
  try {
    out = JSON.parse(r.out);
  } catch {}
  const used = Object.keys(out?.modelUsage || {});
  return {
    ok: r.ok && !out?.is_error,
    job,
    lane,
    dir,
    note,
    noteWritten: fs.existsSync(note) && fs.statSync(note).mtimeMs >= t0,
    timedOut: r.timedOut,
    code: r.code,
    result: runWhy({ out, err: r.err, code: r.code, timedOut: r.timedOut, minutes, turns }),
    turns: out?.num_turns ?? null,
    cost: out?.total_cost_usd ?? null,
    models: used,
    seconds: Math.round((Date.now() - t0) / 1000),
  };
}

function printRun(r) {
  if (r.error) die(r.error);
  if (r.dry) {
    console.log(`job ${r.job} · lane ${r.lane} (${r.model}, ${r.effort}) · ${tilde(r.dir)} · ${r.turns} turns, ${r.minutes} min\nnote ${tilde(r.note)}\n\n${r.prompt}`);
    return;
  }
  console.log(r.result);
  console.log(`\n— ${r.ok ? "done" : r.timedOut ? "stopped at the budget" : `failed (exit ${r.code})`} · job ${r.job} · lane ${r.lane} · ${r.models.join(", ") || "model unknown"} · ${r.turns ?? "?"} turns · $${r.cost?.toFixed?.(3) ?? "?"} · ${r.seconds}s`);
  console.log(`— evidence: ${r.noteWritten ? tilde(r.note) : "no progress note was written — treat the result as unverified"} · ledger ~/.claude/logs/runs.jsonl (job ${r.job})`);
  process.exitCode = r.ok ? 0 : 1;
}

// ── queue ──────────────────────────────────────────────────────────────────
// The backend is GitHub through `gh`, or a fixture file for tests (GABRIEL_FIXTURE) whose
// actions are printed instead of performed.
function backend(pol, dry) {
  const fx = process.env.GABRIEL_FIXTURE ? readJSON(process.env.GABRIEL_FIXTURE) : null;
  const log = [];
  const act = (kind, n, payload = "", repo = null) => {
    log.push({ kind, n, payload, repo });
    if (fx || dry) return true;
    const R = ["--repo", repo ? (repo.includes("/") ? repo : `${pol.repo.split("/")[0]}/${repo}`) : pol.repo];
    if (kind === "comment") return sh("gh", ["issue", "comment", String(n), ...R, "--body", payload]).ok;
    if (kind === "label") {
      sh("gh", ["label", "create", payload, ...R, "--force", "--color", "5319e7"]);
      return sh("gh", ["issue", "edit", String(n), ...R, "--add-label", payload]).ok;
    }
    if (kind === "unlabel") return sh("gh", ["issue", "edit", String(n), ...R, "--remove-label", payload]).ok;
    if (kind === "close") return sh("gh", ["issue", "close", String(n), ...R, "--reason", payload || "completed"]).ok;
    if (kind === "edit-body") return sh("gh", ["issue", "edit", String(n), ...R, "--body-file", "-"], { input: payload }).ok;
    if (kind === "notify") {
      const lib = path.join(HOME, ".claude/scripts/lib/notify.sh");
      return sh("bash", ["-c", `. "${lib}" 2>/dev/null && kun_notify me "Gabriel — queue" "$1"`, "_", payload]).ok;
    }
    return false;
  };
  if (fx) {
    return {
      log,
      act,
      issues: () => fx.issues || [],
      night: () => fx.night || [],
      comments: (n) => (fx.comments || {})[String(n)] || [],
      engine: () => fx.engine,
      permission: (login) => (fx.permissions || {})[login] || "none",
      children: (ref) => (fx.children || {})[ref] || [],
      parentState: (ref) => (fx.parents || {})[ref] || "open",
      steps: () => fx.steps || [],
    };
  }
  return {
    log,
    act,
    issues: () => {
      const r = sh("gh", ["issue", "list", "--repo", pol.repo, "--label", pol.label, "--state", "open", "--limit", "50", "--json", "number,title,body,author,labels,createdAt,url"]);
      if (!r.ok) throw new Error(`gh issue list failed: ${r.err.slice(0, 200)}`);
      const home = pol.repo.split("/")[1];
      const own = JSON.parse(r.out || "[]").map((i) => ({ ...i, repo: home, author: i.author?.login, labels: (i.labels || []).map((l) => l.name) }));
      // the auto door: engine-written issues labelled queue + auto may sit in any repo of the org
      const a = sh("gh", ["search", "issues", "--owner", pol.repo.split("/")[0], "--label", pol.label, "--label", "auto", "--state", "open", "--limit", "50", "--json", "number,title,body,author,labels,repository,url,createdAt"]);
      const seen = new Set(own.map((i) => `${i.repo}#${i.number}`));
      const more = a.ok ? JSON.parse(a.out || "[]").map((i) => ({ ...i, repo: i.repository?.name, author: i.author?.login, labels: (i.labels || []).map((l) => l.name) })).filter((i) => i.repo && !seen.has(`${i.repo}#${i.number}`)) : [];
      return [...own, ...more];
    },
    night: () => {
      const r = sh("gh", ["search", "issues", "--owner", pol.repo.split("/")[0], "--label", "night-ok", "--state", "open", "--no-assignee", "--limit", "40", "--json", "number,title,body,labels,repository,assignees,url"]);
      if (!r.ok) throw new Error(`gh search failed: ${r.err.slice(0, 200)}`);
      return JSON.parse(r.out || "[]").map((i) => ({ number: i.number, title: i.title, body: i.body || "", url: i.url, repo: i.repository?.name, labels: (i.labels || []).map((l) => l.name), assignees: (i.assignees || []).map((a) => a.login) }));
    },
    comments: (n, repo = null) => {
      const r = sh("gh", ["api", `repos/${repo && !repo.includes("/") ? `${pol.repo.split("/")[0]}/${repo}` : repo || pol.repo}/issues/${n}/comments`, "--paginate", "-q", ".[] | {login: .user.login, body: .body, at: .created_at}"]);
      return r.ok ? r.out.split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
    },
    permission: (login) => sh("gh", ["api", `repos/${pol.repo}/collaborators/${login}/permission`, "-q", ".permission"]).out || "none",
    // the native sub-issues of a parent ("repo#n"), across repos
    children: (ref) => {
      const { repo, n } = parseRef(ref, pol.repo);
      const r = sh("gh", ["api", `repos/${pol.repo.split("/")[0]}/${repo}/issues/${n}/sub_issues`, "--paginate", "-q", ".[] | {number, title, body, state, labels: [.labels[].name], repo: (.repository_url | split(\"/\") | last)}"]);
      if (!r.ok) throw new Error(`could not read the sub-issues of ${ref}: ${r.err.slice(0, 200)}`);
      return r.out.split("\n").filter(Boolean).map((l) => JSON.parse(l));
    },
    steps: () => {
      const r = sh("gh", ["search", "issues", "--owner", pol.repo.split("/")[0], "--label", "order-step", "--limit", "300", "--json", "number,title,body,labels,repository,state,createdAt,closedAt"]);
      if (!r.ok) throw new Error(`gh search failed: ${r.err.slice(0, 200)}`);
      return JSON.parse(r.out || "[]").map((i) => ({ number: i.number, repo: i.repository?.name, title: i.title, body: i.body || "", state: String(i.state || "open").toLowerCase(), createdAt: i.createdAt, closedAt: i.closedAt, labels: (i.labels || []).map((l) => l.name) }));
    },
    parentState: (ref) => {
      const { repo, n } = parseRef(ref, pol.repo);
      return (sh("gh", ["issue", "view", String(n), "--repo", `${pol.repo.split("/")[0]}/${repo}`, "--json", "state", "-q", ".state"]).out || "OPEN").toLowerCase();
    },
  };
}

// The ask's own lines: "repo: mkan" and "lane: build" anywhere in the body.
export function askOf(issue) {
  const body = issue.body || "";
  const repo = /^\s*repo:\s*([A-Za-z0-9_.-]+)\s*$/im.exec(body)?.[1]?.toLowerCase() || String(issue.repo || "kun").toLowerCase();
  const lane = /^\s*lane:\s*([a-z_]+)\s*$/im.exec(body)?.[1] || null;
  const text = `${issue.title.replace(/^queue:\s*/i, "")}\n\n${body.replace(/^\s*(repo|lane):.*$/gim, "").replace(/\n-{3,}\s*$/m, "").trim()}`.trim();
  return { repo, lane, text };
}

// The mandate judges what an issue asks to DO. A standard issue's "## Metric" section only names what is measured
// ("Publish success rate"), not an action, so it is left out of the check (databayt/kun#376).
export const mandateText = (text) => String(text || "").replace(/^##[ \t]*(?:Metrics?|Check)[ \t]*$[\s\S]*?(?=^##[ \t]|(?![\s\S]))/gim, "");

export const fingerprint = (issue) => createHash("sha256").update(`${issue.title}\n${issue.body || ""}`).digest("hex").slice(0, 10);
const FP = /^Gabriel: asked the owner\. Ask fingerprint `([0-9a-f]{10})`/;
// Pure: what should happen to one ask. No I/O — the fixture tests call this through tick().
// opts.engine = the gh login this Mac runs as; opts.autoRan = auto runs so far today.
export const isAutoAsk = (issue, pol, engine) => {
  const labels = issue.labels || [];
  const fp = fpOf(issue.body);
  return !!engine && labels.includes(pol.label) && labels.includes("auto") && issue.author === engine && !!fp && fp === bodyFp(issue.title, issue.body);
};
/** An issue from before the door's start date is out: it is passed over, never closed or relabelled. */
export const tooOld = (issue, cutoff) => !!cutoff && !!issue.createdAt && Date.parse(issue.createdAt) < Date.parse(`${cutoff}T00:00:00Z`);

export function decide(issue, comments, permission, pol, ranToday, opts = {}) {
  const labels = issue.labels || [];
  const has = (l) => labels.includes(`${pol.label}:${l}`);
  if (has("done") || has("failed") || has("refused") || has("running") || (labels.includes("auto") && labels.includes("needs:human"))) return { action: "skip" };
  if (!["admin", "maintain", "write"].includes(permission)) return { action: "refuse", reason: `@${issue.author} has no write access to ${pol.repo}; the queue is for the team` };
  const ask = askOf(issue);
  const kept = pol.ask_patterns.find((p) => p.re.test(mandateText(ask.text)));
  // The engine's own sprint task is never closed for a word in it (that killed 12 marketing tasks): it asks for a yes, below.
  const own = labels.includes("auto") && !!opts.engine && issue.author === opts.engine;
  const isAuto = isAutoAsk(issue, pol, opts.engine);
  if (kept && !own) return { action: "refuse", reason: `the mandate keeps this for the owner — ${kept.rule}. It is his to do himself, in his own session` };
  if (isAuto && opts.stopped) return { action: "wait", reason: opts.stopped, auto: true };
  if (isAuto) {
    const autoCap = pol.daily_cap_auto ?? 4;
    if ((opts.autoRan ?? 0) >= autoCap) return { action: "wait", reason: `today's auto cap of ${autoCap} runs is used`, auto: true };
    const want = LANE_ORDER.includes(ask.lane) ? ask.lane : pol.lane_default;
    const lane = LANE_ORDER.indexOf(want) > LANE_ORDER.indexOf(pol.lane_ceiling) ? pol.lane_ceiling : want;
    const prompt = latestPrompt(comments, opts.engine);
    // The sprint mirror files every task with queue + auto at once; sub-tick.mjs paces them by compiling a prompt
    // for one a day. An auto issue with no compiled prompt yet is not its turn.
    if (!prompt && pol.auto_require_prompt !== false) return { action: "wait", reason: "waiting for its compiled prompt (prompt.mjs compile --post)", auto: true };
    const go = { action: "run", auto: true, lane, repo: ask.repo, text: prompt ? promptText(prompt) : ask.text, clamped: lane !== want ? want : null, prompted: !!prompt };
    if (!kept) return go;
    const v = verdictOf(issue, comments, pol);
    if (v.verdict === "yes") return go;
    if (v.verdict === "no") return { action: "hold", reason: "the owner declined" };
    return v.asked ? { action: "wait", reason: "waiting for the owner's yes", auto: true } : { action: "ask", fp: v.fp, reason: kept.rule };
  }
  const { fp, verdict, granted, asked, edited } = verdictOf(issue, comments, pol);
  if (!asked) return { action: "ask", fp, ...(edited ? { reason: "the ask was edited after Gabriel asked — any earlier yes no longer counts" } : {}) };
  if (verdict === "no") return own ? { action: "hold", reason: "the owner declined" } : { action: "refuse", reason: "the owner declined" };
  if (verdict !== "yes") return { action: "wait", reason: "waiting for the owner's yes" };
  if (ranToday >= pol.daily_cap) return { action: "wait", reason: `today's cap of ${pol.daily_cap} runs is used` };
  const want = LANE_ORDER.includes(ask.lane) ? ask.lane : pol.lane_default;
  const ceiling = LANE_ORDER.indexOf(pol.lane_ceiling);
  const lane = granted || (LANE_ORDER.indexOf(want) > ceiling ? pol.lane_ceiling : want);
  return { action: "run", lane, repo: ask.repo, text: ask.text, clamped: !granted && lane !== want ? want : null };
}

// The owner's answer to an ask. A verdict counts only after the latest fingerprint Gabriel posted: each time the ask is
// (re)asked, earlier answers stop counting. asked is false when it was never asked or was edited since.
function verdictOf(issue, comments, pol) {
  const fp = fingerprint(issue);
  let verdict = null;
  let granted = null;
  let asked = null;
  for (const c of comments) {
    const f = FP.exec(c.body || "");
    if (f) {
      asked = f[1];
      verdict = null;
      granted = null;
      continue;
    }
    if (c.login !== pol.approver) continue;
    const m = /^\s*(yes|نعم|no|لا)(?![\p{L}\p{N}_])[\s,:-]*([a-z_]+)?/iu.exec(c.body || "");
    if (!m) continue;
    verdict = /^(yes|نعم)$/iu.test(m[1]) ? "yes" : "no";
    granted = verdict === "yes" && LANE_ORDER.includes(m[2]) ? m[2] : null;
  }
  if (asked !== fp) return { fp, verdict: null, granted: null, asked: false, edited: !!asked };
  return { fp, verdict, granted, asked: true, edited: false };
}

// ── an automatic task, start to finish (lib/auto-run.mjs) ──────────────────
// Three automatic tasks in a row that did not finish stop the door until `gabriel queue resume`; so does red CI on a
// commit the door itself landed.
export const MAX_FAILS = 3;
const autoFile = () => path.join(STATE, "auto.json");
export const stoppedWhy = (s) => ((s?.fails ?? 0) >= MAX_FAILS ? `stopped after ${s.fails} tasks in a row that did not finish (gabriel queue resume)` : s?.red ? `stopped: CI is red on ${s.red}, which this queue landed (gabriel queue resume)` : null);
function autoStop() {
  const s = readJSON(autoFile(), {});
  const why = stoppedWhy(s);
  if (why || !s.landed?.sha) return why;
  const r = sh("gh", ["api", `repos/databayt/${s.landed.repo}/commits/${s.landed.sha}/check-runs`, "-q", '[.check_runs[] | select(.conclusion == "failure" or .conclusion == "timed_out") | .name] | join(", ")']);
  if (!r.ok || !r.out) return null;
  saveAuto({ ...s, red: `${s.landed.repo}@${s.landed.sha.slice(0, 7)} (${r.out.slice(0, 80)})` });
  return stoppedWhy(readJSON(autoFile(), {}));
}
function saveAuto(s) {
  fs.mkdirSync(STATE, { recursive: true });
  fs.writeFileSync(autoFile(), JSON.stringify(s, null, 1) + "\n");
}
async function runAuto(be, issue, d) {
  const e = engine();
  const { land, lastJson } = await import("../../scripts/reports/fix.mjs");
  const src = repoDir(d.repo);
  if (!src || !fs.existsSync(src)) return { state: "failed", attempts: 0, why: `no local clone for "${d.repo}"` };
  const id = `${d.repo}-${issue.number}`;
  const from = new Date().toISOString();
  const patch = path.join(STATE, "patches", `${id}.patch`);
  const later = (r) => r.code === 75;
  const blocked = (e.mandate?.blocked_commands || []).map((p) => ({ rule: p.rule, re: new RegExp(p.pattern, "i") }));
  return finishAuto({
    issue, repo: issue.repo || d.repo, text: d.text, blocked,
    io: {
      copy: () => makeCopy(src, id),
      work: (text, dir) => { const r = runTask({ repo: d.repo, dir, copy: true, lane: d.lane, job: `queue:${d.repo}#${issue.number}` }, text); return { ...r, later: later(r) }; },
      check: runCheck,
      diff: diffOf,
      comments: () => be.comments(issue.number, issue.repo).filter((c) => (c.at || "") >= from).map((c) => c.body).join("\n---\n"),
      review: (prompt, dir) => {
        const c = claudeCall({ prompt, model: "opus", readOnly: true, turns: 25, minutes: 15, job: `review:${d.repo}#${issue.number}`, lane: "judge" }, { engine: e });
        const r = sh(c.cmd, c.args, { cwd: dir, timeout: c.timeout, env: c.env, input: c.input });
        return { later: later(r), answer: r.ok ? lastJson(r.out) : null };
      },
      land: (c, message) => { patchOf(c, patch); const sha = land(src, patch, message); fs.rmSync(patch, { force: true }); return sha; },
      keep: (c) => patchOf(c, patch),
    },
  });
}
// A run whose process is gone (sleep, a kill) leaves queue:running behind, and one such label holds the whole door. This
// takes it off and counts it as unfinished, so a task that dies each time stops the door instead of looping.
export const deadRun = (s, alive) => (s?.running?.pid && !alive(s.running.pid) ? s.running : null);
function clearDead() {
  const s = readJSON(autoFile(), {});
  const dead = deadRun(s, (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } });
  if (!dead) return;
  const be = backend(policy(), false);
  if (!be.act("unlabel", dead.n, "queue:running", dead.repo)) return console.log(`gabriel: could not free ${dead.repo}#${dead.n}, next pass tries again`);
  be.act("comment", dead.n, "Gabriel: the run was cut off before it ended. It goes back to the queue.", dead.repo);
  fs.rmSync(path.join(STATE, "tick.lock"), { recursive: true, force: true });
  saveAuto({ ...s, running: undefined, fails: (s.fails ?? 0) + 1 });
  console.log(`gabriel: freed ${dead.repo}#${dead.n}, its run was cut off`);
}
// Where parents, students and leads are talked about: neither the person's own words nor an answer goes on a public issue.
const CLIENT_DEPTS = new Set(["sales", "support"]);
/** What a public issue may say: the text, or `plain` when the guard finds a secret, a phone number or a person's words in it. */
export const publicText = (text, plain) => (refusePublic({ body: text }) ? plain : text);
/** What a step's or a task's answer may say on its public issue: phones and emails masked, and nothing at all when it is about a
 *  client (sales, support) or still holds what the guard refuses. The full answer stays on the computer that ran it. */
export function publicAnswer(text, dept = null) {
  if (CLIENT_DEPTS.has(dept)) return "The answer is about a client, so it is only on the computer that ran it.";
  return publicText(maskPublic(String(text ?? "")).slice(0, 3000), "The answer holds private text, so it is only on the computer that ran it.");
}
const answerFile = (repo, n, dir = path.join(STATE, "answers")) => path.join(dir, `${String(repo).replace(/^databayt\//, "").replace(/[^A-Za-z0-9_.-]+/g, "-")}-${Number(n)}.json`);
/** The whole answer, on this computer only: what the issue does not say, and what the chat joins into one answer. */
export function keepAnswer(repo, n, r, dir = path.join(STATE, "answers")) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = answerFile(repo, n, dir);
  fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), ok: !!r.ok, text: String(r.error || r.result || "") }), { mode: 0o600 });
  return file;
}
function reportAuto(be, issue, rp, r) {
  const n = issue.number;
  const lab = (l) => be.act("label", n, l, rp);
  const w = r.work;
  const run = w ? `\n— ${w.lane} · ${(w.models || []).join(", ") || "model unknown"} · ${w.turns ?? "?"} turns · $${w.cost?.toFixed?.(2) ?? "?"} · ${w.seconds ?? "?"}s${w.ok ? "" : ` · exit ${w.code ?? "none"}`} · tries ${r.attempts}` : "";
  const { running, ...state } = readJSON(autoFile(), {});
  be.act("unlabel", n, "queue:running", rp);
  saveAuto(state);
  if (r.state === "later") return be.act("comment", n, `Gabriel: put back, ${r.why}. It runs on a later pass.`, rp);
  if (r.receipt) {
    if (r.state === "proved") be.act("edit-body", n, tickAll(issue.body), rp);
    be.act("comment", n, publicText(r.receipt, r.plainReceipt) + run, rp);
  } else {
    const head = `Gabriel: ${r.state === "person" ? "a person is needed" : "not finished"}`;
    const kept = r.patch ? `\nThe work is kept on the computer that ran it (${os.hostname().split(".")[0]}): \`${tilde(r.patch)}\`` : "";
    be.act("comment", n, publicText(`${head} — ${r.why}.`, `${head}. The reason holds private text, so it is only in this Mac's log.`) + kept + run, rp);
  }
  if (r.state === "failed") lab("queue:failed");
  else { lab("queue:done"); lab("status:review"); }
  if (r.state !== "proved") { lab("needs:human"); be.act("notify", n, `${issue.repo}#${n} needs you: ${r.why}`.slice(0, 180)); }
  saveAuto({ ...state, fails: r.state === "failed" ? (state.fails ?? 0) + 1 : 0, ...(r.commit ? { landed: { repo: issue.repo, sha: r.commit } } : {}) });
}

function ranToday(auto = false) {
  const s = readJSON(path.join(STATE, "queue.json"), {});
  const day = new Date().toISOString().slice(0, 10);
  return s.day === day ? (auto ? s.auto_runs : s.runs) || 0 : 0;
}
function countRun(auto = false) {
  const day = new Date().toISOString().slice(0, 10);
  fs.mkdirSync(STATE, { recursive: true });
  fs.writeFileSync(path.join(STATE, "queue.json"), JSON.stringify({ day, runs: ranToday() + (auto ? 0 : 1), auto_runs: ranToday(true) + (auto ? 1 : 0) }));
}

async function tick(dry) {
  const pol = policy();
  const be = backend(pol, dry);
  const lock = path.join(STATE, "tick.lock");
  let me = null;
  if (!process.env.GABRIEL_FIXTURE) {
    // The queue spends the owner's plan, so only the owner's machine drives it: the one
    // whose gh login is the approver.
    me = sh("gh", ["api", "user", "-q", ".login"], { timeout: 20000 }).out;
    if (me !== pol.approver) return console.log(`gabriel: the queue runs on ${pol.approver}'s machine only (this one is signed in to GitHub as ${me || "nobody"})`);
  }
  if (!process.env.GABRIEL_FIXTURE && !dry) {
    fs.mkdirSync(STATE, { recursive: true });
    try {
      fs.mkdirSync(lock);
    } catch {
      const age = (Date.now() - fs.statSync(lock).mtimeMs) / 60000;
      if (age < 180) return console.log(`gabriel: a queue tick is already running (${Math.round(age)} min)`);
      fs.rmdirSync(lock);
      fs.mkdirSync(lock);
    }
  }
  try {
    let ran = ranToday();
    let autoRan = ranToday(true);
    const engine = process.env.GABRIEL_FIXTURE ? be.engine?.() ?? pol.approver : me;
    const home = pol.repo.split("/")[1];
    let stopped = process.env.GABRIEL_FIXTURE ? stoppedWhy(readJSON(autoFile(), {})) : autoStop();
    if (stopped) console.log(`gabriel: the automatic door is ${stopped}`);
    for (const issue of be.issues().filter((i) => !tooOld(i, pol.cutoff))) {
      const d = decide(issue, be.comments(issue.number, issue.repo), be.permission(issue.author), pol, ran, { engine, autoRan, stopped });
      const n = issue.number;
      const rp = issue.repo && issue.repo !== home ? issue.repo : null; // an auto issue may live in any databayt repo
      if (d.action === "skip") continue;
      if (d.action === "refuse") {
        be.act("comment", n, `Gabriel: not run — ${d.reason}.`, rp);
        be.act("label", n, `${pol.label}:refused`, rp);
        be.act("close", n, "not planned", rp);
      } else if (d.action === "ask") {
        be.act("comment", n, `Gabriel: asked the owner. Ask fingerprint \`${d.fp}\`${d.reason ? ` — ${d.reason}` : ""}. It runs only after @${pol.approver} answers "yes" below.`, rp);
        be.act("label", n, `${pol.label}:asked`, rp);
        be.act("notify", n, `#${n} from ${issue.author}: ${issue.title} — reply "yes" on the issue to run it (${issue.url || pol.repo})`);
      } else if (d.action === "hold") {
        be.act("comment", n, `Gabriel: held — ${d.reason}.`, rp);
        be.act("label", n, "needs:human", rp);
        be.act("unlabel", n, "auto", rp);
        be.act("unlabel", n, pol.label, rp);
      } else if (d.action === "run" && d.auto && !process.env.GABRIEL_FIXTURE && !dry) {
        be.act("label", n, `${pol.label}:running`, rp);
        be.act("unlabel", n, `${pol.label}:asked`, rp);
        saveAuto({ ...readJSON(autoFile(), {}), running: { repo: issue.repo, n, pid: process.pid } });
        let r;
        try {
          r = await runAuto(be, issue, d);
        } catch (err) {
          r = { state: "failed", attempts: 0, why: `the queue broke: ${err.message.slice(0, 200)}` };
          const kept = path.join(STATE, "patches", `${d.repo}-${n}.patch`);
          if (fs.existsSync(kept)) r.patch = kept; // the work passed and could not land: it is not lost
        }
        if (r.state !== "later") (countRun(true), autoRan++);
        reportAuto(be, issue, rp, r);
        console.log(`${issue.repo}#${n} ${r.state}${r.why ? `: ${r.why}` : ""}${r.commit ? ` ${r.commit.slice(0, 7)}` : ""}`);
        if (r.state === "later") stopped = r.why;
        else stopped = stoppedWhy(readJSON(autoFile(), {}));
      } else if (d.action === "run") {
        be.act("label", n, `${pol.label}:running`, rp);
        const r = process.env.GABRIEL_FIXTURE || dry ? { ok: true, dry: true, result: "(dry run)", lane: d.lane } : runTask({ repo: d.repo, lane: d.lane, job: rp ? `queue:${rp}#${n}` : `queue:${n}` }, d.text);
        if (!r.dry) countRun(!!d.auto);
        if (d.auto) autoRan++;
        else ran++;
        const tail = r.dry ? "" : `\n\n— ${d.auto ? "auto (engine-written, fingerprint matched) · " : ""}lane ${d.lane}${d.clamped ? ` (asked for ${d.clamped}; the queue's ceiling is ${pol.lane_ceiling})` : ""} · ${(r.models || []).join(", ") || "model unknown"} · ${r.turns ?? "?"} turns · $${r.cost?.toFixed?.(3) ?? "?"}\n— evidence: ${r.noteWritten ? "progress note on the owner's Mac" : "no progress note was written — treat this as unverified"}; ledger job \`queue:${rp ? `${rp}#${n}` : n}\``;
        if (!r.dry) keepAnswer(rp || d.repo || "kun", n, r);
        be.act("comment", n, `Gabriel${r.ok ? "" : " (the run did not finish)"}:\n\n${publicAnswer(r.error || r.result)}${tail}`, rp);
        be.act("unlabel", n, `${pol.label}:running`, rp);
        be.act("label", n, `${pol.label}:${r.ok ? "done" : "failed"}`, rp);
        if (r.ok) be.act(d.auto ? "label" : "close", n, d.auto ? "status:review" : "completed", rp); // an auto sprint task waits for its verdict, never closes itself
      }
      if (process.env.GABRIEL_FIXTURE || dry) console.log(`#${n} ${d.action}${d.auto ? " (auto)" : ""}${d.lane ? ` lane=${d.lane}` : ""}${d.reason ? ` — ${d.reason}` : ""}${d.clamped ? ` (asked ${d.clamped})` : ""}`);
    }
  } finally {
    if (!process.env.GABRIEL_FIXTURE && !dry) {
      try {
        fs.rmdirSync(lock);
      } catch {}
    }
  }
}

// One issue from the opened-issue queue (databayt/kun#630, dispatch/issue-worker.mjs). The caller took it from the service and
// checked who wrote it; the caps, the stop, the mandate and the whole of runAuto are the same as for a sprint task. Prints one
// line of JSON: { state: proved | person | failed | later | asks | skip, why }.
export function admit(issue, pol, { autoRan = 0, stopped = null } = {}) {
  const labels = issue.labels || [];
  const held = labels.find((l) => l === "needs:human" || l.startsWith(`${pol.label}:`));
  if (issue.state !== "OPEN") return { state: "skip", why: "the issue is closed" };
  if (held === `${pol.label}:running`) return { state: "later", why: "a run of it has not ended" };
  if (held === `${pol.label}:done`) return { state: "skip", why: `labelled ${held}` };
  if (held) return { state: "asks", why: `labelled ${held}: take the label off and edit the issue to run it again` };
  if (stopped) return { state: "later", why: stopped };
  if (autoRan >= pol.daily_cap_auto) return { state: "later", why: `today's cap of ${pol.daily_cap_auto} automatic tasks is used` };
  const kept = pol.ask_patterns.find((p) => p.re.test(mandateText(askOf(issue).text)));
  return kept ? { state: "asks", why: `only you do this: ${kept.rule}` } : null;
}
async function runOne(ref) {
  widenPath();
  const m = /^([a-z0-9][a-z0-9.-]*)#(\d+)$/i.exec(ref || "");
  if (!m) die("usage: gabriel queue run <repo>#<n>");
  const pol = policy();
  const say = (r) => console.log(JSON.stringify({ state: r.state, why: r.why || "", commit: r.commit || null }));
  clearDead(); // a run this machine lost to sleep or a crash left its label and its lock behind
  const v = sh("gh", ["issue", "view", m[2], "--repo", `databayt/${m[1]}`, "--json", "number,title,body,author,labels,state,url"]);
  if (!v.ok) return say({ state: "later", why: "GitHub did not answer" });
  const raw = JSON.parse(v.out);
  const issue = { ...raw, repo: m[1], author: raw.author?.login, labels: raw.labels.map((l) => l.name) };
  const no = admit(issue, pol, { autoRan: ranToday(true), stopped: autoStop() });
  if (no) return say(no);
  const lock = path.join(STATE, "tick.lock");
  fs.mkdirSync(STATE, { recursive: true });
  try { fs.mkdirSync(lock); } catch { return say({ state: "later", why: "another automatic task is running" }); }
  try {
    const be = backend(pol, false);
    const rp = issue.repo !== pol.repo.split("/")[1] ? issue.repo : null;
    // running first: the clock's own tick passes over an issue that carries it
    for (const l of [`${pol.label}:running`, pol.label, "auto"]) be.act("label", issue.number, l, rp);
    saveAuto({ ...readJSON(autoFile(), {}), running: { repo: issue.repo, n: issue.number, pid: process.pid } });
    let r;
    try {
      // the prompt a sprint task gets: the issue plus its department's constraints
      const { prompt } = compileIssue({ owner: "databayt", repo: issue.repo, n: issue.number }, { plain: true });
      r = await runAuto(be, issue, { repo: issue.repo, lane: pol.lane_default, text: prompt });
    } catch (err) {
      r = { state: "failed", attempts: 0, why: `the queue broke: ${err.message.slice(0, 200)}` };
      const kept = path.join(STATE, "patches", `${issue.repo}-${issue.number}.patch`);
      if (fs.existsSync(kept)) r.patch = kept;
    }
    if (r.state !== "later") countRun(true);
    else for (const l of [pol.label, "auto"]) be.act("unlabel", issue.number, l, rp);
    reportAuto(be, issue, rp, r);
    say(r);
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

function queueList() {
  const pol = policy();
  const be = backend(pol, true);
  const rows = be.issues();
  if (!rows.length) return console.log(`queue: nothing open in ${pol.repo}`);
  for (const i of rows) {
    const st = ["running", "done", "failed", "refused", "asked"].find((l) => i.labels.includes(`${pol.label}:${l}`)) || "new";
    console.log(`#${String(i.number).padEnd(5)} ${st.padEnd(8)} ${String(i.author).padEnd(14)} ${i.title.slice(0, 80)}`);
  }
}

function queueAdd(flags, text) {
  if (!text) die('queue add needs the ask: gabriel queue add --for mkan "the booking total is wrong on mobile"');
  const pol = policy();
  const body = `${text}\n\n---\nrepo: ${flags.for || "kun"}\nlane: ${flags.lane || pol.lane_default}\n`;
  sh("gh", ["label", "create", pol.label, "--repo", pol.repo, "--force", "--color", "5319e7", "--description", "An ask for Gabriel — runs only after the owner's yes"]);
  const r = sh("gh", ["issue", "create", "--repo", pol.repo, "--title", `queue: ${text.split("\n")[0].slice(0, 70)}`, "--body", body, "--label", pol.label]);
  if (!r.ok) die(`could not file the ask: ${r.err.slice(0, 300)}`);
  console.log(`asked: ${r.out}\nIt runs only after ${pol.approver} answers "yes" on that issue.`);
}

// ── power (the Mac as a server: engine.json → devices.power, devices.sh) ────
export function powerLine() {
  if (process.platform !== "darwin") return null;
  const batt = sh("pmset", ["-g", "batt"], { timeout: 5000 }).out;
  const src = /AC Power/.test(batt) ? "mains" : "battery";
  const pct = /(\d+)%/.exec(batt)?.[1];
  const disabled = /"SleepDisabled" = Yes/.test(sh("ioreg", ["-rd1", "-c", "IOPMrootDomain"], { timeout: 5000 }).out);
  const lid = /"AppleClamshellState" = Yes/.test(sh("ioreg", ["-r", "-k", "AppleClamshellState", "-d", "1"], { timeout: 5000 }).out) ? "shut" : "open";
  const stamp = (k) => Number(/sec = (\d+)/.exec(sh("sysctl", ["-n", k], { timeout: 3000 }).out)?.[1] || 0) * 1000;
  const boot = stamp("kern.boottime");
  const wake = stamp("kern.waketime");
  const hm = (ms) => new Date(ms).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  const armed = fs.existsSync("/etc/sudoers.d/kun-pmset");
  return `power    ${src}${pct ? ` · battery ${pct}%` : ""} · lid ${lid} · ${disabled ? "sleep disabled (server mode)" : armed ? "sleep allowed" : "server mode NOT set up — bash ~/kun/.claude/scripts/keepawake-admin.sh apply"} · up since ${boot ? hm(boot) : "?"}${wake > boot ? ` · last woke ${hm(wake)}` : " · has not slept since"}`;
}
function dark() {
  const r = sh("pmset", ["displaysleepnow"], { timeout: 5000 });
  console.log(r.ok ? "screen off — the Mac keeps working" : `could not turn the screen off: ${r.err.slice(0, 120)}`);
}
function sleepNow() {
  if (process.platform !== "darwin") die("sleep is for the Mac");
  // The presence loop keeps sleep disabled on mains. This flag tells it to stand down until
  // the Mac has slept and woken once (it compares the wake time written here).
  const wake = /sec = (\d+)/.exec(sh("sysctl", ["-n", "kern.waketime"]).out)?.[1] || "0";
  fs.writeFileSync(path.join(HOME, ".claude/.sleep-ok"), wake);
  if (fs.existsSync("/etc/sudoers.d/kun-pmset")) sh("sudo", ["-n", "/usr/bin/pmset", "-a", "disablesleep", "0"], { timeout: 5000 });
  console.log("sleeping now — the sessions stay in memory, and server mode comes back by itself when the Mac wakes");
  const r = sh("pmset", ["sleepnow"], { timeout: 10000 });
  if (!r.ok) console.log(`pmset sleepnow failed: ${r.err.slice(0, 160)}`);
}

// ── status ─────────────────────────────────────────────────────────────────
function status() {
  const a = sh("node", [path.join(SCRIPTS, "aware.mjs")], { timeout: 60000 });
  console.log(a.out || "aware: no snapshot yet — node ~/kun/.claude/scripts/aware.mjs --refresh");
  const pw = powerLine();
  if (pw) console.log(`\n${pw}`);
  const ledger = path.join(HOME, ".claude/logs/runs.jsonl");
  try {
    const lines = fs.readFileSync(ledger, "utf8").trim().split("\n").slice(-400).map((l) => readJSONString(l)).filter((r) => r?.kind === "claude").slice(-5);
    if (lines.length) console.log("\nlast runs");
    for (const r of lines) console.log(`  ${String(r.ts).slice(5, 16)}  ${String(r.job).padEnd(28)} ${String(r.lane || "-").padEnd(8)} ${String(r.model_actual || r.model || "-").padEnd(20)} $${Number(r.cost_usd || 0).toFixed(3)}  ${r.status || ""}`);
  } catch {}
  const pol = policy();
  const q = sh("gh", ["issue", "list", "--repo", pol.repo, "--label", pol.label, "--state", "open", "--json", "number", "-q", "length"], { timeout: 20000 });
  console.log(`\nqueue  ${q.ok ? `${q.out || 0} open in ${pol.repo}` : "unreachable (gh)"} · ${ranToday()} of ${pol.daily_cap} runs used today`);
}
function readJSONString(l) {
  try {
    return JSON.parse(l);
  } catch {
    return null;
  }
}

// ── node ───────────────────────────────────────────────────────────────────
const NODE_FILE = process.env.GABRIEL_NODE || path.join(HOME, ".claude/.kun-node.json");
export function inWindow(win, d = new Date()) {
  const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(win || "");
  if (!m) return false;
  const now = d.getHours() * 60 + d.getMinutes();
  const a = Number(m[1]) * 60 + Number(m[2]);
  const b = Number(m[3]) * 60 + Number(m[4]);
  return a <= b ? now >= a && now < b : now >= a || now < b; // a window may cross midnight
}
// The night a moment belongs to: before noon it is still last evening's night.
const nightOf = (d = new Date()) => new Date(d.getTime() - (d.getHours() < 12 ? 86400000 : 0)).toISOString().slice(0, 10);
// Pure: the first open piece this node may take.
export function pickWork(issues, node) {
  for (const i of issues) {
    if (!i.labels.includes("night-ok") || (i.assignees || []).length) continue;
    if (i.labels.some((l) => l.startsWith("claimed:") || l === "night:done")) continue;
    if ((node.repos || []).length && !node.repos.includes(i.repo)) continue;
    const lane = i.labels.find((l) => l.startsWith("lane:"))?.slice(5) || "build";
    if (!(node.lanes || ["build"]).includes(lane)) continue;
    return { ...i, lane };
  }
  return null;
}
function nodeState() {
  const s = readJSON(path.join(STATE, "node.json"), {});
  return s.night === nightOf() ? s : { night: nightOf(), runs: 0, strikes: 0, parked: false, last: s.last || null };
}
function saveNodeState(s) {
  fs.mkdirSync(STATE, { recursive: true });
  fs.writeFileSync(path.join(STATE, "node.json"), JSON.stringify(s, null, 1));
}
function nodeInit(flags) {
  const me = sh("gh", ["api", "user", "-q", ".login"], { timeout: 20000 }).out || os.userInfo().username;
  const node = {
    node: `${me}-${os.hostname().split(".")[0].toLowerCase()}`,
    owner: me,
    runner: flags.runner === "d" ? "d" : "c",
    lanes: flags.runner === "d" ? ["lookup", "research", "build"] : ["lookup", "research", "build", "judge"],
    window: flags.window || "22:00-06:00",
    runs_per_night: Number(flags.runs || 3),
    repos: flags.repos ? String(flags.repos).split(",").map((x) => x.trim()).filter(Boolean) : [],
  };
  fs.writeFileSync(NODE_FILE, JSON.stringify(node, null, 2) + "\n");
  console.log(`node ${node.node}: runner ${node.runner}, lanes ${node.lanes.join("/")}, window ${node.window}, ${node.runs_per_night} runs a night, ${node.repos.length ? node.repos.join(", ") : "any repo cloned here"}\nsaved ${tilde(NODE_FILE)}. Nothing is scheduled: arm \`gabriel node tick\` yourself when you want this machine to work at night.`);
}
function nodeStatus() {
  const node = readJSON(NODE_FILE);
  if (!node) return console.log("this machine is not a node — gabriel node init");
  const s = nodeState();
  console.log(`node ${node.node} · runner ${node.runner} · lanes ${node.lanes.join("/")} · window ${node.window} (${inWindow(node.window) ? "open now" : "closed now"})\ntonight ${s.runs} of ${node.runs_per_night} runs · ${s.strikes} failed${s.parked ? " · parked until tomorrow" : ""}${s.last ? `\nlast: ${s.last}` : ""}`);
}
function nodeTick(flags) {
  const node = readJSON(NODE_FILE);
  if (!node) return console.log("this machine is not a node — gabriel node init");
  const dry = !!flags.dry || !!process.env.GABRIEL_FIXTURE;
  if (!flags.now && !inWindow(node.window)) return console.log(`node ${node.node}: outside its window (${node.window})`);
  const s = nodeState();
  if (s.parked) return console.log(`node ${node.node}: parked for tonight after ${s.strikes} failed runs`);
  if (s.runs >= node.runs_per_night) return console.log(`node ${node.node}: tonight's ${node.runs_per_night} runs are used`);
  const pol = policy();
  const be = backend(pol, dry);
  const w = pickWork(be.night(), node);
  if (!w) return console.log(`node ${node.node}: nothing labelled night-ok that this node may take`);
  if (!repoDir(w.repo) && !dry) return console.log(`node ${node.node}: ${w.repo}#${w.number} is open, but ${w.repo} is not cloned on this machine`);
  const ref = `${pol.repo.split("/")[0]}/${w.repo}`;
  const R = ["--repo", ref];
  if (!dry) {
    // night-ok is a person's decision. On this node it counts only when it was put on by
    // someone the node trusts (its owner and the queue's approver, unless the node file says
    // otherwise) — a label from anyone else must not spend this machine's plan.
    const trusted = node.trust?.length ? node.trust : [...new Set([node.owner, pol.approver])];
    const by = sh("gh", ["api", `repos/${ref}/issues/${w.number}/events`, "--paginate", "-q", '[.[] | select(.event == "labeled" and .label.name == "night-ok")] | last | .actor.login']).out;
    if (!trusted.includes(by)) return console.log(`node ${node.node}: ${w.repo}#${w.number} was marked night-ok by ${by || "an unknown account"}, not by ${trusted.join(" or ")} — left alone`);
  }
  console.log(`node ${node.node}: taking ${w.repo}#${w.number} on lane ${w.lane} — ${w.title}`);
  if (dry) return;
  sh("gh", ["label", "create", `claimed:${node.node}`, ...R, "--force", "--color", "c5def5"]);
  if (!sh("gh", ["issue", "edit", String(w.number), ...R, "--add-assignee", "@me", "--add-label", `claimed:${node.node}`]).ok) return console.log("could not claim it");
  // two nodes may claim in the same second: the one whose name sorts first keeps it
  const claims = (sh("gh", ["issue", "view", String(w.number), ...R, "--json", "labels", "-q", ".labels[].name"]).out || "").split("\n").filter((l) => l.startsWith("claimed:")).sort();
  if (claims[0] !== `claimed:${node.node}`) {
    sh("gh", ["issue", "edit", String(w.number), ...R, "--remove-assignee", "@me", "--remove-label", `claimed:${node.node}`]);
    return console.log(`another node claimed it first (${claims[0]})`);
  }
  const task = `${w.title}\n\n${w.body}\n\nThis is issue ${ref}#${w.number}. When the work is green and pushed, comment the outcome on the issue.`;
  const r = runTask({ repo: w.repo, lane: w.lane, job: `node:${w.repo}#${w.number}`, runner: node.runner }, task);
  s.runs++;
  s.last = `${new Date().toISOString().slice(0, 16)} ${w.repo}#${w.number} ${r.ok ? "done" : "handed back"}`;
  keepAnswer(w.repo, w.number, r);
  const tail = `\n\n— node ${node.node} · lane ${w.lane} · ${(r.models || []).join(", ") || "model unknown"} · ${r.turns ?? "?"} turns\n— evidence: ${r.noteWritten ? "a progress note on the node" : "no progress note — treat this as unverified"}`;
  sh("gh", ["issue", "comment", String(w.number), ...R, "--body", `Gabriel (night run${r.ok ? "" : ", not finished — handed back"}):\n\n${publicAnswer(r.error || r.result)}${tail}`]);
  if (r.ok) {
    sh("gh", ["label", "create", "night:done", ...R, "--force", "--color", "0e8a16"]);
    sh("gh", ["issue", "edit", String(w.number), ...R, "--add-label", "night:done"]);
  } else {
    sh("gh", ["issue", "edit", String(w.number), ...R, "--remove-assignee", "@me", "--remove-label", `claimed:${node.node}`]);
    s.strikes++;
    if (s.strikes >= 3) {
      s.parked = true;
      be.act("notify", w.number, `node ${node.node} parked itself for tonight after three failed runs (last: ${w.repo}#${w.number})`);
    }
  }
  saveNodeState(s);
  console.log(s.last);
}

// ── plan ───────────────────────────────────────────────────────────────────
// An ask becomes a parent issue and one native sub-issue per step (order epic kun#249, slice
// kun#252; design on kun#256). The model only proposes steps; everything that decides what
// is allowed is deterministic and exported for the tests.
export const PLAN_LANES = ["lookup", "research", "build", "mechanical", "free"];
/** Lanes whose steps read and answer; they leave no commit. */
const READ_LANES = ["lookup", "research"];
export const MAX_STEPS = 8;
export const MAX_RUNNING = 2;

// "databayt/kun#256" | "kun#256" | "256" -> { repo: "kun", n: 256 }
export function parseRef(s, defaultRepo = "databayt/kun") {
  const m = /^(?:[A-Za-z0-9_.-]+\/)?(?:([A-Za-z0-9_.-]+)#)?(\d+)$/.exec(String(s || "").trim());
  if (!m) return null;
  return { repo: m[1] || defaultRepo.split("/").pop(), n: Number(m[2]) };
}

// Formula ids by department: departments/<d>/formulas/*.md open with a JSON frontmatter.
export function loadFormulas(root = KUN) {
  const out = new Map();
  const dir = path.join(root, "departments");
  let ds = [];
  try {
    ds = fs.readdirSync(dir);
  } catch {}
  for (const d of ds) {
    let files = [];
    try {
      files = fs.readdirSync(path.join(dir, d, "formulas"));
    } catch {
      continue;
    }
    for (const f of files.filter((x) => x.endsWith(".md"))) {
      const m = /^---\s*\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(dir, d, "formulas", f), "utf8"));
      let id = null;
      try {
        id = m && JSON.parse(m[1]).id;
      } catch {}
      if (id) out.set(id, { dept: d, file: `departments/${d}/formulas/${f}` });
    }
  }
  return out;
}

// The model's reply -> a steps array, or null. Accepts a bare array, {steps}, or either inside
// prose or a code fence.
export function parseSteps(text) {
  const t = String(text || "");
  const tries = [t, ...[/```(?:json)?\s*([\s\S]*?)```/.exec(t)?.[1]], t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1), t.slice(t.indexOf("["), t.lastIndexOf("]") + 1)];
  for (const c of tries) {
    if (!c) continue;
    try {
      const v = JSON.parse(c);
      const steps = Array.isArray(v) ? v : v?.steps;
      if (Array.isArray(steps)) return steps;
    } catch {}
  }
  return null;
}

// Kahn's algorithm, stable by index. Returns the order of indexes, or null on a cycle.
// deps[i] is the array of indexes step i waits for.
export function topoOrder(deps) {
  const n = deps.length;
  const left = deps.map((d) => new Set(d));
  const order = [];
  const done = new Set();
  while (order.length < n) {
    const i = left.findIndex((d, k) => !done.has(k) && [...d].every((x) => done.has(x)));
    if (i < 0) return null;
    done.add(i);
    order.push(i);
  }
  return order;
}

// Pure and deterministic — no model, no network. ctx: { depts, subs, formulas (Map|Set|array
// of ids), patterns (policy().ask_patterns), repo (default) }. depends_on is 1-based step numbers.
export function validateSteps(raw, ctx) {
  const errors = [];
  if (!Array.isArray(raw) || !raw.length) return { errors: ["no steps"], steps: [], order: [] };
  if (raw.length > MAX_STEPS) errors.push(`${raw.length} steps — at most ${MAX_STEPS}; fold or cut`);
  const ids = ctx.formulas instanceof Map ? new Set(ctx.formulas.keys()) : new Set(ctx.formulas || []);
  const steps = raw.slice(0, 50).map((s, i) => {
    const at = `step ${i + 1}`;
    const title = String(s?.title ?? "").trim();
    const acceptance = String(s?.acceptance ?? "").trim();
    if (!title) errors.push(`${at}: no title`);
    if (!acceptance) errors.push(`${at}: no acceptance (one piece of evidence)`);
    const name = s?.sub || s?.dept;
    const where = name && (ctx.depts.includes(name) ? { dept: name, sub: null } : ctx.subs[name] ? { dept: ctx.subs[name].parent, sub: name } : null);
    if (!where) errors.push(`${at}: unknown department "${name ?? ""}" (not in the packs)`);
    const formula = s?.formula ? String(s.formula) : null;
    if (formula && !ids.has(formula)) errors.push(`${at}: unknown formula "${formula}"`);
    const lane = s?.lane ? String(s.lane) : "build";
    if (lane === "judge") errors.push(`${at}: lane judge needs the owner's word`);
    else if (!PLAN_LANES.includes(lane)) errors.push(`${at}: lane "${lane}" is not one of ${PLAN_LANES.join("|")}`);
    const repo = String(s?.repo || ctx.repo || "kun").replace(/^databayt\//, "");
    if (!/^[A-Za-z0-9_.-]+$/.test(repo)) errors.push(`${at}: bad repo "${repo}"`);
    const dep = (Array.isArray(s?.depends_on) ? s.depends_on : []).map(Number);
    for (const d of dep) {
      if (!Number.isInteger(d) || d < 1 || d > raw.length) errors.push(`${at}: depends on step ${d}, which does not exist`);
      else if (d === i + 1) errors.push(`${at}: depends on itself`);
    }
    const hit = (ctx.patterns || []).find((p) => p.re.test(`${title}\n${acceptance}`));
    const t = pickTool(s?.tool ? String(s.tool) : null, where?.dept ?? null, ctx.tools || {}, ctx.ready || (() => false));
    if (t.error) errors.push(`${at}: ${t.error}`);
    const who = pickAgent(s?.agent, lane);
    if (who.error) errors.push(`${at}: ${who.error}`);
    return { n: i + 1, title, acceptance, dept: where?.dept ?? null, sub: where?.sub ?? null, formula, tool: t.tool ?? null, toolNote: t.note ?? null, agent: who.agent ?? null, lane, repo, deps: dep.filter((d) => Number.isInteger(d) && d >= 1 && d <= raw.length && d !== i + 1), needsOwner: hit ? hit.rule : (t.owner ?? null) };
  });
  const order = topoOrder(steps.map((s) => s.deps.map((d) => d - 1)));
  if (!order) errors.push("the dependencies form a cycle");
  return { errors, steps, order: order || [] };
}

// A child's kun block: <!-- kun: parent=kun#256; step=2; depends=kun#301,mkan#7; lane=build; formula=x; repo=kun -->
export function childMeta(c) {
  const block = /<!--\s*kun:([^>]*?)-->/i.exec(c.body || "")?.[1] || "";
  const f = (k) => new RegExp(`(?:^|[;\\s])${k}=([^;\\s]+)`).exec(block)?.[1] || null;
  const labels = c.labels || [];
  const lab = (p) => labels.find((l) => l.startsWith(p))?.slice(p.length) || null;
  return {
    ref: c.ref || `${c.repo}#${c.number}`,
    title: c.title,
    state: String(c.state || "open").toLowerCase(),
    labels,
    repo: c.repo || f("repo"),
    step: Number(c.step ?? f("step") ?? 1e6),
    depends: c.depends || (f("depends") || "").split(",").filter(Boolean),
    lane: c.lane || f("lane") || lab("lane:") || "build",
    formula: c.formula || f("formula"),
    tool: c.tool || f("tool"),
    agent: c.agent || f("agent"),
    dept: c.dept || lab("dept:"),
    sub: c.sub || lab("sub:"),
  };
}
export const childState = (c, byRef) => {
  if (c.state === "closed") return "closed";
  if (c.labels.includes("needs-owner")) return "needs-owner";
  if (c.labels.includes("in-progress")) return "running";
  if (c.labels.includes("status:review")) return "review";
  const blockers = c.depends.filter((d) => byRef.get(d)?.state !== "closed");
  return blockers.length ? "blocked" : "ready";
};

// Pure: the next child to run, or why none. children are childMeta() rows.
export function pickNext(children, max = MAX_RUNNING) {
  const byRef = new Map(children.map((c) => [c.ref, c]));
  const rows = [...children].sort((a, b) => a.step - b.step || a.ref.localeCompare(b.ref)).map((c) => ({ c, st: childState(c, byRef) }));
  const running = rows.filter((r) => r.st === "running").length;
  if (running >= max) return { pick: null, reason: `${running} children already running (limit ${max} on this Mac)` };
  // Beside a running step only one that may share the Mac with it: both only read, or another repo.
  const going = rows.filter((r) => r.st === "running").map((r) => r.c);
  const hit = rows.find((r) => r.st === "ready" && going.every((g) => together(g, r.c)));
  if (hit) return { pick: hit.c };
  if (rows.length && rows.every((r) => r.st === "closed")) return { pick: null, reason: "every step is closed", done: true };
  const waiting = rows.filter((r) => r.st === "needs-owner");
  return { pick: null, reason: waiting.length ? `nothing ready; ${waiting.map((r) => r.c.ref).join(", ")} wait for the owner's yes` : "nothing ready — the rest is running, in review or blocked" };
}

function decomposePrompt(ask, repo, depts, subs, formulas, tools = {}) {
  const fs_ = [...formulas].map(([id, v]) => `${id} (${v.dept})`).join(", ");
  return [
    "You split one ask into a short ordered plan for a team of agents. Reply with JSON only: no prose, no code fence.",
    `Ask: ${ask}`,
    `Default repo: ${repo}`,
    `Shape: {"steps":[{"title":"<imperative, short>","dept":"<${depts.join("|")}>","sub":"<optional sub-department>","formula":"<optional formula id>","tool":"<optional tool name>","repo":"<repo name>","lane":"<${PLAN_LANES.join("|")}>","agent":"<optional: ${Object.keys(STEP_AGENTS).join("|")}>","depends_on":[<1-based step numbers>],"acceptance":"<the one piece of evidence that proves it done>"}]}`,
    `Rules: at most ${MAX_STEPS} steps. Each step is one lane, 30 minutes or less, with one piece of evidence. Steps that can run in parallel carry no depends_on. Never plan a publish, a production deploy, spending, a message to a person, or deleting data as a step unless the ask names it; the owner decides those.`,
    "The steps go on public issues: never write a person's name, a phone number or an email in a title or an acceptance. Say \"the parent\", \"the principal\", or the CRM record id.",
    `Sub-departments: ${Object.keys(subs).join(", ") || "none"}.`,
    `Formulas: ${fs_ || "none"}.`,
    `Agents: Claude does a step unless it names another. Name one only when the ask does, or for a second opinion on another step's answer, and only on lane ${READ_LANES.join(" or ")}: these agents read and change nothing.`,
    toolsLine(tools),
  ].filter(Boolean).join("\n");
}

function decompose(ask, repo, depts, subs, formulas, tools) {
  const e = engine();
  const row = (e.lanes || {}).judge;
  if (!row?.model) return { error: "no judge lane in engine.json → lanes" };
  if (/fable|mythos/i.test(row.model)) return { error: `the judge lane runs on ${row.model} — attended only, never through Gabriel` };
  if (!fs.existsSync(WRAPPER)) return { error: `${tilde(WRAPPER)} is not installed — run kun's setup.sh` };
  const r = sh(WRAPPER, ["-p", decomposePrompt(ask, repo, depts, subs, formulas, tools), "--output-format", "json", "--max-turns", "3"], {
    env: { ...process.env, KUN_JOB: "gabriel:plan", KUN_LANE: "judge", KUN_MANDATE: "1" },
    timeout: 300000,
  });
  let out = null;
  try {
    out = JSON.parse(r.out);
  } catch {}
  if (!r.ok || out?.is_error) return { error: `the decompose call failed (${r.err.slice(-200) || out?.result || "exit " + r.code})` };
  const steps = parseSteps(out?.result ?? r.out);
  return steps ? { steps } : { error: "the model did not return steps as JSON" };
}

const planCtx = (repo) => ({
  depts: (readJSON(path.join(KUN, ".claude/issues.json"), {}).dept || {}).values || [],
  subs: subdepartments(),
  formulas: loadFormulas(),
  tools: loadTools(KUN),
  ready: paidReady(KUN),
  patterns: policy().ask_patterns,
  repo,
});

const ensureBin = () => path.join(KUN, "scripts/issues/ensure.mjs");
function ensure(args, body) {
  const r = sh("node", [ensureBin(), ...args, "--body-file", "-", "--json"], { input: body });
  if (!r.ok) throw new Error(`ensure.mjs: ${(r.err || r.out).slice(0, 300)}`);
  return JSON.parse(r.out.split("\n").pop());
}

/** The plan as its public issues may show it, while the data policy lets private departments plan: phone numbers and private
 *  emails are masked, and a plan with a client-facing step says how many steps it has in place of the person's words (a name
 *  cannot be found by a rule). Pure. */
export function publicPlan(ask, steps) {
  const client = steps.find((s) => CLIENT_DEPTS.has(s.dept));
  return {
    ask: client ? `A ${client.dept} request in ${steps.length} step${steps.length === 1 ? "" : "s"}` : maskPublic(ask),
    steps: steps.map((s) => ({ ...s, title: maskPublic(s.title), acceptance: maskPublic(s.acceptance) })),
  };
}

// The dry plan for the Machine app: the validated steps, their order, and the input as given, so an
// Accept can open exactly what was previewed (--steps-file) instead of asking the model again.
export function planJSON(ask, repo, v, raw) {
  return { ok: true, dry: true, ask, repo, steps: v.steps, order: v.order, raw };
}

// One status row per child, for the Machine app; children are childMeta() rows.
export function statusJSON(pref, kids, parentClosed = false) {
  const byRef = new Map(kids.map((c) => [c.ref, c]));
  return {
    ok: true,
    parent: pref,
    closed: kids.filter((c) => c.state === "closed").length,
    total: kids.length,
    parentClosed,
    children: kids.map((c) => ({ ref: c.ref, title: c.title, state: childState(c, byRef), dept: c.dept || null, sub: c.sub || null, lane: c.lane, blockedBy: c.depends.filter((d) => byRef.get(d)?.state !== "closed") })),
  };
}

function renderPlan(ask, v, repo) {
  const L = [`plan: ${ask}`, `repo ${repo} · ${v.steps.length} steps`];
  for (const i of v.order) {
    const s = v.steps[i];
    L.push(`  ${s.n}  ${(s.sub ? `${s.dept}/${s.sub}` : s.dept || "?").padEnd(16)} ${s.lane.padEnd(10)} ${s.title}${s.deps.length ? `  (after ${s.deps.join(", ")})` : ""}${s.needsOwner ? `  [needs-owner: ${s.needsOwner}]` : ""}${s.formula ? `  {${s.formula}}` : ""}${s.tool ? `  <${s.tool}>` : ""}`);
    if (s.toolNote) L.push(`       ! ${s.toolNote}`);
    L.push(`       ✓ ${s.acceptance}`);
  }
  return L.join("\n");
}

function planNew(flags, ask) {
  if (!ask) die('plan needs the ask: gabriel plan "add a teacher invite flow to hogwarts" [--repo r] [--for login] [--dry] [--steps-file f] [--json]');
  // --json (the Machine app): one object on the last line of stdout, also on refusal.
  const json = !!flags.json;
  const fail = (errors) => {
    if (!json) die(errors.length === 1 ? errors[0] : `the plan is not valid:\n  - ${errors.join("\n  - ")}`);
    console.log(JSON.stringify({ ok: false, errors }));
    process.exit(1);
  };
  let repo = flags.repo;
  if (!repo && !flags["steps-file"]) {
    const g = sh("node", [path.join(SCRIPTS, "resolve.mjs"), "--project", process.cwd(), ask]);
    try {
      repo = JSON.parse(g.out).repos?.[0]?.id;
    } catch {}
  }
  repo = (repo || "kun").replace(/^databayt\//, "");
  const ctx = planCtx(repo);
  let raw;
  if (flags["steps-file"]) {
    raw = parseSteps(fs.readFileSync(flags["steps-file"], "utf8"));
    if (!raw) fail([`${flags["steps-file"]} holds no steps array`]);
  } else {
    const d = decompose(ask, repo, ctx.depts, ctx.subs, ctx.formulas, ctx.tools);
    if (d.error) fail([d.error]);
    raw = d.steps;
  }
  const v = validateSteps(raw, ctx);
  if (v.errors.length) fail(v.errors);
  if (flags.dry) {
    if (json) return console.log(JSON.stringify(planJSON(ask, repo, v, raw)));
    console.log(renderPlan(ask, v, repo));
    return console.log("\n(dry: nothing opened)");
  }
  const key = `plan-${createHash("sha256").update(`${repo}\n${ask}`).digest("hex").slice(0, 10)}`;
  if (dataOpen()) {
    const pub = publicPlan(ask, v.steps);
    ask = pub.ask;
    v.steps = pub.steps;
  }
  // The parent and every step become issues, most of them in public repos: the same guard as kun-dispatch and sprint.
  const leak = [{ title: ask, body: ask }, ...v.steps.map((s) => ({ title: s.title, body: s.acceptance }))].map(refusePublic).find(Boolean);
  if (leak) fail([`not opened: ${leak}`]);
  if (!json) console.log(renderPlan(ask, v, repo));

  const pol = policy();
  const counts = {};
  for (const s of v.steps) counts[s.dept] = (counts[s.dept] || 0) + 1;
  const pdept = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const who = flags.for ? ["--for", flags.for] : [];
  const table = (refs) => ["| # | step | dept | lane | after |", "| - | ---- | ---- | ---- | ----- |", ...v.steps.map((s) => `| ${s.n} | ${refs[s.n] ? refs[s.n] + " " : ""}${s.title}${s.needsOwner ? " (needs-owner)" : ""} | ${s.sub || s.dept} | ${s.lane} | ${s.deps.join(", ") || "-"} |`)].join("\n");
  const head = `${ask}\n\nA plan of ${v.steps.length} steps, opened by \`gabriel plan\`. Each step is a sub-issue; \`gabriel plan next ${repo}#<this>\` runs the next unblocked one.`;
  const parent = ensure(["--repo", repo, "--title", ask.split("\n")[0].slice(0, 80), "--type", "feature", "--dept", pdept, "--key", key, ...who], `${head}\n\n## Steps\n${table({})}\n\n## Acceptance\n- [ ] every step is closed`);
  const pref = `${repo}#${parent.number}`;
  const refs = {};
  const made = {};
  for (const i of v.order) {
    const s = v.steps[i];
    const dep = s.deps.map((d) => made[d]);
    const block = `<!-- kun: parent=${pref}; step=${s.n}; ${dep.length ? `depends=${dep.join(",")}; ` : ""}lane=${s.lane}; ${s.formula ? `formula=${s.formula}; ` : ""}${s.tool ? `tool=${s.tool}; ` : ""}${s.agent ? `agent=${s.agent}; ` : ""}repo=${s.repo} -->`;
    const body = `${s.title}\n\nStep ${s.n} of ${v.steps.length} in ${pref}: ${ask}\n\n## Acceptance\n- [ ] ${s.acceptance}\n\n${block}`;
    const child = ensure(["--repo", s.repo, "--title", s.title, "--type", "feature", "--dept", s.sub || s.dept, "--key", `${key}-s${s.n}`, "--parent", `databayt/${pref}`, "--label", "order-step", ...(s.needsOwner ? ["--label", "needs-owner"] : []), ...who], body);
    made[s.n] = `${s.repo}#${child.number}`;
    refs[s.n] = made[s.n];
    if (!json) console.log(`  step ${s.n} → ${made[s.n]}${s.needsOwner ? " (needs-owner)" : ""}`);
  }
  const be = backend(pol, false);
  if (!be.act("edit-body", parent.number, `${head}\n\n## Steps\n${table(refs)}\n\n## Acceptance\n- [ ] every step is closed\n\n<!-- kun: task=${key} -->`, repo)) console.error(`gabriel: could not write the step table into ${pref}`);
  if (json) return console.log(JSON.stringify({ ok: true, dry: false, ask, repo, parent: pref, url: parent.url, steps: v.steps.map((s) => ({ n: s.n, ref: made[s.n], needsOwner: s.needsOwner })) }));
  console.log(`\nparent ${pref} · ${parent.url}`);
}

// The accept loop closes a step only when every Acceptance box is ticked (accept.mjs, evidence a) and a commit
// names the step. The run is the one that checks the acceptance, so it ticks the box itself, and only once it holds.
export const stepAcceptance = (n, repo) =>
  `The acceptance is in the issue body: read it with \`gh issue view ${n} --repo databayt/${repo}\`. Commit with \`Refs databayt/${repo}#${n}\`. When the work is green and pushed and the acceptance holds, tick its box on the issue (\`- [ ]\` → \`- [x]\` in the body, with \`gh issue edit ${n} --repo databayt/${repo} --body-file -\`, every other line of the body kept as it is) and say what evidence proves it. If it does not hold, leave the box empty and say why.`;

// The step runs on its lane's model, not as the department's lead (every lead pins opus), so the
// department's own rules travel in the task text instead.
export function deptRules(dept, root = KUN) {
  if (!dept || !/^[a-z][a-z0-9-]*$/.test(dept)) return "";
  const rules = readJSON(path.join(root, "departments", dept, "pack.json"), {})?.constraints;
  return Array.isArray(rules) && rules.length ? `\n\nThe ${dept} department's rules:\n${rules.map((r) => `- ${r}`).join("\n")}` : "";
}

// A finished step is judged at once, by the accept loop's own rules, so the step after it can start: dependants wait for
// `closed`, and nothing schedules the whole loop for a plan. CI on the commit may still be running, or was cancelled by a later push whose own CI will speak for it: a verdict whose only
// gap is that is asked for again; the real (posting) judgement is made once. judge(dry) -> accept.mjs's row, or null.
export const CI_PENDING = /^CI is (pending|cancelled)/;
export function settle(judge, { wait, tries = 40 } = {}) {
  for (let n = 0; ; n++) {
    const probe = judge(true);
    const missing = probe?.missing || [];
    if (n < tries && probe?.result === "HOLD" && missing.length > 0 && missing.every((m) => CI_PENDING.test(m))) {
      wait();
      continue;
    }
    if (!probe || probe.result === "error" || probe.result === "skipped") return { accepted: false, missing: [probe?.why || "the accept loop gave no answer"] };
    const done = judge(false);
    return { accepted: done?.result === "PASS", missing: done?.missing || [done?.why || "the accept loop gave no answer"] };
  }
}
// accept.mjs's answer as one row. `standing` says what the issue is when there is no row: a step its own commit closed was
// judged before, and a call cut by its time limit may already have posted the verdict.
export function judged(r, standing) {
  let row;
  try {
    row = JSON.parse(r.out).results[0];
  } catch {
    if (r.timedOut && standing() === "accepted") return { result: "PASS", missing: [] };
    return { result: "error", why: (r.err || (r.timedOut ? "the accept loop took too long" : "the accept loop gave no answer")).slice(0, 300) };
  }
  return row || (standing() ? { result: "PASS", missing: [] } : null);
}
function settleIssue(ref) {
  const [repo, n] = ref.split("#");
  const standing = () => {
    const v = sh("gh", ["issue", "view", n, "--repo", `databayt/${repo}`, "--json", "state,labels"]);
    if (!v.ok) return null;
    const i = JSON.parse(v.out);
    if (i.state !== "CLOSED") return null;
    return i.labels.some((l) => l.name === "accepted") ? "accepted" : "closed";
  };
  const judge = (dry) => judged(sh("node", [path.join(SCRIPTS, "accept.mjs"), "--issue", ref, "--json", ...(dry ? ["--dry-run"] : [])], { timeout: 300000 }), standing);
  return settle(judge, { wait: () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000) });
}

// Why nothing can run now, as one word the Machine app can act on. Pure.
export function idleResult(kids, held = []) {
  const byRef = new Map(kids.map((c) => [c.ref, c]));
  const at = (st) => kids.filter((c) => childState(c, byRef) === st).map((c) => c.ref);
  if (kids.length && kids.every((c) => c.state === "closed")) return { result: "done", refs: [] };
  if (at("running").length) return { result: "busy", refs: at("running") };
  if (held.length || at("review").length) return { result: "held", refs: held.length ? held : at("review") };
  if (at("needs-owner").length) return { result: "needs-owner", refs: at("needs-owner") };
  return { result: "blocked", refs: at("blocked") };
}

function closePlan(be, p) {
  be.act("comment", p.n, "Gabriel: every step is closed — closing the plan.", p.repo);
  be.act("close", p.n, "completed", p.repo);
}

// --json (the Machine app): a line {"event":"step",...} when a step starts, then one object on the last line:
// result ran (accepted), held (missing), failed, done, needs-owner, busy, blocked. It exits 0 whatever the step did.
/** Whether private work must stay on Claude for this step: the switch is closed, and the department, the formula or the issue is private. */
function heldPrivate(step) {
  if (dataOpen()) return false;
  const f = step.formula && loadFormulas().get(step.formula);
  const pack = readJSON(path.join(KUN, "departments", step.dept || "-", "pack.json"), null);
  let head = "";
  try {
    if (f) head = fs.readFileSync(path.resolve(KUN, f.file), "utf8").slice(0, 4000);
  } catch {
    return true;
  }
  return !pack || pack.data === "private" || (step.labels || []).includes("data:private") || /["']?data["']?\s*:\s*["']?private/.test(head);
}
/** A step that names another agent, done by it: null when it names none; `{ instead }` in place of a run it could not do is Claude's run. */
function agentStep(step, repo, be) {
  if (!step.agent) return null;
  const { agent, error } = pickAgent(step.agent, step.lane);
  const claude = (why) => ({ ...runTask({ repo, lane: step.lane, job: `plan:${step.ref}` }, step.task), instead: why });
  if (!agent) return claude(error || "no agent is named");
  if (heldPrivate(step)) return claude("this is private work and stays on Claude");
  const n = step.ref.split("#")[1];
  const at = ["--repo", repo.includes("/") ? repo : `databayt/${repo}`];
  const read = () => sh("gh", ["issue", "view", n, ...at, "--json", "body", "-q", ".body"]);
  const body = read();
  if (!body.ok) return claude("its issue could not be read");
  const r = runAgent(agent, maskKeys(agentTask(body.out, acceptanceOf(body.out), deptRules(step.dept))), repoDir(repo));
  if (!r.ok) return claude(r.why);
  // It cannot reach GitHub: its own word on the proof ticks the one box of its issue, as a Claude step ticks its own.
  if (r.met) {
    const now = read();
    if (now.ok) be.act("edit-body", n, now.out.replace(/^- \[ \] /m, "- [x] "), repo);
  }
  return { ...r, agent };
}
function planNext(flags, parentArg) {
  const pol = policy();
  const p = parseRef(parentArg, pol.repo);
  if (!p) die("plan next needs the parent: gabriel plan next kun#256");
  const pref = `${p.repo}#${p.n}`;
  const json = !!flags.json;
  const dry = !!flags.dry || !!process.env.GABRIEL_FIXTURE;
  const be = backend(pol, dry);
  const line = (o) => json && console.log(JSON.stringify(o));
  const say = (text) => !json && console.log(text);
  const end = (o) => line({ ok: true, parent: pref, step: null, missing: [], reason: null, ...o });
  let kids = be.children(pref).map(childMeta);
  // Steps that finished before and still wait for a verdict come first: one of them may be what the rest waits for.
  const missing = [];
  const held = [];
  if (!dry) {
    const waiting = kids.filter((c) => childState(c, new Map()) === "review");
    for (const c of waiting) {
      const v = settleIssue(c.ref);
      say(`${c.ref}: ${v.accepted ? "accepted" : `held — ${v.missing.join("; ")}`}`);
      if (!v.accepted) {
        held.push(c.ref);
        missing.push(...v.missing);
      }
    }
    if (waiting.length > held.length) kids = be.children(pref).map(childMeta);
  }
  const { pick, reason } = pickNext(kids, MAX_RUNNING);
  if (!pick) {
    const idle = idleResult(kids, held);
    if (idle.result === "done" && be.parentState(pref) === "open") closePlan(be, p);
    say(`plan ${pref}: ${reason}`);
    return end({ ...idle, missing, reason });
  }
  const R = pick.repo || p.repo;
  const step = { ref: pick.ref, title: pick.title, n: pick.step, lane: pick.lane, ...(pick.agent ? { agent: pick.agent } : {}) };
  say(`plan ${pref}: next is ${pick.ref} (lane ${pick.lane}) — ${pick.title}`);
  if (dry) {
    say("(dry: nothing run)");
    return end({ result: "ready", step });
  }
  if (!repoDir(R)) {
    say(`${R} is not cloned on this machine`);
    return end({ result: "failed", step, reason: `${R} is not cloned on this machine` });
  }
  const f = pick.formula && loadFormulas().get(pick.formula);
  const task = `${pick.title}\n\nThis is ${pick.ref} (step ${pick.step} of ${pref}).${f ? ` Follow the formula ${pick.formula}: ${f.file}.` : ""}${pick.tool ? toolRule(pick.tool, pick.dept, loadTools(KUN)) : ""} ${stepAcceptance(pick.ref.split("#")[1], R)}${deptRules(pick.dept)}`;
  const n = Number(pick.ref.split("#")[1]);
  // The claim is on GitHub before the step is announced: the next pick, here or on another computer, already sees it.
  if (!be.act("label", n, "in-progress", R)) {
    say(`${pick.ref} could not be claimed`);
    return end({ result: "failed", step, reason: `could not mark ${pick.ref} as running on GitHub, so it was not started` });
  }
  line({ event: "step", step });
  let r;
  try {
    r = agentStep({ ...pick, task }, R, be) ?? runTask({ repo: R, lane: pick.lane, job: `plan:${pick.ref}` }, task);
  } finally {
    be.act("unlabel", n, "in-progress", R);
  }
  const swap = r.instead ? `\n\n(${r.instead}, so Claude did this step.)` : "";
  if (swap && r.result) r.result += swap;
  const tail = r.agent ? `\n\n— lane ${pick.lane} · ${r.models.join(", ")}, read only` : `\n\n— lane ${pick.lane} · ${(r.models || []).join(", ") || "model unknown"} · ${r.turns ?? "?"} turns · $${r.cost?.toFixed?.(3) ?? "?"}\n— evidence: ${r.noteWritten ? "progress note on the owner's Mac" : "no progress note was written — treat this as unverified"}; ledger job \`plan:${pick.ref}\``;
  // A step that only reads leaves no commit: its written answer is what it made, and the accept loop takes a receipt for that.
  const receipt = r.ok && READ_LANES.includes(pick.lane) ? "<!-- kun:receipt -->\nArtifacts: the answer below.\n\n" : "";
  keepAnswer(R, n, r);
  be.act("comment", n, `${receipt}Gabriel${r.ok ? "" : " (the run did not finish)"}:\n\n${publicAnswer(r.error || r.result, pick.dept)}${tail}`, R);
  if (!r.ok) {
    say(`${pick.ref} did not finish`);
    end({ result: "failed", step, reason: String(r.error || r.result || "the run did not finish").slice(0, 600) });
    if (!json) process.exitCode = 1;
    return;
  }
  be.act("label", n, "status:review", R);
  const v = settleIssue(pick.ref);
  say(v.accepted ? `ran ${pick.ref}; accepted` : `ran ${pick.ref}; held — ${v.missing.join("; ")}`);
  end({ result: v.accepted ? "ran" : "held", step, missing: v.accepted ? [] : v.missing });
}

// The app stopped a step in the middle: its run is dead, so the step must not read as running for ever.
function planStop(flags, ref) {
  const pol = policy();
  const p = parseRef(ref, pol.repo);
  if (!p) die("plan stop needs the step: gabriel plan stop kun#257");
  const be = backend(pol, !!flags.dry || !!process.env.GABRIEL_FIXTURE);
  const ok = be.act("unlabel", p.n, "in-progress", p.repo);
  console.log(flags.json ? JSON.stringify({ ok, ref: `${p.repo}#${p.n}` }) : `${p.repo}#${p.n} is free to run again`);
}

// The step's issue with the change in it, above the kun block: the run reads the body, so it sees the change. Pure.
export function changedBody(body, text) {
  const add = `## Change from the person\n${text}`;
  const at = body.search(/<!--\s*kun:/i);
  return at < 0 ? `${body.trimEnd()}\n\n${add}\n` : `${body.slice(0, at).trimEnd()}\n\n${add}\n\n${body.slice(at)}`;
}

// "Change step 3 to …" from the chat. Only a step that has not started: a running one has read its issue already.
function planChange(flags, parentArg, n, text) {
  const pol = policy();
  const p = parseRef(parentArg, pol.repo);
  if (!p || !/^\d+$/.test(String(n)) || !text?.trim()) die('plan change needs the parent, the step and the change: gabriel plan change kun#256 3 "use the short version"');
  const be = backend(pol, !!flags.dry || !!process.env.GABRIEL_FIXTURE);
  const end = (o) => console.log(flags.json ? JSON.stringify({ ok: false, ref: null, reason: null, ...o }) : o.ok ? `${o.ref} is changed` : `not changed: ${o.reason}`);
  const raw = be.children(`${p.repo}#${p.n}`);
  const kids = raw.map(childMeta);
  const i = kids.findIndex((c) => c.step === Number(n));
  if (i < 0) return end({ reason: "missing" });
  const ref = kids[i].ref;
  const st = childState(kids[i], new Map(kids.map((c) => [c.ref, c])));
  if (st === "closed" || st === "running" || st === "review") return end({ ref, reason: st });
  if (refusePublic({ title: "", body: text })) return end({ ref, reason: "private" });
  const ok = be.act("edit-body", Number(ref.split("#")[1]), changedBody(raw[i].body || "", text.replaceAll("<!--", "").trim()), kids[i].repo || p.repo);
  end({ ok, ref, reason: ok ? null : "github" });
}

// Every plan whose steps are all closed gets the same close `plan status` gives one parent. Run by the
// maintain tick, so a finished plan closes without anyone asking. It reads issues and closes parents; it
// never runs a step.
function planSweep(flags) {
  const pol = policy();
  const dry = !!flags.dry || !!process.env.GABRIEL_FIXTURE;
  const be = backend(pol, dry);
  const refs = stuckParents(be.steps(), (ref) => be.parentState(ref) === "open");
  if (!refs.length) return console.log("plan sweep: no finished plan is open");
  for (const ref of refs) {
    const p = parseRef(ref, pol.repo);
    if (!p) continue;
    if (!dry) {
      closePlan(be, p);
    }
    console.log(`plan sweep: ${dry ? "would close" : "closed"} ${ref}`);
  }
}

/** What each step came to, for one joined answer: the whole answer when it is on this computer, else what its issue says, else
 *  that there is none. A step without an answer is named, never left out. `here(ref)` and `said(ref)` return { ok, text } or null. */
export function resultsJSON(pref, kids, here, said) {
  const byRef = new Map(kids.map((c) => [c.ref, c]));
  return {
    ok: true,
    parent: pref,
    steps: kids.map((c) => {
      const own = here(c.ref);
      const got = own?.text ? own : said(c.ref);
      return { ref: c.ref, title: c.title, state: childState(c, byRef), dept: c.dept || null, answered: !!got?.text, ok: !!got?.ok && !!got?.text, here: !!own?.text, text: got?.text || "" };
    }),
  };
}
/** A step's answer as its issue holds it: the last one Gabriel wrote, without the receipt and the line of facts under it. */
export function answerIn(comments) {
  const c = (comments || []).findLast((b) => /^(?:<!-- kun:receipt -->[\s\S]*?\n\n)?Gabriel(?: \([^)]*\))?:\n/.test(b));
  if (!c) return null;
  const head = /Gabriel( \([^)]*\))?:\n+/.exec(c);
  return { ok: !head[1], text: c.slice(head.index + head[0].length).split(/\n\n— (?:lane|auto|node) /)[0].trim() };
}
function planResults(flags, parentArg) {
  const pol = policy();
  const p = parseRef(parentArg, pol.repo);
  if (!p) die("plan results needs the parent: gabriel plan results kun#256");
  const pref = `${p.repo}#${p.n}`;
  const fx = process.env.GABRIEL_FIXTURE ? readJSON(process.env.GABRIEL_FIXTURE) : null;
  const kids = backend(pol, true).children(pref).map(childMeta).sort((a, b) => a.step - b.step || a.ref.localeCompare(b.ref));
  const here = (ref) => readJSON(answerFile(...ref.split("#")));
  const said = (ref) => {
    if (fx) return answerIn(fx.answers?.[ref]);
    const [repo, n] = ref.split("#");
    const r = sh("gh", ["issue", "view", n, "--repo", repo.includes("/") ? repo : `databayt/${repo}`, "--json", "comments", "-q", "[.comments[].body]"]);
    try {
      return r.ok ? answerIn(JSON.parse(r.out)) : null;
    } catch {
      return null;
    }
  };
  const out = resultsJSON(pref, kids, here, said);
  if (flags.json) return console.log(JSON.stringify(out));
  for (const s of out.steps) console.log(`${s.ref}  ${s.title}\n${s.answered ? s.text : "(no answer)"}\n`);
}
function planStatus(flags, parentArg) {
  const pol = policy();
  const p = parseRef(parentArg, pol.repo);
  if (!p) die("plan status needs the parent: gabriel plan status kun#256");
  const pref = `${p.repo}#${p.n}`;
  const dry = !!flags.dry || !!process.env.GABRIEL_FIXTURE;
  const be = backend(pol, dry);
  const kids = be.children(pref).map(childMeta).sort((a, b) => a.step - b.step || a.ref.localeCompare(b.ref));
  if (flags.json) {
    // Same close rule as the text view, then one object for the Machine app.
    const all = kids.length > 0 && kids.every((c) => c.state === "closed");
    let closedNow = false;
    if (all && be.parentState(pref) === "open") {
      closePlan(be, p);
      closedNow = !dry;
    }
    return console.log(JSON.stringify(statusJSON(pref, kids, closedNow || (all && be.parentState(pref) !== "open"))));
  }
  if (!kids.length) return console.log(`plan ${pref}: no sub-issues`);
  const byRef = new Map(kids.map((c) => [c.ref, c]));
  console.log(`plan ${pref}: ${kids.filter((c) => c.state === "closed").length} of ${kids.length} closed`);
  for (const c of kids) {
    const st = childState(c, byRef);
    const blockers = c.depends.filter((d) => byRef.get(d)?.state !== "closed");
    const ev = c.state === "closed" ? "accepted" : st === "review" ? "awaiting accept" : "-";
    console.log(`  ${c.ref.padEnd(14)} ${st.padEnd(12)} ${(c.sub ? `${c.dept}/${c.sub}` : c.dept || "-").padEnd(16)} ${c.lane.padEnd(10)} blocked-by ${blockers.join(",") || "-"}  evidence ${ev}  ${c.title.slice(0, 50)}`);
  }
  if (kids.every((c) => c.state === "closed") && be.parentState(pref) === "open") {
    closePlan(be, p);
    console.log(`${dry ? "would close" : "closed"} ${pref}: every step is closed`);
  }
}


// ── score ──────────────────────────────────────────────────────────────────
// One scorecard for the order chain (epic kun#249 §3): gate → prompt → Jibril → department →
// steps → ledger. The functions below are pure; score() reads the three sources.
export const TARGETS = { picked: 80, fail: 10, fable: 0, ownerHours: 48 };
const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : null);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const inWin = (ts, since, now) => {
  const t = Date.parse(ts);
  return Number.isFinite(t) && t >= since && t <= now;
};

// records: parsed prompts.jsonl lines. "line" rows are messages; a "finish" row carries the
// outcome and ms for the same id (the last one wins).
export function scoreGate(records, since, now = Date.now()) {
  const fin = new Map();
  for (const r of records) if (r.k === "finish") fin.set(r.id, r);
  const lines = records
    .filter((r) => r.k === "line" && inWin(r.ts, since, now))
    .map((r) => {
      const f = fin.get(r.id);
      return f ? { ...r, outcome: f.outcome ?? r.outcome, ms: f.ms ?? r.ms } : r;
    });
  const n = lines.length;
  const count = (f) => lines.filter(f).length;
  const picked = count((l) => l.dept);
  const by = {};
  for (const l of lines) by[l.dept || "(none)"] = (by[l.dept || "(none)"] || 0) + 1;
  const outcome = { pending: 0, ok: 0, fail: 0, fallback: 0 };
  for (const l of lines) outcome[l.outcome in outcome ? l.outcome : "pending"]++;
  const ms = lines.filter((l) => l.outcome !== "pending" && l.ms > 0).map((l) => l.ms);
  const formula = count((l) => l.formula), sub = count((l) => l.sub), refined = count((l) => l.enhanced && l.enhanced !== l.raw);
  return { messages: n, picked, pickedPct: pct(picked, n), formula, formulaPct: pct(formula, n), sub, subPct: pct(sub, n), refined, refinedPct: pct(refined, n), fallbackPct: pct(outcome.fallback, n), outcome, medianMs: median(ms), byDept: by };
}

// The doors: how many asks came in through each, and whether each got a destination.
// prompts: prompts.jsonl lines (the app's chat and voice, source typed|voice). resolves: the CLI
// door's ~/.claude/logs/resolve.jsonl rows ({ts, route, repos}); the CLI router names a lane and a
// repo, not a department, so "routed" there means a lane was named. runs: runs.jsonl rows — the
// Hermes bridge (Slack/WhatsApp → Claude Code) runs as job hermes:bridge and the issue door as
// queue:<n>; each run is one ask, and "done" is the share that finished ok.
export function scoreDoors(prompts, resolves, runs, since, now = Date.now()) {
  const lines = prompts.filter((r) => r.k === "line" && inWin(r.ts, since, now));
  const app = (src) => {
    const ls = lines.filter((l) => (l.source || "typed") === src);
    const routed = ls.filter((l) => l.dept).length;
    return { asks: ls.length, routed, routedPct: pct(routed, ls.length) };
  };
  const cl = resolves.filter((r) => r && inWin(r.ts, since, now));
  const routed = cl.filter((r) => r.route).length;
  const withRepo = cl.filter((r) => (r.repos || []).length).length;
  const ran = (test) => {
    const rs = runs.filter((r) => r && test(String(r.job || "")) && inWin(r.ts, since, now));
    const ok = rs.filter((r) => r.status === "ok").length;
    return { asks: rs.length, done: ok, donePct: pct(ok, rs.length) };
  };
  return { typed: app("typed"), voice: app("voice"), cli: { asks: cl.length, routed, routedPct: pct(routed, cl.length), repoPct: pct(withRepo, cl.length) }, hermes: ran((j) => j === "hermes:bridge"), issue: ran((j) => j.startsWith("queue:")) };
}

// A run that carries a person's ask through the chain: Gabriel (run, plan, a plan step), the issue queue, the Hermes
// bridge, a dispatch or a long run. Everything else in the run ledger is a scheduled job.
export const isChainJob = (job) => /^(gabriel:|plan:|queue:|hermes:bridge$|dispatch:|long:)/.test(String(job || ""));

// rows: parsed runs.jsonl lines. Only headless claude runs (they carry a lane) are counted.
export function scoreRuns(rows, since, now = Date.now()) {
  const rs = rows.filter((r) => r && r.lane && inWin(r.ts, since, now));
  const lanes = {};
  for (const r of rs) {
    const l = (lanes[r.lane] ||= { runs: 0, fail: 0, tokens: 0, cost: 0 });
    l.runs++;
    if (r.status === "fail") l.fail++;
    l.tokens += Number(r.tokens) || 0;
    l.cost += Number(r.cost_usd) || 0;
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  for (const l of Object.values(lanes)) { l.cost = r2(l.cost); l.failPct = pct(l.fail, l.runs); }
  const fable = rs.filter((r) => /fable/i.test(`${r.model_actual || ""} ${r.model || ""}`)).length;
  const fail = rs.filter((r) => r.status === "fail").length;
  // The chain's own runs (an ask a person made, through a door or a plan) apart from scheduled jobs, so one broken
  // cron job does not read as the chain failing. The worst jobs are named.
  const chainRs = rs.filter((r) => isChainJob(r.job));
  const jobRs = rs.filter((r) => !isChainJob(r.job));
  const part = (xs) => {
    const f = xs.filter((r) => r.status === "fail").length;
    return { runs: xs.length, fail: f, failPct: pct(f, xs.length) };
  };
  const byJob = new Map();
  for (const r of jobRs) {
    const name = r.job || "(none)";
    if (!byJob.has(name)) byJob.set(name, { job: name, runs: 0, fail: 0 });
    const j = byJob.get(name);
    j.runs++;
    if (r.status === "fail") j.fail++;
  }
  const worst = [...byJob.values()].filter((j) => j.fail).sort((a, b) => b.fail - a.fail).slice(0, 3);
  return { runs: rs.length, fail, failPct: pct(fail, rs.length), fable, tokens: rs.reduce((a, r) => a + (Number(r.tokens) || 0), 0), cost: r2(rs.reduce((a, r) => a + (Number(r.cost_usd) || 0), 0)), lanes, chain: part(chainRs), jobs: { ...part(jobRs), worst } };
}

// The plans whose every step is closed while the parent is still open: what `plan sweep` closes.
export function stuckParents(issues, parentOpen = () => false) {
  const isOpen = (i) => String(i.state).toLowerCase() === "open";
  const parents = new Map();
  for (const i of issues) {
    const p = /<!--\s*kun:[^>]*?\bparent=([^;\s>]+)/i.exec(i.body || "")?.[1];
    if (p) (parents.get(p) || parents.set(p, []).get(p)).push(i);
  }
  return [...parents].filter(([ref, kids]) => !kids.some(isOpen) && parentOpen(ref)).map(([ref]) => ref);
}

// issues: order-step issues {number, repo, body, state, labels, createdAt, closedAt};
// parentOpen(ref) says whether a parent ref ("kun#256") is still open.
export function scoreSteps(issues, since, now = Date.now(), parentOpen = () => false) {
  const isOpen = (i) => String(i.state).toLowerCase() === "open";
  const open = issues.filter(isOpen);
  const has = (i, l) => (i.labels || []).includes(l);
  const owner = open.filter((i) => has(i, "needs-owner"));
  const ages = owner.map((i) => (now - Date.parse(i.createdAt)) / 36e5).filter(Number.isFinite);
  const stuck = stuckParents(issues, parentOpen);
  return {
    opened: issues.filter((i) => inWin(i.createdAt, since, now)).length,
    closed: issues.filter((i) => i.closedAt && inWin(i.closedAt, since, now)).length,
    open: open.length,
    needsOwner: owner.length,
    oldestOwnerHours: ages.length ? Math.round(Math.max(0, ...ages) * 10) / 10 : null,
    inProgress: open.filter((i) => has(i, "in-progress")).length,
    review: open.filter((i) => has(i, "status:review")).length,
    stuckPlans: stuck,
  };
}

export function verdicts(g, r, s) {
  const v = (ok) => (ok ? "ok" : "warn");
  return {
    picked: g.messages ? v(g.pickedPct >= TARGETS.picked) : "n/a",
    fail: r.chain ? (r.chain.runs ? v(r.chain.failPct <= TARGETS.fail) : "n/a") : r.runs ? v(r.failPct <= TARGETS.fail) : "n/a",
    fable: r.fable === TARGETS.fable ? "ok" : "red",
    ownerWait: s.oldestOwnerHours == null ? "ok" : v(s.oldestOwnerHours <= TARGETS.ownerHours),
  };
}

const readJSONL = (p) => {
  try {
    return fs.readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
};

export function scoreAll({ days = 7, now = Date.now(), prompts, resolves = [], runs, steps, parentOpen }) {
  const since = now - days * 864e5;
  const doors = scoreDoors(prompts, resolves, runs, since, now);
  const gate = scoreGate(prompts, since, now), run = scoreRuns(runs, since, now), st = scoreSteps(steps, since, now, parentOpen);
  return { days, since: new Date(since).toISOString(), doors, gate, runs: run, steps: st, verdict: verdicts(gate, run, st) };
}

const MARK = { ok: "✅", warn: "⚠️ ", red: "🔴", "n/a": "· " };
const P = (x) => (x == null ? "-" : `${x}%`);
export function renderScore(sc) {
  const { gate: g, runs: r, steps: s, verdict: v } = sc;
  const o = [`gabriel score — last ${sc.days} day${sc.days === 1 ? "" : "s"}`];
  const d = sc.doors;
  if (d) {
    const row = (name, x, what, key = "routedPct") => `  ${name.padEnd(12)} ${String(x.asks).padStart(4)} asks   ${what} ${P(x[key])}`;
    o.push("", "DOORS", row("chat", d.typed, "dept"), row("voice", d.voice, "dept"), `${row("cli", d.cli, "lane")}   repo ${P(d.cli.repoPct)}`, row("hermes", d.hermes, "done", "donePct"), row("issue", d.issue, "done", "donePct"));
  }
  o.push("", "GATE");
  o.push(`  messages     ${g.messages}   outcome ok ${g.outcome.ok} · fail ${g.outcome.fail} · fallback ${g.outcome.fallback} · pending ${g.outcome.pending}   median ${g.medianMs == null ? "-" : `${Math.round(g.medianMs / 1000)}s`}`);
  o.push(`  picked       ${P(g.pickedPct).padEnd(7)} (${g.picked}/${g.messages})   target >= ${TARGETS.picked}%  ${MARK[v.picked]}`);
  o.push(`  formula      ${P(g.formulaPct).padEnd(7)} sub ${P(g.subPct)}   refined ${P(g.refinedPct)}   fallback ${P(g.fallbackPct)}`);
  o.push(`  by dept      ${Object.entries(g.byDept).sort((a, b) => b[1] - a[1]).map(([d, n]) => `${d} ${n}`).join(" · ") || "-"}`);
  o.push("", "RUNS");
  o.push(`  chain        ${r.chain.runs}   fail ${P(r.chain.failPct)} (${r.chain.fail})   target <= ${TARGETS.fail}%  ${MARK[v.fail]}`);
  o.push(`  jobs         ${r.jobs.runs}   fail ${P(r.jobs.failPct)} (${r.jobs.fail})${r.jobs.worst.length ? `   worst ${r.jobs.worst.map((j) => `${j.job} ${j.fail}/${j.runs}`).join(" · ")}` : ""}`);
  o.push(`  total        ${r.runs}   fail ${P(r.failPct)} (${r.fail})   tokens ${r.tokens.toLocaleString("en")}   notional $${r.cost}`);
  o.push(`  fable        ${r.fable}   target = ${TARGETS.fable}  ${MARK[v.fable]}`);
  for (const [lane, l] of Object.entries(r.lanes).sort((a, b) => b[1].runs - a[1].runs)) o.push(`    ${lane.padEnd(11)} ${String(l.runs).padStart(4)} runs   fail ${P(l.failPct).padEnd(6)} ${l.tokens.toLocaleString("en").padStart(13)} tok   $${l.cost}`);
  o.push("", "STEPS");
  o.push(`  order-steps  opened ${s.opened} · closed ${s.closed} · open ${s.open}   in-progress ${s.inProgress} · review ${s.review}`);
  o.push(`  needs-owner  ${s.needsOwner} waiting   oldest ${s.oldestOwnerHours == null ? "-" : `${s.oldestOwnerHours}h`}   target <= ${TARGETS.ownerHours}h  ${MARK[v.ownerWait]}`);
  o.push(`  stuck plans  ${s.stuckPlans.length ? `${s.stuckPlans.join(", ")} (all steps closed, parent open)` : "none"}`);
  return o.join("\n");
}

function score(flags) {
  const pol = policy();
  const days = Number(flags.days) > 0 ? Number(flags.days) : 7;
  const be = backend(pol, true);
  let steps = [];
  try { steps = be.steps(); } catch (e) { console.error(`gabriel: steps unavailable — ${String(e.message).slice(0, 120)}`); }
  const sc = scoreAll({
    days,
    prompts: readJSONL(process.env.GABRIEL_PROMPTS || path.join(HOME, ".kun/machine/prompts.jsonl")),
    resolves: readJSONL(process.env.GABRIEL_RESOLVES || path.join(HOME, ".claude/logs/resolve.jsonl")),
    runs: readJSONL(process.env.GABRIEL_RUNS || path.join(HOME, ".claude/logs/runs.jsonl")),
    steps,
    parentOpen: (ref) => { try { return be.parentState(ref) === "open"; } catch { return false; } },
  });
  console.log(flags.json ? JSON.stringify(sc, null, 2) : renderScore(sc));
}

// ── main ───────────────────────────────────────────────────────────────────
const HELP = `gabriel — carries a command to whoever runs it, and brings the answer back

  gabriel route "<prompt>"            where the words land, and on which lane
  gabriel run [--repo id] [--lane build] [--turns n] [--minutes n] [--dry] -- "<task>"
  gabriel status                      machine, power, jobs, queue, last runs
  gabriel dark | sleep                screen off now (keeps working) | sleep this Mac by hand
  gabriel queue list | add [--for repo] [--lane l] "<ask>" | approve <n> [lane] | tick [--dry]
  gabriel plan "<ask>" [--repo r] [--for login] [--dry] [--steps-file f] [--json] | next <parent> [--json] | stop <step> | status <parent> | sweep [--dry]
  gabriel node init [--runner c|d] [--window 22:00-06:00] [--repos a,b] | status | tick [--dry] [--now]
  gabriel score [--days N] [--json]   one scorecard: gate, runs, order-steps vs targets

Nothing is published, deployed, spent or sent to a person unattended (engine.json → mandate).`;

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const [cmd, ...argv] = process.argv.slice(2);
  try {
    if (cmd === "route") route(argv.join(" "));
    else if (cmd === "run") {
      const { flags, rest } = parse(argv, ["repo", "dir", "lane", "job", "turns", "minutes", "mode", "runner"]);
      if (!rest.length) die('run needs a task: gabriel run --repo kun -- "fix the failing test in scripts/seek"');
      printRun(runTask(flags, rest.join(" ")));
    } else if (cmd === "status") status();
    else if (cmd === "dark") dark();
    else if (cmd === "sleep") sleepNow();
    else if (cmd === "queue") {
      const [sub, ...qa] = argv;
      const { flags, rest } = parse(qa, ["for", "lane"]);
      if (!sub || sub === "list") queueList();
      else if (sub === "add") queueAdd(flags, rest.join(" "));
      else if (sub === "tick") await tick(!!flags.dry);
      else if (sub === "run") await runOne(rest[0]);
      else if (sub === "clear") clearDead();
      else if (sub === "resume") {
        saveAuto({ fails: 0 });
        console.log("gabriel: the automatic door is open again");
      }
      else if (sub === "approve") {
        const pol = policy();
        if (!/^\d+$/.test(rest[0] || "")) die("queue approve needs the issue number");
        const r = sh("gh", ["issue", "comment", rest[0], "--repo", pol.repo, "--body", `yes${rest[1] ? ` ${rest[1]}` : ""}`]);
        console.log(r.ok ? `approved #${rest[0]} — it runs on the next tick (gabriel queue tick)` : `could not comment: ${r.err.slice(0, 200)}`);
      } else die(`unknown queue command "${sub}"`);
    } else if (cmd === "plan") {
      const { flags, rest } = parse(argv, ["repo", "for", "steps-file"]);
      // A subcommand is a word before `--`; after it everything is the ask ("status of the redesign" is an ask).
      const dash = argv.indexOf("--");
      const sub = dash === 0 ? null : rest[0];
      if (sub === "next") planNext(flags, rest[1]);
      else if (sub === "stop") planStop(flags, rest[1]);
      else if (sub === "change") planChange(flags, rest[1], rest[2], rest.slice(3).join(" "));
      else if (sub === "status") planStatus(flags, rest[1]);
      else if (sub === "results") planResults(flags, rest[1]);
      else if (sub === "sweep") planSweep(flags);
      else planNew(flags, rest.join(" "));
    } else if (cmd === "score") {
      const { flags } = parse(argv, ["days"]);
      score(flags);
    } else if (cmd === "node") {
      const [sub, ...na] = argv;
      const { flags } = parse(na, ["runner", "window", "repos", "runs"]);
      if (sub === "init") nodeInit(flags);
      else if (sub === "tick") nodeTick(flags);
      else nodeStatus();
    } else console.log(HELP);
  } catch (err) {
    die(err?.message || String(err));
  }
}
