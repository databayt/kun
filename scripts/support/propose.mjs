#!/usr/bin/env node
// propose.mjs — from a question to a fix a person can approve. It proposes; it never changes the school and never sends.
//   propose(school, case, raw, deps) -> { playbook, who, finding, fix: {verb,args}|null, shadow, held? }
// 1. an open model picks a playbook from masked text (pick.mjs). Its score is not good enough to trust alone, so:
// 2. the playbook's read-only probe looks at the real data, and only a finding in RULES makes a proposal;
// 3. the proposal goes to <cacheRoot>/<school>/fixes/<caseId>.json; the Kun app shows its dry run and a person taps Apply (fix.mjs).
// The automatic-reply decision (auto.mjs) is recorded in shadow.jsonl on the way. Files hold tags and fixed words, never a name.
import fs from "node:fs";
import path from "node:path";
import { cacheRoot, writePrivateJson } from "./lib.mjs";
import { pick as realPick, playbooks } from "./pick.mjs";
import { run as realProbe } from "./probe.mjs";
import { decide, record } from "./auto.mjs";

// playbook -> finding -> the one fix that finding proves. A playbook or finding that is not here never proposes anything.
export const RULES = {
  "empty-timetable": { "no-section": (who) => ({ verb: "place-student", args: { who } }) },
  "teacher-new-or-replaced": { "no-login": (who) => ({ verb: "first-login", args: { who } }) },
  // An admin sees everything, so the request must come from the school's own admin group.
  "make-admin": Object.fromEntries(["has-classes", "no-classes"].map((f) => [f, (who, { raw, probe }) => (raw.chat === "admin" && probe.role === "TEACHER" ? { verb: "set-role", args: { who, role: "ADMIN" } } : null)])),
};
export const fixFile = (school, caseId, root = cacheRoot()) => path.join(root, school, "fixes", caseId + ".json");

export async function probeLine(args, probe = realProbe) {
  let line = "";
  await probe(args, { out: (l) => (line = l) });
  try { return JSON.parse(line); } catch { return { ok: false, error: "no-result" }; }
}

export async function propose(school, c, raw, deps = {}) {
  const file = fixFile(school, c.id, deps.root);
  fs.rmSync(file, { force: true }); // an older proposal is never left standing beside a new answer
  const p = await (deps.pick || realPick)(school, c.id, raw.text || "", { senders: [raw.sender].filter(Boolean) });
  const d = decide({ case: c, raw, pick: p, meta: deps.meta || {}, sentToday: 0 });
  (deps.record || record)(d);
  const res = { playbook: p.playbook, who: p.who || null, finding: null, fix: null, shadow: d.would, ...(p.held ? { held: p.held } : {}) };
  const pb = playbooks().find((x) => x.id === p.playbook);
  if (p.held || !pb?.probe || !p.who) return res;
  const probe = await (deps.probeLine || probeLine)([school, pb.probe, "--case", c.id, "--who", p.who]);
  res.finding = probe.finding || probe.error || null;
  const rule = probe.ok && Object.hasOwn(RULES, pb.id) && Object.hasOwn(RULES[pb.id], probe.finding) ? RULES[pb.id][probe.finding] : null;
  res.fix = rule ? rule(p.who, { raw, probe }) : null;
  if (res.fix) writePrivateJson(file, { v: 1, playbook: pb.id, ...res.fix, finding: probe.finding });
  return res;
}
