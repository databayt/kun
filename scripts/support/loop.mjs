#!/usr/bin/env node
// loop.mjs — the support loop (Phase 7). One entry point for the six launchd jobs and the Kun app.
//   loop.mjs ingest [--school s] [--since 48h|ISO] [--reset] [--seed "text"] [--no-advance]
//   loop.mjs read [--school s] [--case id] [--dry-run]   media -> text (whisper, haiku on screenshots); ingest runs it after inbox (--no-read skips)
//   loop.mjs inbox [--school s] [--dry-run]   pull the hogwarts support inbox (report / chatbot / whatsapp doors) into cases.json; ingest runs it first
//   loop.mjs sla | promote | digest | ledger | bench [bench.mjs flags]
//   loop.mjs run <stage> <caseId>      run one stage runner now (a free lane may run in dry-run; paid lanes need live)
//   loop.mjs pin <stage> <lane|clear>  pin a stage to a lane (bench.json + engine.json → jobs.$lanes)
//   loop.mjs send <caseId>             human gate: prints the exact send steps, marks the case send-requested. NEVER sends.
//   loop.mjs check "<text>" [school]   scrub gate on a text (the roster check)
//   loop.mjs status [--json]
// Trial (Ali runs Al-Ibda from Kun; every command prints exactly ONE JSON line on stdout, also on failure):
//   loop.mjs pull                                 read the "support" issues of databayt/hogwarts into cases.json (read-only, any machine)
//   loop.mjs close <caseId> <ali|ali+agent|abdout> [--note "<text>"] [--replied-at ISO]   record the outcome (+ scrubbed comment + label when $support.trial)
//   loop.mjs mark <caseId> <up|down>              Abdout's quality mark (+ label when $support.trial)
//   loop.mjs kbdraft <caseId> --file <json>       scrubbed KB entry draft -> ~/.cache/support/<school>/kb-drafts/<caseId>.json (never the DB)
//   loop.mjs scorecard [--weeks 2]                ~/.claude/state/support/scorecard.json + the autopilot gate
// Posting (issues, comments, labels) happens only when $support.live OR $support.trial is true, always through the scrub gate (blocked, not trimmed).
// Paid lanes, promote --apply and kb add --apply stay on $support.live alone. SUPPORT_GH_FIXTURE=<json> replaces gh entirely (reads from the file,
// writes recorded to <file>.posts.jsonl) so every command can be tested without GitHub.
// Run as a job:  bash ~/.claude/bin/job-run.sh support:ingest -- node <kun>/scripts/support/loop.mjs ingest
// DRY-RUN BY DEFAULT: engine.json → jobs.$support.live is false, so nothing is ever created or commented on GitHub;
// every would-be post is written to ~/.cache/support/<school>/outbox/*.md and the case in cases.json. Raw message text
// lives only in ~/.cache/support/<school>/cases/<id>.json (Mac-local, never a repo). Free/hermes lanes see scrubbed text only.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { runInbox } from "./inbox.mjs";
import { runRead } from "./read.mjs";
import {
  HOME, HERE, school, privateDir, readMessages, groupAsks, realAsks, topicOf, ASK_CHATS, voiceText,
  STATE_DIR, HOGWARTS, STAGES, LANES, DEFAULT_LANE, ENGINE_LANE, SLA_MIN, normLane, readJson, writeJson, engine,
  isLive, laneFor, setEngineLane, scrubBatch, runLane, hasArabic, matchGuide, TOPIC_GUIDE, guideBySlug, draftPrompt, kbPrompt,
  parseJsonObject, guides, fold, supportCfg,
} from "./lib.mjs";

const CASES = path.join(STATE_DIR, "cases.json");
const META = path.join(STATE_DIR, "cases-meta.json"); // extras the shared cases.json interface has no field for
const BENCH = path.join(STATE_DIR, "bench.json");
const KB_TODAY = path.join(STATE_DIR, "kb-today.json");
const ISSUE_REPO = "databayt/hogwarts";
const MAX_CASES = 600, MAX_STAGE_RUNS = 3, DEFAULT_WINDOW_H = 48;
const now = () => new Date();
const iso = (d = now()) => d.toISOString();
const localDay = (d = now()) => d.toLocaleDateString("en-CA");
const log = (...a) => console.log(...a);

