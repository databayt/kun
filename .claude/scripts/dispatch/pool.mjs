#!/usr/bin/env node
// pool.mjs — small issues the free pool picks up by itself (databayt/kun#427). Rules only: no model decides what is picked.
//
//   node pool.mjs            what would be picked now, and why the rest would not (changes nothing)
//
// An issue labelled `pool` carries scope, check and its failing test. When every rule holds, a child dispatch task is filed
// and the runner does it like any other: in a copy, the check decides, a patch waits for a person. The issue itself keeps
// its place in the ledger: the closed child credits it (ledger.mjs parentRefOf).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fenced } from "../../../scripts/reports/gate.mjs";
import { credit } from "../harvest/credit.mjs";
import { refusePublic } from "../lib/public-guard.mjs";
import { KUN_DIR, STATE_DIR, authorMayRun, login, parseBrief, parseTests, realGh, testBlock } from "./lib.mjs";
import { send } from "./send.mjs";

export const LABEL = "pool", SENT = "pool:sent";
// report: its words come from a stranger even though our own account files it. The rest is private, machine-made or on hold.
const NEVER = ["report", "data:private", "dispatch", "long", "queue", "standing", "paused", "needs-human", "challenge"];
const labelsOf = (i) => (i.labels || []).map((l) => l.name || l);
const LOOK_MS = 10 * 60e3, DAY = 86400e3;

export function loadPool(file = path.join(KUN_DIR, ".claude/pool.json")) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return { enabled: false }; }
}

const plainFile = (f) => /^[A-Za-z0-9._@()[\]-]+(\/[A-Za-z0-9._@()[\]-]+)*$/.test(f) && !f.split("/").some((p) => p === ".." || p === ".") && /\.[A-Za-z0-9]+$/.test(f);

