// route.mjs — the work-order half of the support loop, shared by loop.mjs (WhatsApp ingest) and classify.mjs (inbox doors).
// Extracted from loop.mjs unchanged: triage (keyword, $0), issueFor/postIssue (the scrubbed GitHub work order), the gh door,
// and the two shared steps both ingest paths run after the scrub: applyRoute (tier -> stage) and placeWorkOrder (blocked / dry-run / post).
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  HERE, school, privateDir, SLA_MIN, readJson, writeJson, isLive, laneFor, matchGuide, TOPIC_GUIDE, guideBySlug, fold, supportCfg, rawFile,
} from "./lib.mjs";

export const ISSUE_REPO = "databayt/hogwarts";
const now = () => new Date();
const iso = (d = now()) => d.toISOString();
export const rawPath = (c) => { privateDir(c.school, "cases"); return rawFile(c.school, c.id); };
export const loadRaw = (c) => readJson(rawPath(c), null);
export const outboxFile = (sname, name) => path.join(privateDir(sname, "outbox"), name);
export const snippet = (t, n) => t.replace(/\s+/g, " ").trim().slice(0, n);

// ── triage (a script: $0) ────────────────────────────────────────────────────────────────────
let _kbList;
export function kbEntries(force = false) {
  const f = path.join(privateDir("_shared", "cache"), "kb-list.json");
  const c = readJson(f, null);
  if (!force && c && Date.now() - new Date(c.at).getTime() < 30 * 60 * 1000) return c.entries;
  if (_kbList && !force) return _kbList;
  const r = spawnSync("node", [path.join(HERE, "kb.mjs"), "list"], { encoding: "utf8", timeout: 120000 });
  if (r.status !== 0) return c?.entries || (_kbList = []);
  const entries = (r.stdout || "").split("\n").map((l) => /^(\S+)\s+(LIVE|RETIRED|PROMOTED)\s+(\S+)\s+(\S+)\s+(\d{4}-\d{2}-\d{2})\s+(.*)$/.exec(l)).filter(Boolean)
    .map((m) => ({ id: m[1], status: m[2], school: m[3], guideSlug: m[4] === "-" ? null : m[4], createdAt: m[5], symptom: m[6] }));
  writeJson(f, { at: iso(), entries });
  return (_kbList = entries);
}
export const words = (s) => new Set(fold(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3));
// LIVE KB entries ranked by word overlap of their symptom with the text's word set (best first, zero overlap dropped).
export const rankKb = (tw, entries) => entries.filter((e) => e.status === "LIVE")
  .map((e) => ({ e, n: [...words(e.symptom)].filter((w) => tw.has(w)).length })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
export function triage(text, topic) {
  const g = matchGuide(text);
  const tw = words(text);
  const kb = rankKb(tw, kbEntries())[0];
  const kbHit = kb && kb.n >= 3 ? kb.e : null;
  const covered = !!(kbHit || (g && g.hits >= 2));
  const tier = covered ? 0 : ["login", "mic-camera", "live-class", "accounts"].includes(topic) ? 2 : 1;
  return { tier, guideSlug: kbHit?.guideSlug || (g && g.hits >= 2 ? g.slug : TOPIC_GUIDE[topic]) || "contact", kbEntry: kbHit?.id || null, covered };
}
export const stageAfterTriage = (tier) => (tier >= 3 ? "fix" : tier === 2 ? "diagnose" : "draft");
export const slaDue = (tier, from = now()) => iso(new Date(from.getTime() + SLA_MIN[tier] * 60000));

// ── work orders ──────────────────────────────────────────────────────────────────────────────
// "29/11/2026 18:28" — never "2026-11-29 18:28": the phone rule reads digit runs with dashes and spaces.
const hm = (i) => new Date(i).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short", hour12: false }).replace(",", "");
export function issueFor(c, raw, tri) {
  const chat = raw.chat;
  const snip = snippet(raw.text || "", 400);
  const title = ("[" + c.topic + "] " + (snippet(raw.text || "", 80) || "question in the " + chat + " group")).slice(0, 120);
  const g = guideBySlug(tri?.guideSlug);
  // Ledger labels (databayt/kun#214): the case is born ready, so a closed one scores. `for:` is the support person's kun
  // login — the school config's supportLogin, else $KUN_LOGIN; absent on a machine that has neither (the issue still posts).
  const who = school(c.school).supportLogin || (process.env.KUN_LOGIN || "").trim();
  const ledger = ["dept:support", "type:" + (["mic-camera", "live-class"].includes(c.topic) ? "bug" : "ops"), "rate:1", ...(who ? ["for:" + who] : [])];
  const labels = ["support", "stage:" + c.stage, "lane:" + c.lane, "tier:" + c.tier, ...ledger];
  const body = [
    "## Task", "Resolve a " + c.topic + " support case from the " + c.school + " school (" + chat + " group), tier " + c.tier + ". Stage now: " + c.stage + ".", "",
    "## Context (scrubbed)", snip ? "> " + snip : "> (voice note - transcript pending)", "", "Case " + c.id.replaceAll("-", "/") + " - opened " + hm(c.openedAt) + " - SLA due " + hm(c.slaDueAt), "",
    "## References",
    "- Guide: " + (g ? g.slug + " (content/docs-ar/support/" + g.slug + ".mdx)" : "none matched"),
    tri?.kbEntry ? "- Live KB entry: " + tri.kbEntry : "- KB: no live entry covers it",
    "- Block records: src/components/chatbot/README.md, ISSUE.md", "",
    "## Constraints", "- Raw messages, names, phones and PINs never go in this thread (the roster scrub blocks a post that has them).",
    "- Production is read-only until Abdout types apply; no deploys in the school day; sending to the group is a human gate.", "",
    "## Deliverable",
    c.stage === "diagnose" ? "A root cause with evidence (read-only queries), then hand off with a comment and label change to stage:draft (or stage:fix if code must change)."
      : c.stage === "fix" ? "A code fix on main with tests green, then label stage:review." : "The next stage's output as a comment, then change the stage label.", "",
    "## Acceptance criteria", "- Root cause stated with evidence.", "- A reply draft in the school's language, 600 characters or fewer, scrub clean.", "- The answer is recorded in the knowledge base once confirmed.", "",
    "<!-- case:" + c.id.replaceAll("-", "/") + " -->",
    "<!-- kun: task=support-" + c.id + " -->",
  ].join("\n");
  return { title, body, labels };
}
// Trial switch: a second reason (besides live) to post issues, comments and labels. Nothing else keys off it.
export const canPost = () => isLive() || supportCfg().trial === true;
// The only door to gh. With SUPPORT_GH_FIXTURE set no gh process ever starts: the call is appended to <fixture>.posts.jsonl.
export const ghOk = (args, input) => {
  const FIXTURE = process.env.SUPPORT_GH_FIXTURE || "";
  if (!FIXTURE) return spawnSync("gh", args, { encoding: "utf8", input, timeout: 60000 });
  fs.appendFileSync(process.env.SUPPORT_GH_POSTS || FIXTURE + ".posts.jsonl", JSON.stringify({ at: new Date().toISOString(), args, input: input || null }) + "\n");
  return { status: 0, stdout: "https://github.com/" + ISSUE_REPO + "/issues/9999\n", stderr: "" };
};
export function postIssue(c, p) {
  for (const l of p.labels) ghOk(["label", "create", l, "--repo", ISSUE_REPO, "--force", "--color", l.startsWith("tier") ? "d93f0b" : l.startsWith("lane") ? "0e8a16" : l.startsWith("stage") ? "1d76db" : l.startsWith("dept:") ? "1d76db" : l.startsWith("type:") ? "5319e7" : l.startsWith("rate:") ? "fbca04" : l.startsWith("for:") ? "0e8a16" : "5319e7"]);
  const r = ghOk(["issue", "create", "--repo", ISSUE_REPO, "--title", p.title, "--body-file", "-", ...p.labels.flatMap((l) => ["--label", l])], p.body);
  const url = (r.stdout || "").trim().split("\n").pop();
  const n = /\/issues\/(\d+)/.exec(url || "");
  if (r.status !== 0 || !n) throw new Error("gh issue create failed: " + (r.stderr || "").slice(0, 200));
  return { issue: Number(n[1]), url };
}

// ── shared by both ingest paths (WhatsApp in loop.mjs, inbox doors in classify.mjs) ─────────────────
// A triaged case takes its tier's stage, lane and SLA and goes to the agent.
export function applyRoute(c, tri) {
  c.tier = tri.tier; c.stage = stageAfterTriage(tri.tier); c.lane = laneFor(c.stage); c.slaDueAt = slaDue(tri.tier); c.waitingOn = "agent";
}
// The work order of a routed case: blocked by the scrub (nothing posted, nothing trimmed), a dry-run outbox file, or a real issue.
// bad = the scrub results that failed; m = meta[c.id]; wo = { title, body, labels }.
export function placeWorkOrder(c, m, wo, bad, { live, log = () => {}, post = postIssue } = {}) {
  const file = outboxFile(c.school, c.id + "-issue.md");
  if (bad.length) {
    const kinds = [...new Set(bad.flatMap((r) => (r.hits || []).map((h) => h.kind)))].join(",");
    m.blocked = "work order blocked by scrub (" + kinds + ") - not posted, not trimmed";
    c.waitingOn = "human";
    fs.writeFileSync(file, "BLOCKED: " + m.blocked + "\n(no post body written)\n");
    log("  " + c.id + ": " + m.blocked);
  } else if (!live) {
    fs.writeFileSync(file, "DRY-RUN (jobs.$support.live=false, trial off) - would create in " + ISSUE_REPO + "\nLabels: " + wo.labels.join(", ") + "\nTitle: " + wo.title + "\n\n" + wo.body + "\n");
    log("  " + c.id + ": dry-run work order -> " + file);
  } else {
    try { const r = post(c, wo); c.issue = r.issue; c.url = r.url; log("  " + c.id + ": issue #" + r.issue); } catch (e) { m.blocked = String(e.message); c.waitingOn = "human"; }
  }
  return file;
}