const argv = process.argv.slice(2);
const cmd = argv[0];
const flagVal = (k, d) => { const i = argv.indexOf("--" + k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const hasFlag = (k) => argv.includes("--" + k);

// ── state ────────────────────────────────────────────────────────────────────────────────────
const load = () => readJson(CASES, { updated: null, cases: [] });
const loadMeta = () => readJson(META, {});
function save(store, meta) {
  store.cases = store.cases.slice(-MAX_CASES);
  store.updated = iso();
  writeJson(CASES, store);
  writeJson(META, meta);
}
const schoolNames = () => fs.readdirSync(path.join(HERE, "schools")).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
const rawPath = (c) => path.join(privateDir(c.school, "cases"), c.id + ".json");
const loadRaw = (c) => readJson(rawPath(c), null);
const outboxFile = (sname, name) => path.join(privateDir(sname, "outbox"), name);
const snippet = (t, n) => t.replace(/\s+/g, " ").trim().slice(0, n);
const parseWindow = (v) => {
  if (!v) return DEFAULT_WINDOW_H * 3600;
  const m = /^(\d+)([hd])$/.exec(v);
  if (m) return Number(m[1]) * (m[2] === "d" ? 86400 : 3600);
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? DEFAULT_WINDOW_H * 3600 : Math.max(0, (Date.now() - t) / 1000);
};

// ── triage (a script: $0) ────────────────────────────────────────────────────────────────────
let _kbList;
function kbEntries(force = false) {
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
const words = (s) => new Set(fold(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3));
function triage(text, topic) {
  const g = matchGuide(text);
  const tw = words(text);
  const kb = kbEntries().filter((e) => e.status === "LIVE").map((e) => ({ e, n: [...words(e.symptom)].filter((w) => tw.has(w)).length })).sort((a, b) => b.n - a.n)[0];
  const kbHit = kb && kb.n >= 3 ? kb.e : null;
  const covered = !!(kbHit || (g && g.hits >= 2));
  const tier = covered ? 0 : ["login", "mic-camera", "live-class", "accounts"].includes(topic) ? 2 : 1;
  return { tier, guideSlug: kbHit?.guideSlug || (g && g.hits >= 2 ? g.slug : TOPIC_GUIDE[topic]) || "contact", kbEntry: kbHit?.id || null, covered };
}
const stageAfterTriage = (tier) => (tier >= 3 ? "fix" : tier === 2 ? "diagnose" : "draft");
const slaDue = (tier, from = now()) => iso(new Date(from.getTime() + SLA_MIN[tier] * 60000));
const nextStage = (c) => ({ triage: stageAfterTriage(c.tier), diagnose: c.tier >= 3 ? "fix" : "draft", fix: "review", review: "draft", draft: "send", kb: "done" }[c.stage] || "done");

// ── work orders ──────────────────────────────────────────────────────────────────────────────
// "29/11/2026 18:28" — never "2026-11-29 18:28": the phone rule reads digit runs with dashes and spaces.
const hm = (i) => new Date(i).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short", hour12: false }).replace(",", "");
function issueFor(c, raw, tri) {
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
const canPost = () => isLive() || supportCfg().trial === true;
const FIXTURE = process.env.SUPPORT_GH_FIXTURE || "";
// The only door to gh. With SUPPORT_GH_FIXTURE set no gh process ever starts: the call is appended to <fixture>.posts.jsonl.
const ghOk = (args, input) => {
  if (!FIXTURE) return spawnSync("gh", args, { encoding: "utf8", input, timeout: 60000 });
  fs.appendFileSync(process.env.SUPPORT_GH_POSTS || FIXTURE + ".posts.jsonl", JSON.stringify({ at: new Date().toISOString(), args, input: input || null }) + "\n");
  return { status: 0, stdout: "https://github.com/" + ISSUE_REPO + "/issues/9999\n", stderr: "" };
};
function postIssue(c, p) {
  for (const l of p.labels) ghOk(["label", "create", l, "--repo", ISSUE_REPO, "--force", "--color", l.startsWith("tier") ? "d93f0b" : l.startsWith("lane") ? "0e8a16" : l.startsWith("stage") ? "1d76db" : l.startsWith("dept:") ? "1d76db" : l.startsWith("type:") ? "5319e7" : l.startsWith("rate:") ? "fbca04" : l.startsWith("for:") ? "0e8a16" : "5319e7"]);
  const r = ghOk(["issue", "create", "--repo", ISSUE_REPO, "--title", p.title, "--body-file", "-", ...p.labels.flatMap((l) => ["--label", l])], p.body);
  const url = (r.stdout || "").trim().split("\n").pop();
  const n = /\/issues\/(\d+)/.exec(url || "");
  if (r.status !== 0 || !n) throw new Error("gh issue create failed: " + (r.stderr || "").slice(0, 200));
  return { issue: Number(n[1]), url };
}
// Hand a case to the next stage: a comment + label change on its issue (live), else an outbox file (dry-run).
function handoff(c, from, to, note, meta) {
  const text = "## Handoff: " + from + " -> " + to + "\n" + note;
  const sc = scrubBatch(school(c.school).schoolId, [text]);
  if (!sc.results[0].ok) { meta.blocked = "handoff comment failed scrub (" + sc.results[0].hits.map((h) => h.kind).join(",") + ")"; c.waitingOn = "human"; return false; }
  if (canPost() && c.issue) {
    ghOk(["issue", "edit", String(c.issue), "--repo", ISSUE_REPO, "--remove-label", "stage:" + from, "--add-label", "stage:" + to + ",lane:" + c.lane]);
    ghOk(["issue", "comment", String(c.issue), "--repo", ISSUE_REPO, "--body-file", "-"], text);
  } else fs.appendFileSync(outboxFile(c.school, c.id + "-handoffs.md"), text + "\n\n---\n\n");
  return true;
}

// ── stage runners ────────────────────────────────────────────────────────────────────────────
function stagePrompt(stage, c, raw, lane) {
  const free = lane === "hermes" || lane === "free";
  const text = free ? raw.scrubbedText || "" : raw.text || "";
  const g = guideBySlug(c._guide || raw.triage?.guideSlug);
  if (stage === "draft") return draftPrompt({ text, topic: c.topic, guide: g });
  if (stage === "kb") return kbPrompt({ text, topic: c.topic, reply: free ? raw.scrubbedReply : raw.reply });
  const rawRef = "Read the raw case at " + rawPath(c) + " (Mac-local; never paste it into GitHub).";
  const base = ["Case " + c.id + " (" + c.school + ", topic " + c.topic + ", tier " + c.tier + ", issue " + (c.url || "none yet") + ").", rawRef,
    "Follow .claude/skills/school-support/SKILL.md: read-only on production, no sends, no PINs in any output."];
  if (stage === "diagnose") return [...base, "Task: diagnose the root cause with read-only queries (scripts/support/q.sh).", "Deliverable: a short root-cause note (scrubbed wording) and whether code must change.", "Acceptance: evidence cited; no names, phones or PINs."].join("\n");
  if (stage === "fix") return [...base, "You are a sonnet build agent. Task: fix the root cause in the hogwarts repo on main (no branches).", "Constraints: pnpm10 wrapper for tsc/tests/build; only the files the diagnosis names.", "Deliverable: a commit on main; Acceptance: tsc, tests and build green."].join("\n");
  return [...base, "You are the opus judge. Task: review the fix diff for this case.", "Deliverable: exactly APPROVE or SEND BACK plus one reason.", "Acceptance: the issue's acceptance criteria are met."].join("\n");
}
function checkDraft(text, raw) {
  if (text.length > 600) return "over 600 chars";
  if (hasArabic(raw.text || "") !== hasArabic(text) && hasArabic(raw.text || "")) return "language does not match the question";
  return null;
}
async function runStage(c, meta, { explicit = false } = {}) {
  const st = c.stage;
  const raw = loadRaw(c);
  if (!raw) { meta.blocked = "raw case file missing"; return false; }
  let lane = laneFor(st);
  const free = (l) => l === "hermes" || l === "free";
  if (free(lane) && !raw.scrubbedText) { log("  " + c.id + " " + st + ": no scrubbed text -> claude"); lane = "claude"; }
  const prompt = stagePrompt(st, c, raw, lane);
  const pf = outboxFile(c.school, c.id + "-" + st + "-prompt.md");
  fs.writeFileSync(pf, "<!-- lane: " + lane + " -->\n" + prompt + "\n");
  c.lane = lane;
  const allowed = free(lane) ? isLive() || explicit : isLive();
  if (!allowed) { log("  " + c.id + " " + st + ": dry-run - would run on " + lane + " (prompt " + pf + ")"); return false; }
  let res = runLane(lane, prompt, { stage: st, maxTurns: st === "fix" ? 30 : st === "diagnose" ? 15 : 3 });
  if (!res.ok && free(lane)) {
    log("  " + c.id + " " + st + ": " + lane + " failed (" + res.error + ")");
    if (isLive()) { lane = "haiku"; c.lane = lane; res = runLane("haiku", prompt, { stage: st }); }
    else { log("  dry-run: would retry once on haiku"); meta.note = lane + " failed; retry on haiku owed"; return false; }
  }
  if (!res.ok) { meta.note = st + " failed on " + lane + ": " + res.error; log("  " + c.id + " " + st + ": " + meta.note); return false; }
  const out = res.text.trim();
  if (st === "draft") {
    const bad = checkDraft(out, raw);
    const sc = scrubBatch(school(c.school).schoolId, [out]);
    if (bad || !sc.results[0].ok) { meta.note = "draft rejected: " + (bad || "scrub " + sc.results[0].hits.map((h) => h.kind).join(",")); c.waitingOn = "human"; log("  " + c.id + ": " + meta.note); return false; }
    const dir = privateDir(c.school, "replies-" + localDay().slice(5).replace("-", ""));
    c.draftPath = path.join(dir, c.id + ".txt");
    fs.writeFileSync(c.draftPath, out + "\n");
    raw.reply = out; raw.scrubbedReply = out; writeJson(rawPath(c), raw);
  } else if (st === "kb") {
    const e = parseJsonObject(out);
    const ok = e && e.symptom && e.answerAr && e.answerEn && Array.isArray(e.keywords) && e.keywords.length && guideBySlug(e.guideSlug);
    const sc = ok && scrubBatch(school(c.school).schoolId, [e.symptom, e.answerAr, e.answerEn, ...e.keywords]);
    if (!ok || !sc.ok) { meta.note = "kb entry rejected (" + (!ok ? "shape" : "scrub") + ")"; c.waitingOn = "human"; return false; }
    const f = outboxFile(c.school, c.id + "-kb-entry.json");
    writeJson(f, { ...e, source: "case " + c.id, createdBy: "support-loop" });
    const r = spawnSync("node", [path.join(HERE, "kb.mjs"), "add", "--file", f, "--roster-school", school(c.school).schoolId, ...(isLive() ? ["--apply"] : [])], { encoding: "utf8", timeout: 180000 });
    meta.note = "kb add " + (isLive() ? "applied" : "dry run") + " exit " + r.status;
  } else fs.writeFileSync(outboxFile(c.school, c.id + "-" + st + ".md"), out + "\n");
  const to = nextStage(c);
  handoff(c, st, to, "Stage " + st + " done on lane " + lane + (c.draftPath && st === "draft" ? ". A reply draft is waiting for the human gate." : "."), meta);
  c.stage = to;
  c.waitingOn = to === "send" ? "human" : "agent";
  if (to === "done") c.waitingOn = "human";
  if (to !== "send" && to !== "done") { c.lane = laneFor(to); }
  else if (to === "send") c.lane = "human";
  return true;
}
async function advance(store, meta, { explicitId = null } = {}) {
  let n = 0;
  for (const c of store.cases) {
    if (n >= MAX_STAGE_RUNS) break;
    const m = (meta[c.id] ||= {});
    if (c.waitingOn !== "agent" || m.blocked || !["draft", "diagnose", "fix", "review", "kb"].includes(c.stage)) continue;
    n++;
    await runStage(c, m);
    c.updatedAt = iso();
  }
}

// ── ingest ───────────────────────────────────────────────────────────────────────────────────
// The hogwarts inbox door: one JSON-free log line; never fatal (no token on this machine, or the endpoint is down, must not stop WhatsApp ingest).
async function inbox() {
  const r = await runInbox({ dryRun: hasFlag("dry-run"), school: flagVal("school"), log });
  log("inbox: " + JSON.stringify({ fetched: r.fetched, created: r.created, updated: r.updated, blocked: r.blocked, patched: r.patched, ...(r.dryRun ? { dryRun: true } : {}) }));
}
// Media to text on this Mac (voice, video, screenshots); never fatal.
async function read() {
  const r = await runRead({ dryRun: hasFlag("dry-run"), school: flagVal("school"), caseId: flagVal("case"), log });
  log("read: " + JSON.stringify({ candidates: r.candidates, read: r.read, failed: r.failed, skipped: r.skipped, ...(r.dryRun ? { dryRun: true } : {}) }));
}
async function ingest() {
  if (!hasFlag("no-inbox")) { try { await inbox(); } catch (e) { log("inbox: skipped (" + String(e.message).split("\n")[0] + ")"); } }
  if (!hasFlag("no-inbox") && !hasFlag("no-read")) { try { await read(); } catch (e) { log("read: skipped (" + String(e.message).split("\n")[0] + ")"); } }
  const live = canPost();
  const store = load(), meta = loadMeta();
  const want = flagVal("school");
  const seed = flagVal("seed");
  let created = 0, resolved = 0;
  for (const sname of want ? [want] : schoolNames()) {
    const cfg = school(sname);
    const curF = path.join(privateDir(sname, "."), "cursor.json");
    const cur = hasFlag("reset") ? {} : readJson(curF, {});
    const seen = new Set(cur.seen || []);
    const sinceTs = cur.lastTs ? cur.lastTs - 3600 : Math.floor(Date.now() / 1000) - parseWindow(flagVal("since"));
    let msgs = [];
    try { msgs = readMessages(cfg, { sinceTs }); } catch (e) { log(sname + ": cannot read WhatsApp (" + String(e.message).split("\n")[0] + ")"); }
    if (seed) msgs.push({ id: -(Date.now() % 1e9), chat: cfg.chats.admin, ts: Math.floor(Date.now() / 1000), me: 0, type: 0, sender: "seed", text: seed, alias: "admin", voice: false, voiceCached: false });
    const { asks, byChat } = groupAsks(msgs, ASK_CHATS);
    const fresh = realAsks(asks).filter((a) => !a.msgs.some((m) => seen.has(m.id)));
    const us = msgs.filter((m) => m.me === 1);
    const voiceQ = path.join(privateDir(sname, "."), "voice-queue.json");
    const queue = readJson(voiceQ, []);
    const todo = [];
    // 0. cases waiting on a voice transcript that is cached now
    for (const c of store.cases.filter((x) => x.school === sname && x.stage === "ingest")) {
      const raw = loadRaw(c); if (!raw) continue;
      let changed = false;
      for (const m of raw.msgs) if (m.voice && !m.text) { const t = voiceText(sname, String(m.id)); if (t) { m.text = t; changed = true; } }
      if (changed && !raw.msgs.some((m) => m.voice && !m.text)) { raw.text = raw.msgs.map((m) => m.text).filter(Boolean).join(" \n").trim(); raw.voicePending = false; todo.push({ c, raw, resolve: true }); resolved++; }
    }
    // 1. new asks -> cases
    for (const a of fresh) {
      const day = new Date(a.start * 1000).toLocaleDateString("en-CA").replaceAll("-", "");
      const seq = store.cases.filter((x) => x.id.startsWith(sname + "-" + day + "-")).length + 1;
      const id = sname + "-" + day + "-" + String(seq).padStart(3, "0");
      const text = a.msgs.map((m) => m.text).filter(Boolean).join(" \n").trim();
      const voicePending = a.msgs.some((m) => m.voice && !m.voiceCached);
      const ans = us.find((x) => x.ts > a.start && x.ts - a.start <= 86400);
      const peer = !ans && (byChat[a.alias] || []).find((m) => m.me !== 1 && m.sender !== a.sender && m.ts > a.end && m.ts - a.start <= 7200);
      const raw = { id, school: sname, chat: a.alias, chatId: cfg.chats[a.alias], sender: a.sender, createdAt: iso(), msgs: a.msgs.map((m) => ({ id: m.id, ts: m.ts, voice: m.voice, text: m.text })), text, voicePending, scrubbedText: null, answeredBy: ans ? "us" : peer ? "school" : null };
      if (ans) raw.reply = ans.text;
      if (voicePending) for (const m of a.msgs) if (m.voice && !m.voiceCached && !queue.some((q) => q.id === m.id)) queue.push({ id: m.id, chat: a.alias, case: id, queuedAt: iso() });
      const topic = topicOf(text, a.msgs.some((m) => m.voice));
      const c = { id, school: sname, issue: null, url: null, title: "", topic: topic === "voice" ? "other" : topic, stage: "ingest", lane: "script", tier: 1, openedAt: iso(new Date(a.start * 1000)), slaDueAt: iso(), waitingOn: "agent", draftPath: null, updatedAt: iso() };
      store.cases.push(c);
      meta[id] = { answeredBy: raw.answeredBy, source: seed && a.sender === "seed" ? "seed" : "whatsapp" };
      todo.push({ c, raw, resolve: false });
      for (const m of a.msgs) seen.add(m.id);
      created++;
    }
    // 2. a "send-requested" case whose reply now appears in the reply chat -> kb
    for (const c of store.cases.filter((x) => x.school === sname && x.stage === "send" && meta[x.id]?.sendRequestedAt)) {
      const at = new Date(meta[c.id].sendRequestedAt).getTime() / 1000;
      const sent = us.find((m) => m.chat === cfg.replyChat && m.ts > at && m.text);
      if (sent) { const raw = loadRaw(c); raw.reply = sent.text; raw.scrubbedReply = null; writeJson(rawPath(c), raw); c.stage = "kb"; c.waitingOn = "agent"; c.lane = laneFor("kb"); c.updatedAt = iso(); meta[c.id].sentAt = iso(new Date(sent.ts * 1000)); log("  " + c.id + ": reply seen in the group -> kb"); }
    }
    // 3. scrub + triage + work orders, one scrub batch per school
    const prep = todo.map(({ c, raw }) => {
      const tri = triage(raw.text || "", c.topic);
      const wo = tri.tier >= 2 && raw.answeredBy !== "us" ? issueFor({ ...c, tier: tri.tier, stage: stageAfterTriage(tri.tier), lane: laneFor(stageAfterTriage(tri.tier)), slaDueAt: slaDue(tri.tier) }, raw, tri) : null;
      return { c, raw, tri, wo };
    });
    const texts = prep.flatMap((p) => [snippet(p.raw.text || "", 600) || "-", ...(p.wo ? [p.wo.title, p.wo.body] : []), ...(p.raw.reply ? [p.raw.reply] : [])]);
    const sc = prep.length ? scrubBatch(cfg.schoolId, texts) : { results: [] };
    if (sc.error) log(sname + ": scrub unavailable (" + sc.error + ") - failing closed");
    let k = 0;
    for (const p of prep) {
      const { c, raw, tri } = p;
      const rText = sc.results[k++];
      const rWo = p.wo ? [sc.results[k++], sc.results[k++]] : null;
      const rRep = raw.reply ? sc.results[k++] : null;
      raw.scrubbedText = rText?.ok && raw.text ? snippet(raw.text, 600) : null;
      if (rRep?.ok) raw.scrubbedReply = raw.reply;
      raw.triage = tri; raw.voicePending = !!raw.voicePending;
      const m = (meta[c.id] ||= {});
      c.title = "[" + c.topic + "] " + (raw.scrubbedText ? snippet(raw.scrubbedText, 80) : "question in the " + raw.chat + " group");
      if (raw.voicePending) { c.stage = "ingest"; c.waitingOn = "agent"; m.note = "waiting on a voice transcript (queued, never run in this job)"; }
      else if (raw.answeredBy) { c.stage = "done"; c.waitingOn = "human"; c.lane = "human"; c.tier = tri.tier; c.slaDueAt = c.openedAt; m.note = "already answered by " + raw.answeredBy; }
      else { c.tier = tri.tier; c.stage = stageAfterTriage(tri.tier); c.lane = laneFor(c.stage); c.slaDueAt = slaDue(tri.tier); c.waitingOn = "agent"; }
      c.updatedAt = iso();
      writeJson(rawPath(c), raw);
      if (p.wo && !raw.voicePending && !raw.answeredBy) {
        const wo = issueFor(c, raw, tri);
        const bad = [rText, ...rWo].filter((r) => !r.ok);
        const file = outboxFile(c.school, c.id + "-issue.md");
        if (bad.length) {
          const kinds = [...new Set(bad.flatMap((r) => r.hits.map((h) => h.kind)))].join(",");
          m.blocked = "work order blocked by scrub (" + kinds + ") - not posted, not trimmed";
          c.waitingOn = "human";
          fs.writeFileSync(file, "BLOCKED: " + m.blocked + "\n(no post body written)\n");
          log("  " + c.id + ": " + m.blocked);
        } else if (!live) {
          fs.writeFileSync(file, "DRY-RUN (jobs.$support.live=false, trial off) - would create in " + ISSUE_REPO + "\nLabels: " + wo.labels.join(", ") + "\nTitle: " + wo.title + "\n\n" + wo.body + "\n");
          log("  " + c.id + ": dry-run work order -> " + file);
        } else {
          try { const r = postIssue(c, wo); c.issue = r.issue; c.url = r.url; log("  " + c.id + ": issue #" + r.issue); } catch (e) { m.blocked = String(e.message); c.waitingOn = "human"; }
        }
      }
      if (c.stage !== "ingest" && !m.blocked) log("  " + c.id + " [" + c.topic + "] tier " + c.tier + " -> " + c.stage + " on " + c.lane + (tri.covered ? " (covered by " + tri.guideSlug + ")" : ""));
    }
    writeJson(curF, { lastTs: Math.max(cur.lastTs || 0, ...msgs.map((m) => m.ts), 0) || cur.lastTs || Math.floor(Date.now() / 1000), seen: [...seen].slice(-3000), at: iso() });
    writeJson(voiceQ, queue);
  }
  if (!hasFlag("no-advance")) await advance(store, meta);
  save(store, meta);
  log("ingest: " + created + " new case(s), " + resolved + " voice resolved, " + store.cases.length + " total, posting=" + live + " -> " + CASES);
}

// ── sla ──────────────────────────────────────────────────────────────────────────────────────
function sla() {
  const store = load(), meta = loadMeta();
  let bumped = 0, risk = 0;
  for (const c of store.cases) {
    if (c.stage === "done" || Date.now() <= new Date(c.slaDueAt)) continue;
    const m = (meta[c.id] ||= {});
    m.slaMisses = (m.slaMisses || 0) + 1; m.atRisk = true; risk++;
    if (c.waitingOn === "agent" && c.tier < 3) {
      c.tier++; c.slaDueAt = slaDue(c.tier);
      if (c.tier >= 2 && ["draft", "triage"].includes(c.stage)) { c.stage = "diagnose"; c.lane = laneFor("diagnose"); }
      bumped++; log("  " + c.id + ": SLA missed -> tier " + c.tier + ", stage " + c.stage + ", due " + c.slaDueAt);
    } else if (c.waitingOn === "agent") { c.waitingOn = "human"; log("  " + c.id + ": tier 3 SLA missed -> waiting on a human"); }
    else { c.slaDueAt = slaDue(c.tier); log("  " + c.id + ": waiting on a human past SLA (re-ping owed)"); }
    c.updatedAt = iso();
  }
  save(store, meta);
  log("sla: " + risk + " at risk, " + bumped + " bumped, " + store.cases.filter((c) => c.stage !== "done").length + " open");
}

// ── promote / digest / ledger / bench ────────────────────────────────────────────────────────
function promote() {
  const live = isLive();
  const r = spawnSync("npx", ["tsx", "-r", "dotenv/config", "-r", "./scripts/_server-only-shim.cjs", "scripts/support/promote.ts", live ? "--apply" : "--dry-run"], { cwd: HOGWARTS, encoding: "utf8", timeout: 600000 });
  const f = path.join(privateDir("_shared", "cache"), "promote-" + localDay() + ".log");
  fs.writeFileSync(f, (r.stdout || "") + (r.stderr || ""));
  const entries = kbEntries(true).filter((e) => e.createdAt === localDay()).map((e) => ({ id: e.id, symptom: e.symptom, guideSlug: e.guideSlug, status: e.status, createdAt: e.createdAt + "T00:00:00.000Z" }));
  writeJson(KB_TODAY, { date: localDay(), entries });
  log("promote (" + (live ? "apply" : "dry-run") + "): exit " + r.status + ", log " + f + ", " + entries.length + " entr" + (entries.length === 1 ? "y" : "ies") + " today -> " + KB_TODAY);
  if (r.status !== 0) process.exitCode = 1;
}
function digest() {
  const store = load(), meta = loadMeta();
  const kb = readJson(KB_TODAY, { entries: [] });
  const open = store.cases.filter((c) => c.stage !== "done");
  const late = open.filter((c) => meta[c.id]?.atRisk);
  const waiting = open.filter((c) => c.waitingOn === "human");
  const L = ["# Support digest " + localDay(), "", "Open cases: " + open.length + " - waiting on a person: " + waiting.length + " - SLA at risk: " + late.length, "", "## Knowledge added today (" + kb.entries.length + ")"];
  for (const e of kb.entries) L.push("- " + e.symptom + " [" + (e.guideSlug || "no guide") + "]");
  if (!kb.entries.length) L.push("- none");
  L.push("", "## SLA misses");
  for (const c of late) L.push("- " + c.id + " [" + c.topic + "] tier " + c.tier + " stage " + c.stage + " missed " + (meta[c.id].slaMisses || 1) + "x - " + c.title);
  if (!late.length) L.push("- none");
  L.push("", "## Waiting on you");
  for (const c of waiting) L.push("- " + c.id + " " + c.stage + (meta[c.id]?.blocked ? " (blocked: " + meta[c.id].blocked + ")" : "") + " - " + c.title);
  if (!waiting.length) L.push("- nothing");
  L.push("", "(Sending is a later phase: this file is the text for Ali's 07:05 message.)");
  const f = path.join(privateDir("_shared", "digests"), "digest-" + localDay() + ".md");
  const f2 = path.join(HOME, ".cache/support/digest-" + localDay() + ".md");
  fs.writeFileSync(f, L.join("\n") + "\n"); fs.writeFileSync(f2, L.join("\n") + "\n");
  log("digest -> " + f2);
}
function ledger() {
  const names = schoolNames(); let rc = 0;
  for (const s of names) { const r = spawnSync("node", [path.join(HERE, "ledger.mjs"), s], { stdio: "inherit" }); rc ||= r.status || 0; }
  process.exitCode = rc;
}
function bench() { const r = spawnSync("node", [path.join(HERE, "bench.mjs"), ...argv.slice(1)], { stdio: "inherit" }); process.exitCode = r.status ?? 1; }

// ── pin / send / check / run / status ────────────────────────────────────────────────────────
function pin() {
  const [stage, lane] = [argv[1], argv[2]];
  const ok = ["triage", "draft", "kb", "diagnose", "fix", "review"];
  if (!ok.includes(stage) || !lane) { console.error("usage: loop.mjs pin <" + ok.join("|") + "> <" + [...LANES.filter((l) => !["server", "human"].includes(l)), "build", "judge"].join("|") + "|clear>"); process.exit(2); }
  const b = readJson(BENCH, { updated: null, stages: {} });
  const s = (b.stages[stage] ||= { holder: normLane(DEFAULT_LANE[stage]), pinned: null, livePass: null, lanes: {} });
  if (lane === "clear") { s.pinned = null; setEngineLane(stage, s.holder === "claude" ? ENGINE_LANE[stage] : s.holder); }
  else { if (![...LANES, "build", "judge"].includes(lane)) { console.error("unknown lane " + lane); process.exit(2); } s.pinned = normLane(lane); setEngineLane(stage, lane); }
  b.updated = iso(); writeJson(BENCH, b);
  log("support:" + stage + " " + (lane === "clear" ? "unpinned -> " + laneFor(stage) : "pinned to " + lane));
}
function send() {
  const id = argv[1];
  const store = load(), meta = loadMeta();
  const c = store.cases.find((x) => x.id === id);
  if (!c) { console.error("no such case: " + id); process.exit(2); }
  if (c.stage !== "send" || !c.draftPath) { console.error(id + " is at stage " + c.stage + (c.draftPath ? "" : ", no draft yet") + " - nothing to send"); process.exit(2); }
  const cfg = school(c.school);
  const m = (meta[id] ||= {});
  m.sendRequestedAt = iso(); m.sendRequested = true; c.updatedAt = iso();
  save(store, meta);
  log("send-requested: " + id + " (this tool never sends)\n");
  log("Draft:      " + c.draftPath + "\nReply chat: " + cfg.replyChat + " (" + c.school + " admin group - the ONLY chat to post in)\n");
  log("Do, in order (SKILL.md step 5):");
  log("  1. Read the draft:   cat '" + c.draftPath + "'");
  log("  2. Idle check (>=120): ioreg -c IOHIDSystem | awk '/HIDIdleTime/{print int($NF/1e9); exit}'");
  log("  3. Tell Claude:      send " + id + "   (opens chat " + cfg.replyChat + ", screenshots, checks the header and an empty composer, sends, prints the sent row)");
  log("Once the reply shows in the group, the next ingest moves the case to the kb stage.");
}
function check() {
  const text = argv[1], s = school(argv[2] || "alabidae");
  const r = scrubBatch(s.schoolId, [text]);
  log(JSON.stringify({ ok: r.results[0].ok, hits: r.results[0].hits, error: r.error || undefined }));
  process.exitCode = r.results[0].ok ? 0 : 1;
}
async function run() {
  const [stage, id] = [argv[1], argv[2]];
  const store = load(), meta = loadMeta();
  const c = store.cases.find((x) => x.id === id);
  if (!c || !stage) { console.error("usage: loop.mjs run <stage> <caseId>"); process.exit(2); }
  if (c.stage !== stage) { console.error(id + " is at stage " + c.stage + ", not " + stage); process.exit(2); }
  const ok = await runStage(c, (meta[id] ||= {}), { explicit: true });
  c.updatedAt = iso(); save(store, meta);
  log(ok ? id + ": " + stage + " done -> " + c.stage : id + ": " + stage + " not completed (" + (meta[id].note || meta[id].blocked || "dry-run") + ")");
}
function status() {
  const store = load(), meta = loadMeta();
  const b = readJson(BENCH, { stages: {} });
  if (hasFlag("json")) { log(JSON.stringify({ live: isLive(), cases: store.cases, meta, lanes: Object.fromEntries(["triage", "draft", "kb", "diagnose", "fix", "review"].map((s) => [s, laneFor(s)])) }, null, 1)); return; }
  log("support loop - live=" + isLive() + " (" + (isLive() ? "posts to GitHub" : "dry-run: nothing is posted") + ") - cases.json updated " + (store.updated || "never"));
  log("\nstage holders (pin > engine.json $lanes > default)");
  for (const s of ["triage", "draft", "kb", "diagnose", "fix", "review"]) {
    const e = b.stages?.[s];
    log("  " + s.padEnd(9) + laneFor(s).padEnd(8) + (e?.pinned ? "pinned " : "       ") + (e ? Object.entries(e.lanes || {}).map(([l, v]) => l + " " + v.score + " (n=" + v.n + ")").join(", ") : "not benched"));
  }
  log("\nid".padEnd(24) + "topic".padEnd(18) + "tier stage".padEnd(12) + "lane".padEnd(8) + "waiting".padEnd(8) + "due".padEnd(7) + "note");
  const open = store.cases.filter((c) => c.stage !== "done").slice(-40);
  for (const c of open) {
    const m = meta[c.id] || {}, min = Math.round((new Date(c.slaDueAt) - Date.now()) / 60000);
    log(c.id.padEnd(23) + " " + c.topic.padEnd(17) + String(c.tier).padEnd(5) + c.stage.padEnd(11) + c.lane.padEnd(8) + c.waitingOn.padEnd(8) + (min < 0 ? "LATE" : min + "m").padEnd(7) + (m.blocked ? "BLOCKED " : "") + (m.atRisk ? "at-risk " : "") + (m.note || ""));
  }
  const by = {}; for (const c of store.cases) by[c.stage] = (by[c.stage] || 0) + 1;
  log("\n" + store.cases.length + " cases: " + Object.entries(by).map(([k, v]) => k + " " + v).join(", "));
}

// ── trial: Ali runs the case from Kun (pull | close | mark | kbdraft | scorecard) ──────────────────────────
// One JSON line on stdout per command, also on failure (exit 1). Raw text never appears here: only scrubbed
// issue text comes in, only scrubbed comments go out, and a post that fails the scrub is blocked, never trimmed.
const out = (o) => console.log(JSON.stringify(o));
const WHO = { ali: "L1", "ali+agent": "L1A", abdout: "ESC" };       // marker codes: the roster blocks the word "ali" in a post
const WHO_BY_CODE = Object.fromEntries(Object.entries(WHO).map(([k, v]) => [v, k]));
const OUTCOME_LABEL = { ali: "closed:ali", "ali+agent": "closed:ali+agent", abdout: "escalated:abdout" };
const b36 = (ms) => "t" + Math.floor(ms / 1000).toString(36);
const unb36 = (s) => (/^t[0-9a-z]+$/.test(s || "") ? parseInt(s.slice(1), 36) * 1000 : null);
const labelNames = (i) => (i.labels || []).map((l) => (typeof l === "string" ? l : l.name));
const labelVal = (names, prefix) => { const n = names.find((x) => x.startsWith(prefix)); return n ? n.slice(prefix.length) : null; };
const MARKER = /<!-- trial who:(L1A|L1|ESC) replied:(\S+) closed:(\S+) -->/;
const ensureLabel = (l, color) => ghOk(["label", "create", l, "--repo", ISSUE_REPO, "--force", "--color", color]);
const fail = (error, extra = {}) => { out({ ok: false, error, ...extra }); process.exit(1); };
const caseSchool = (id) => { const s = String(id).split("-")[0]; return schoolNames().includes(s) ? s : "alabidae"; };

function ghIssues() {
  if (FIXTURE) { const j = readJson(FIXTURE, null); return j && Array.isArray(j.issues) ? { ok: true, issues: j.issues } : { ok: false, error: "bad SUPPORT_GH_FIXTURE (no issues array)" }; }
  const r = spawnSync("gh", ["issue", "list", "--repo", ISSUE_REPO, "--label", "support", "--state", "all", "--limit", "300", "--json", "number,title,body,labels,state,url,createdAt,closedAt,comments"], { encoding: "utf8", timeout: 90000, maxBuffer: 1 << 26 });
  if (r.status !== 0) return { ok: false, error: "gh issue list failed: " + String(r.stderr || r.error || "").trim().slice(0, 200) };
  try { return { ok: true, issues: JSON.parse(r.stdout || "[]") }; } catch { return { ok: false, error: "gh gave unreadable JSON" }; }
}

function pull() {
  const r = ghIssues();
  if (!r.ok) fail(r.error, { pulled: 0 });
  const store = load(), meta = loadMeta();
  let created = 0, updated = 0, pulled = 0;
  for (const i of r.issues) {
    const names = labelNames(i);
    if (!names.includes("support")) continue;
    pulled++;
    const mk = /<!-- case:(\S+) -->/.exec(i.body || "");
    const id = mk ? mk[1].replaceAll("/", "-") : "issue-" + i.number;
    const sname = caseSchool(id);
    const closedBy = names.includes("closed:ali+agent") ? "ali+agent" : names.includes("closed:ali") ? "ali" : names.includes("escalated:abdout") ? "abdout" : null;
    const quality = names.includes("quality:up") ? "up" : names.includes("quality:down") ? "down" : null;
    const isClosed = String(i.state || "").toUpperCase() === "CLOSED";
    const tier = Number(labelVal(names, "tier:")) || 1;
    const topic = (/^\[([a-z-]+)\]/.exec(i.title || "") || [])[1] || "other";
    let c = store.cases.find((x) => x.id === id || (x.issue && x.issue === i.number));
    if (!c) {
      const opened = i.createdAt || iso();
      c = { id, school: sname, issue: i.number, url: i.url || null, title: i.title || "", topic, stage: "triage", lane: "human", tier, openedAt: opened, slaDueAt: iso(new Date(new Date(opened).getTime() + SLA_MIN[tier] * 60000)), waitingOn: "human", draftPath: null, updatedAt: iso(), closedBy: null, quality: null };
      store.cases.push(c); created++;
    } else updated++;
    c.issue = i.number; c.url = i.url || c.url; if (!c.title) c.title = i.title || "";
    if (!c.stage || c.stage === "triage") c.stage = labelVal(names, "stage:") || c.stage || "triage";
    if (labelVal(names, "lane:") && c.lane === "human") c.lane = labelVal(names, "lane:");
    c.closedBy = closedBy ?? c.closedBy ?? null;                      // never erase an outcome that is only recorded locally
    c.quality = quality ?? c.quality ?? null;
    if (c.closedBy === "ali" || c.closedBy === "ali+agent" || (isClosed && !c.closedBy)) { c.stage = "done"; c.waitingOn = "human"; }
    c.updatedAt = iso();
    const m = (meta[c.id] ||= { source: "github" });
    if (names.includes("privacy:incident")) m.privacyIncident = true;
    const mark = [...(i.comments || [])].reverse().map((cm) => MARKER.exec(cm.body || "")).find(Boolean);
    if (mark) {
      m.closedBy = WHO_BY_CODE[mark[1]];
      m.repliedAt = unb36(mark[2]) ? iso(new Date(unb36(mark[2]))) : m.repliedAt || null;
      m.closedAt = unb36(mark[3]) ? iso(new Date(unb36(mark[3]))) : m.closedAt || null;
    } else if (c.closedBy && !m.closedAt && i.closedAt) m.closedAt = i.closedAt;
  }
  save(store, meta);
  out({ ok: true, source: FIXTURE ? "fixture" : "gh", pulled, created, updated, total: store.cases.length, path: CASES });
}

async function close() {
  const [id, who] = [argv[1], argv[2]];
  if (!id || !WHO[who]) fail("usage: loop.mjs close <caseId> <ali|ali+agent|abdout> [--note \"<text>\"] [--replied-at ISO]");
  const store = load(), meta = loadMeta();
  const c = store.cases.find((x) => x.id === id);
  if (!c) fail("no such case: " + id, { caseId: id });
  const note = (flagVal("note", "") || "").trim();
  const ra = flagVal("replied-at");
  if (ra && Number.isNaN(new Date(ra).getTime())) fail("--replied-at is not a date", { caseId: id });
  const m = (meta[id] ||= {});
  const closedAt = iso();
  m.closedBy = who; m.closedAt = closedAt; m.closeNote = note || undefined;
  m.repliedAt = ra ? iso(new Date(ra)) : m.repliedAt || m.sentAt || null;
  c.closedBy = who; c.updatedAt = closedAt;
  if (who === "abdout") { c.waitingOn = "human"; c.lane = "human"; } else { c.stage = "done"; c.waitingOn = "human"; c.lane = "human"; }
  const title = who === "ali" ? "Closed by the support lead" : who === "ali+agent" ? "Closed by the support lead, with the agent" : "Needs Abdout";
  const comment = [ "## " + title, note, "", "<!-- trial who:" + WHO[who] + " replied:" + (m.repliedAt ? b36(new Date(m.repliedAt).getTime()) : "-") + " closed:" + b36(Date.now()) + " -->" ].join("\n");
  const label = OUTCOME_LABEL[who];
  fs.writeFileSync(outboxFile(c.school, id + "-close.md"), (canPost() ? "TRIAL POST" : "LOCAL ONLY (jobs.$support.trial=false)") + " - labels: " + label + "\n\n" + comment + "\n");
  let posted = false, reason;
  if (!canPost()) reason = "trial and live are off: recorded locally only";
  else if (!c.issue) reason = "case has no issue yet";
  else {
    const sc = scrubBatch(school(c.school).schoolId, [comment]);
    if (!sc.results[0].ok) { reason = "blocked by scrub (" + sc.results[0].hits.map((h) => h.kind).join(",") + ")" + (sc.error ? ": " + sc.error : ""); m.privacyBlocks = (m.privacyBlocks || 0) + 1; }
    else {
      for (const l of Object.values(OUTCOME_LABEL)) ensureLabel(l, "0e8a16");
      const others = Object.values(OUTCOME_LABEL).filter((l) => l !== label);
      const e = ghOk(["issue", "edit", String(c.issue), "--repo", ISSUE_REPO, "--add-label", label, "--remove-label", others.join(",")]);
      const k = ghOk(["issue", "comment", String(c.issue), "--repo", ISSUE_REPO, "--body-file", "-"], comment);
      posted = e.status === 0 && k.status === 0;
      if (!posted) reason = "gh failed: " + String(e.stderr || k.stderr || "").trim().slice(0, 160);
    }
  }
  m.posted = posted;
  save(store, meta);
  out({ ok: true, caseId: id, closedBy: who, posted, ...(reason ? { reason } : {}), ...(FIXTURE ? { mock: true } : {}) });
}

function mark() {
  const [id, q] = [argv[1], argv[2]];
  if (!id || !["up", "down"].includes(q)) fail("usage: loop.mjs mark <caseId> <up|down>");
  const store = load(), meta = loadMeta();
  const c = store.cases.find((x) => x.id === id);
  if (!c) fail("no such case: " + id, { caseId: id });
  c.quality = q; c.updatedAt = iso();
  let posted = false, reason;
  if (!canPost()) reason = "trial and live are off: recorded locally only";
  else if (!c.issue) reason = "case has no issue yet";
  else {
    ensureLabel("quality:up", "0e8a16"); ensureLabel("quality:down", "d93f0b");
    const r = ghOk(["issue", "edit", String(c.issue), "--repo", ISSUE_REPO, "--add-label", "quality:" + q, "--remove-label", "quality:" + (q === "up" ? "down" : "up")]);
    posted = r.status === 0; if (!posted) reason = "gh failed: " + String(r.stderr || "").trim().slice(0, 160);
  }
  (meta[id] ||= {}).qualityPosted = posted;
  save(store, meta);
  out({ ok: true, caseId: id, quality: q, posted, ...(reason ? { reason } : {}), ...(FIXTURE ? { mock: true } : {}) });
}

function kbdraft() {
  const id = argv[1], f = flagVal("file");
  if (!id || !f) fail("usage: loop.mjs kbdraft <caseId> --file <json>");
  let e;
  try { e = JSON.parse(fs.readFileSync(f, "utf8")); } catch { fail("cannot read " + f + " as JSON", { caseId: id }); }
  const sname = caseSchool(id);
  const shapeOk = e && typeof e.symptom === "string" && e.symptom && typeof e.answerAr === "string" && e.answerAr && typeof e.answerEn === "string" && e.answerEn
    && Array.isArray(e.keywords) && e.keywords.length && e.keywords.every((k) => typeof k === "string") && typeof e.guideSlug === "string";
  if (!shapeOk) fail("entry needs symptom, keywords[], answerAr, answerEn, guideSlug", { caseId: id, hits: [] });
  if (guides().length && !guideBySlug(e.guideSlug)) fail("unknown guideSlug " + e.guideSlug, { caseId: id, hits: [] });
  const texts = [e.symptom, e.answerAr, e.answerEn, ...e.keywords];
  const sc = scrubBatch(school(sname).schoolId, texts);
  const hits = sc.results.flatMap((r) => r.hits || []);
  if (!sc.ok || hits.length) {
    const m = loadMeta(); (m[id] ||= {}).privacyBlocks = ((m[id] || {}).privacyBlocks || 0) + 1; writeJson(META, m);
    out({ ok: false, path: null, hits, error: sc.error || "blocked by scrub - not written, not trimmed", caseId: id });
    process.exit(1);
  }
  const dest = path.join(privateDir(sname, "kb-drafts"), id + ".json");
  writeJson(dest, { symptom: e.symptom, keywords: e.keywords, answerAr: e.answerAr, answerEn: e.answerEn, guideSlug: e.guideSlug, source: "case " + id, createdBy: "support-trial", draftedAt: iso() });
  out({ ok: true, path: dest, hits: [] });
}

const weekStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 1) % 7)); return localDay(x); }; // the school week starts Saturday
const pct = (arr, p) => { const s = arr.filter((v) => v != null).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };
const median = (arr) => { const s = arr.filter((v) => v != null).sort((a, b) => a - b); if (!s.length) return null; const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
function scorecard() {
  const nWeeks = Math.max(1, Number(flagVal("weeks", 2)) || 2);
  const store = load(), meta = loadMeta();
  const led = readJson(path.join(HOME, ".claude/state/support-ledger.json"), { asks: [] });
  const base = (led.asks || []).map((a) => a.firstReplyMin).filter((v) => typeof v === "number");
  const starts = []; { const d = new Date(); for (let k = nWeeks - 1; k >= 0; k--) starts.push(weekStart(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 7 * k))); }
  const mins = (a, b) => (a && b && new Date(a) <= new Date(b) ? (new Date(b) - new Date(a)) / 60000 : null);
  const weeks = starts.map((w) => ({ week: w, cases: 0, closedAli: 0, closedAliAgent: 0, escalated: 0, open: 0, medianFirstReplyMin: null, p90FirstReplyMin: null, medianCloseMin: null, qualityUp: 0, qualityDown: 0, privacyBlocks: 0, _fr: [], _cl: [] }));
  let incidents = 0;
  for (const c of store.cases) {
    const m = meta[c.id] || {};
    if (!(c.issue || c.closedBy) || (m.answeredBy && !c.issue)) continue;            // a trial case = one that has a work order (or a recorded outcome)
    const w = weeks.find((x) => x.week === weekStart(c.openedAt));
    if (!w) continue;
    w.cases++;
    if (c.closedBy === "ali") w.closedAli++; else if (c.closedBy === "ali+agent") w.closedAliAgent++; else if (c.closedBy === "abdout") w.escalated++; else w.open++;
    if (c.quality === "up") w.qualityUp++; else if (c.quality === "down") w.qualityDown++;
    w.privacyBlocks += (m.privacyBlocks || 0) + (m.blocked && /scrub/.test(m.blocked) ? 1 : 0);
    if (m.privacyIncident) incidents++;
    w._fr.push(mins(c.openedAt, m.repliedAt || m.sentAt));
    if (c.closedBy === "ali" || c.closedBy === "ali+agent") w._cl.push(mins(c.openedAt, m.closedAt));
  }
  const all = { fr: [] };
  for (const w of weeks) { all.fr.push(...w._fr); w.medianFirstReplyMin = r1(median(w._fr)); w.p90FirstReplyMin = r1(pct(w._fr, 0.9)); w.medianCloseMin = r1(median(w._cl)); delete w._fr; delete w._cl; }
  const sum = (k) => weeks.reduce((n, w) => n + w[k], 0);
  // closedShare = closed by Ali (alone or with the agent) / cases decided so far (closed + escalated). Open cases are not counted until decided.
  const decided = sum("closedAli") + sum("closedAliAgent") + sum("escalated");
  const closedShare = decided ? (sum("closedAli") + sum("closedAliAgent")) / decided : 0;
  const marks = sum("qualityUp") + sum("qualityDown");
  const qualityShare = marks ? sum("qualityUp") / marks : null;
  const med = r1(median(all.fr));
  const reasons = [];
  if (!decided) reasons.push("no decided cases yet (closedShare counts closed + escalated only)");
  else if (closedShare < 0.7) reasons.push("closedShare " + closedShare.toFixed(2) + " is below 0.70");
  if (qualityShare == null) reasons.push("no quality marks yet (Abdout marks closed cases up or down)");
  else if (qualityShare < 0.9) reasons.push("qualityShare " + qualityShare.toFixed(2) + " is below 0.90");
  if (incidents > 0) reasons.push("privacyIncidents " + incidents + " must be 0");
  if (med == null) reasons.push("no first-reply times recorded (close with --replied-at, or the WhatsApp ingest sees the reply)");
  else if (med >= 15) reasons.push("medianFirstReplyMin " + med + " is not under 15");
  const card = {
    updated: iso(), weekStart: "Saturday",
    baseline: { medianFirstReplyMin: 49, p90FirstReplyMin: base.length ? Math.round(pct(base, 0.9)) : null },
    weeks,
    gate: { closedShare: Math.round(closedShare * 1000) / 1000, qualityShare: qualityShare == null ? null : Math.round(qualityShare * 1000) / 1000, privacyIncidents: incidents, medianFirstReplyMin: med, pass: reasons.length === 0, reasons },
  };
  writeJson(path.join(STATE_DIR, "scorecard.json"), card);
  out({ ok: true, path: path.join(STATE_DIR, "scorecard.json"), pass: card.gate.pass, reasons });
}

const TRIAL_CMDS = ["pull", "close", "mark", "kbdraft", "scorecard"];
const USAGE = "usage: loop.mjs <ingest|inbox|read|sla|promote|digest|ledger|bench|run|pin|send|check|status|" + TRIAL_CMDS.join("|") + "> [args]";
const table = { ingest, inbox, read, sla, promote, digest, ledger, bench, run, pin, send, check, status, pull, close, mark, kbdraft, scorecard };
if (!table[cmd]) { console.error(USAGE); process.exit(2); }
try { await table[cmd](); } catch (e) {
  if (TRIAL_CMDS.includes(cmd)) { out({ ok: false, error: String(e.message || e).split("\n")[0] }); process.exit(1); }
  console.error("loop " + cmd + ": " + (e.stack || e.message)); process.exit(1);
}