/** Why this work may not be done unattended, or null. Pure. `repo` is the short name. */
export function refuseWork({ repo, scope, check, tests = [] }, conf) {
  const rules = conf.repos?.[repo];
  if (!rules) return `${repo} is not in .claude/pool.json`;
  if (!scope || !check) return "it needs both scope and check";
  const files = String(scope).split(",").map((s) => s.trim()).filter(Boolean);
  if (files.length > conf.max_files) return `${files.length} files in scope, more than ${conf.max_files}`;
  for (const f of [...files, ...tests.map((t) => t.file)]) if (!plainFile(f)) return `"${f}" is not a plain file path`;
  if (!tests.length) return "it carries no failing test";
  for (const t of tests) {
    if (!/\.test\.[a-z]+$/.test(t.file)) return `${t.file} is not a test file`;
    if (!check.includes(t.file)) return `the check does not run ${t.file}`;
  }
  const own = files.find((f) => /\.(test|spec)\./.test(f) || /(^|\/)tests?\//.test(f) || check.includes(f));
  if (own) return `${own} is part of the proof, so the worker may not change it`;
  const inside = files.map((f) => { const a = (rules.allow || []).find((p) => f.startsWith(p)); return a ? f.slice(a.length) : f; });
  const wall = fenced(inside, rules.fence);
  return wall ? `${wall} is a file only a person changes` : null;
}

/** Why this issue is not picked, or null. Pure. */
export function refuseIssue(issue, conf) {
  const bad = labelsOf(issue).find((l) => NEVER.includes(l) || l.startsWith("claimed:"));
  if (bad) return `it is labelled ${bad}`;
  const { cfg } = parseBrief(issue.body || "");
  if (cfg.repo || cfg.cwd || cfg.model) return "repo, cwd and model are not its to choose";
  return refuseWork({ repo: issue.repo.split("/")[1], scope: cfg.scope, check: cfg.check, tests: parseTests(issue.body) }, conf)
    || refusePublic({ title: issue.title, body: issue.body });
}

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
function poolOpen() { return credit({ harvest: readJson(path.join(os.homedir(), ".claude/state/harvest.json"), null), runs: [] }).open; }
function freeGb() { const s = fs.statfsSync(os.homedir()); return (s.bavail * s.bsize) / 1e9; }

/** One look. Files at most one child, so a bad batch is never more than one task deep. */
export function pick({ gh = realGh, conf = loadPool(), me = login(gh), stateDir = STATE_DIR, now = Date.now(), log = console.log, open = poolOpen, free = freeGb, mayRun = authorMayRun, sendFn = send, look = false } = {}) {
  if (!conf.enabled || String(conf.machine).toLowerCase() !== String(me).toLowerCase()) return null;
  const file = path.join(stateDir, "pool.json");
  const state = readJson(file, { looked: 0, picks: [] });
  if (!look && now - state.looked < LOOK_MS) return null;
  const save = () => { if (look) return; fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(state)); };
  state.looked = now;
  state.picks = (state.picks || []).filter((t) => now - t < DAY);
  save();
  // What holds the door and since when; aware.mjs warns when it lasts (lib/doors.mjs).
  const stop = (why) => { state.blocked = { why, since: state.blocked?.since ?? now }; save(); log(`pool: ${why}`); return null; };
  if (state.picks.length >= conf.per_day) { delete state.blocked; save(); log(`pool: ${conf.per_day} today already`); return null; }
  if (!open()) return stop("no free source is open");
  if (free() < conf.min_free_gb) return stop(`less than ${conf.min_free_gb} GB free`);
  const list = (repo, label) => JSON.parse(gh(["issue", "list", "--repo", repo, "--label", label, "--state", "open", "--limit", "50", "--json", "number,title,body,labels,author"]) || "[]").map((i) => ({ ...i, repo }));
  const repos = Object.keys(conf.repos).map((r) => `databayt/${r}`);
  const issues = [];
  for (const r of repos) { try { issues.push(...list(r, LABEL)); } catch (e) { log(`pool: ${r}: ${e.message.split("\n")[0]}`); } }
  if (!issues.length) { delete state.blocked; save(); return null; }
  const waiting = repos.flatMap((r) => { try { return list(r, "dispatch"); } catch { return []; } }).filter((i) => /<!-- kun: parent=/.test(i.body || "") && !labelsOf(i).includes("failed"));
  if (waiting.length >= conf.max_waiting) return stop(`${waiting.length} patches wait for review; none picked until one is landed`);
  delete state.blocked; save();
  for (const issue of issues.sort((a, b) => a.number - b.number)) {
    const id = `${issue.repo.split("/")[1]}#${issue.number}`;
    const why = refuseIssue(issue, conf) || (mayRun(gh, issue.repo, issue.author?.login) ? null : "its author has no write access");
    if (why) {
      log(`pool: ${id} not picked: ${why}`);
      if (look || conf.shadow) continue;
      // said once: without the label it is not looked at again until somebody fixes it and adds the label back
      gh(["issue", "edit", String(issue.number), "--repo", issue.repo, "--remove-label", LABEL]);
      gh(["issue", "comment", String(issue.number), "--repo", issue.repo, "--body", `The free pool did not take this: ${why}. Fix that and add the \`${LABEL}\` label again.`]);
      continue;
    }
    log(`pool: ${id} ${look || conf.shadow ? "would be picked" : "picked"}`);
    if (look || conf.shadow) return { id, shadow: true };
    const { brief, cfg } = parseBrief(issue.body);
    gh(["label", "create", SENT, "--repo", issue.repo, "--color", "1d76db", "--description", "A free pool task was filed for this issue", "--force"]);
    gh(["issue", "edit", String(issue.number), "--repo", issue.repo, "--remove-label", LABEL, "--add-label", SENT]);
    state.picks.push(now); save();
    const words = `${issue.title}\n\n${brief.replace(/<!--[\s\S]*?-->/g, "").trim()}\n\nThe failing test is already in place (${parseTests(issue.body).map((t) => t.file).join(", ")}). Read it first; do not change it.`;
    const body = `${words}\n\n<!-- kun: parent=${id} -->\n\n${parseTests(issue.body).map(testBlock).join("\n\n")}`;
    const url = sendFn([body, "--in", issue.repo, "--machine", me, "--scope", cfg.scope, "--check", cfg.check, "--timeout", String(conf.timeout_min)], gh);
    log(`pool: ${id} → ${url}`);
    return { id, url };
  }
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = pick({ look: true });
  if (!r) console.log("pool: nothing to pick");
}
