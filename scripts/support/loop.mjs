#!/usr/bin/env node
// loop.mjs — the support loop (Phase 7). One entry point for the six launchd jobs and the Kun app.
//   loop.mjs ingest [--school s] [--since 48h|ISO] [--reset] [--seed "text"] [--no-advance] [--catch-up]
//        writes <state>/health.json (WhatsApp + inbox, with the reason); a failed WhatsApp or inbox read exits 1 after everything else is saved and the
//        cursor stays put. One run at a time (<state>/ingest.lock, stale after 15 min). --catch-up, or a cursor older than 24 h: new asks become cases
//        (meta.catchUp, stage triage, waiting on a human) and nothing is posted, placed, run, drafted or sent.
//   loop.mjs read [--school s] [--case id] [--dry-run]   media -> text (whisper, haiku on screenshots); ingest runs it after inbox (--no-read skips)
//   loop.mjs classify [--school s] [--case id] [--dry-run]   inbox cases at ingest -> guide | change (keyword triage first, then haiku when $support.intake or live); ingest runs it after read (--no-classify skips)
//   loop.mjs inbox [--school s] [--dry-run]   pull the hogwarts support inbox (report / chatbot / whatsapp doors) into cases.json; ingest runs it first
//   loop.mjs (ingest also runs `ship`: a change/both case whose issue closed as completed goes to stage kb, as not planned to done; --no-ship skips)
//   loop.mjs sla | promote | digest | ledger | bench [bench.mjs flags]
//   loop.mjs run <stage> <caseId>      run one stage runner now (a free lane may run in dry-run; paid lanes need live)
//   loop.mjs pin <stage> <lane|clear>  pin a stage to a lane (bench.json + engine.json → jobs.$lanes)
//   loop.mjs send <caseId> [--dry-run]   the human's yes. report / chatbot door: re-checks the draft (scrub + checkDraft), PATCHes it to the hogwarts inbox (reply + status done),
//                                      records deliveredVia (thread|notification|already|none), case -> kb. failed / no token: stays at send, exit 1. --dry-run prints the PATCH body only.
//                                      whatsapp door: a PREVIEW by default (send.mjs --check, nothing on screen) = JSON {preview, text, chatTitle, check, hash};
//                                      `send <id> --go --expect <hash>` sends exactly that text through send.mjs (the replyChat only), confirms the row, sets sentAt/sentRow, case -> kb.
//                                      sent "unknown" parks the case on a human and refuses another --go until `send <id> --clear-unknown`.
//                                      `send <id> --approve --expect <hash>` = a person's yes to exactly that text; `outgoing` sends it once the Mac is free. `send <id> --cancel` takes it back.
//   loop.mjs propose <caseId>          an open model picks a playbook, a read-only probe checks it, and a proved fix waits for Apply in the app (propose.mjs).
//                                      ingest does it for up to 3 new WhatsApp cases when $support.propose is true; caught-up cases are left alone.
//   loop.mjs outgoing                  sends at most ONE approved reply (the app runs it every minute). Not free yet = stays approved; over 2 h old, changed or unknown = back to a person.
//   loop.mjs check "<text>" [school]   scrub gate on a text (the roster check)
//   loop.mjs status [--json]
// The Claude brain, the automatic reply and the follow-up (databayt/kun#446; each prints ONE JSON line last on stdout):
//   loop.mjs tick [--school s]          ingest -> brain (new cases) -> auto (decide + send) -> followup; one at a time (tick.lock); never throws, each stage's failure is in the JSON line
//   loop.mjs brain [--case id] [--dry-run]   the Claude brain on cases at queue "new" (or the one case): verdict in ~/.cache/support/<school>/verdicts/, trace lines
//   loop.mjs auto [--dry-run]           decide every waiting case with a verdict; live only when pack autopilot.enabled AND auto.json on, else shadow (decided + traced, nothing sent)
//   loop.mjs followup [--dry-run]       one «اشتغل معاك؟ 🙏» per case, 90 min after a sent reply that had a fix or a guide, only through the same gates; a yes, a no or 24 h of quiet closes it
//   loop.mjs trace <caseId>             -> {"case","lines":[...]} (the station lines, never message text)
//   loop.mjs auto-switch on|off|status  -> {"on","enabled","mode"}  (~/.claude/state/support/auto.json)
//   An automatic send passes --auto (the group must already be open) and sends ONE message per run: the Mac's idle gate needs 2 minutes after our own Return key, so a reply's
//   video / guide link (meta.attachPending) goes out one per later run (auto, followup, outgoing). `send <case> --go` queues the verdict's attachments the same way.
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
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { runInbox, patchReply, inboxBase as inboxBaseUrl } from "./inbox.mjs";
import { runRead } from "./read.mjs";
import { runClassify } from "./classify.mjs";
import {
  ISSUE_REPO, rawPath, loadRaw, outboxFile, snippet, kbEntries, triage, stageAfterTriage, slaDue, issueFor, canPost, ghOk, postIssue,
  applyRoute, placeWorkOrder,
} from "./route.mjs";
import {
  HOME, HERE, school, privateDir, readMessages, groupAsks, realAsks, topicOf, ASK_CHATS, voiceText,
  STATE_DIR, HOGWARTS, STAGES, LANES, DEFAULT_LANE, ENGINE_LANE, SLA_MIN, normLane, readJson, writeJson, engine,
  isLive, laneFor, setEngineLane, scrubBatch, runLane, hasArabic, matchGuide, TOPIC_GUIDE, guideBySlug, draftPrompt, kbPrompt,
  parseJsonObject, guides, fold, supportCfg, supportFlag, writePrivateJson, stateDir, WA_DB,
} from "./lib.mjs";
import { maskText, unmask, unknownTags, hasTags } from "./mask.mjs";
import { propose as runPropose } from "./propose.mjs";
import { think, updateCase, readVerdict } from "./brain.mjs";
import { decideVerdict, autopilot, record as recordDecision } from "./auto.mjs";
import * as trace from "./trace.mjs";

const CASES = path.join(STATE_DIR, "cases.json");
const META = path.join(STATE_DIR, "cases-meta.json"); // extras the shared cases.json interface has no field for
const BENCH = path.join(STATE_DIR, "bench.json");
const KB_TODAY = path.join(STATE_DIR, "kb-today.json");
const FIXTURE = process.env.SUPPORT_GH_FIXTURE || "";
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
const parseWindow = (v) => {
  if (!v) return DEFAULT_WINDOW_H * 3600;
  const m = /^(\d+)([hd])$/.exec(v);
  if (m) return Number(m[1]) * (m[2] === "d" ? 86400 : 3600);
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? DEFAULT_WINDOW_H * 3600 : Math.max(0, (Date.now() - t) / 1000);
};

const nextStage = (c) => ({ triage: stageAfterTriage(c.tier), diagnose: c.tier >= 3 ? "fix" : "draft", fix: "review", review: "draft", draft: "send", kb: "done" }[c.stage] || "done");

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
// masked = { text, reply } on the open lane: the model sees tags, never a name.
function stagePrompt(stage, c, raw, lane, masked) {
  const free = lane === "hermes" || lane === "free";
  const text = masked ? masked.text : free ? raw.scrubbedText || "" : raw.text || "";
  const g = guideBySlug(c._guide || raw.triage?.guideSlug);
  if (stage === "draft") return draftPrompt({ text, topic: c.topic, guide: g });
  if (stage === "kb") return kbPrompt({ text, topic: c.topic, reply: masked ? masked.reply : free ? raw.scrubbedReply : raw.reply });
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
const OPEN_STAGES = ["draft", "kb"];
// A case that cannot go on without a person: a clear note, no silent switch to a paid model.
const holdForHuman = (c, meta, note) => { meta.note = note; c.waitingOn = "human"; log("  " + c.id + " " + c.stage + ": " + note); return false; };
async function runStage(c, meta, { explicit = false } = {}) {
  const st = c.stage;
  const raw = loadRaw(c);
  if (!raw) { meta.blocked = "raw case file missing"; return false; }
  const lane = laneFor(st);
  const open = lane === "open", free = lane === "hermes" || lane === "free";
  if (open && !OPEN_STAGES.includes(st)) return holdForHuman(c, meta, "the open lane runs only draft and kb, not " + st);
  c.lane = lane;
  // Abdout's decisions (2026-12-05) open two stages without live: a reply DRAFT (private, still waits for send) under intake, and the
  // KB entry (checked, then applied) under kbAuto. They run on the open lane, on masked text, with no tools. diagnose/fix/review stay on live alone.
  const byDecision = open && !isLive() && ((st === "draft" && supportFlag("intake")) || (st === "kb" && supportFlag("kbAuto")));
  const allowed = open ? isLive() || explicit || byDecision : free ? isLive() || explicit : isLive();
  if (!allowed) {
    if (!open) fs.writeFileSync(outboxFile(c.school, c.id + "-" + st + "-prompt.md"), "<!-- lane: " + lane + " -->\n" + stagePrompt(st, c, raw, lane) + "\n");
    log("  " + c.id + " " + st + ": dry-run - would run on " + lane);
    return false;
  }
  if (open && supportCfg().open !== true) return holdForHuman(c, meta, "open models are off (jobs.$support.open) - nothing was sent to a model");
  if (free && !raw.scrubbedText) return holdForHuman(c, meta, "no scrubbed text for the " + lane + " lane - a person decides (no paid fallback)");
  let masked = null;
  if (open) {
    const mk = await maskText(c.school, c.id, st === "kb" ? [raw.text || "", raw.reply || ""] : [raw.text || ""], { senders: [raw.sender].filter(Boolean) });
    if (!mk.ok) return holdForHuman(c, meta, "masking failed (" + mk.error + ") - nothing was sent to a model");
    masked = { text: mk.texts[0], reply: mk.texts[1] || "", map: mk.map };
  }
  const prompt = stagePrompt(st, c, raw, lane, masked);
  const pf = outboxFile(c.school, c.id + "-" + st + "-prompt.md"); // on the open lane this holds the masked prompt only
  fs.writeFileSync(pf, "<!-- lane: " + lane + " -->\n" + prompt + "\n");
  const res = await runLane(lane, prompt, { stage: st, maxTurns: st === "fix" ? 30 : st === "diagnose" ? 15 : 3 });
  if (!res.ok) { c.waitingOn = open || free ? "human" : c.waitingOn; meta.note = st + " failed on " + lane + ": " + res.error; log("  " + c.id + " " + st + ": " + meta.note); return false; }
  if (res.model) meta.openModel = res.model;
  const out = res.text.trim();
  const sid = school(c.school).schoolId;
  if (st === "draft") {
    let text = out;
    if (open) {
      const unk = unknownTags(out, masked.map);
      if (unk.length) return holdForHuman(c, meta, "draft rejected: tag not in the case map (" + unk.join(" ") + ")");
      text = unmask(out, masked.map);
    }
    const bad = checkDraft(text, raw);
    // The masked answer must be clean. The unmasked private draft may carry a name only on the WhatsApp door (never sent by this code).
    const sc = scrubBatch(sid, open ? [out, text] : [out]);
    const whatsapp = !c.door || c.door === "whatsapp";
    const leak = (open ? sc.results[1].hits : []).filter((h) => !(whatsapp && h.kind === "name"));
    const dirty = !sc.results[0].ok ? sc.results[0].hits : leak;
    if (bad || dirty.length) return holdForHuman(c, meta, "draft rejected: " + (bad || "scrub " + dirty.map((h) => h.kind).join(",")));
    const dir = privateDir(c.school, "replies-" + localDay().slice(5).replace("-", ""));
    c.draftPath = path.join(dir, c.id + ".txt");
    fs.writeFileSync(c.draftPath, text + "\n", { mode: 0o600 });
    raw.reply = text; raw.scrubbedReply = (open ? sc.results[1].ok : sc.results[0].ok) ? text : null; writeJson(rawPath(c), raw);
  } else if (st === "kb") {
    if (open && hasTags(out)) return holdForHuman(c, meta, "kb entry rejected (a mask tag is in the entry)"); // a KB entry is never unmasked
    const e = parseJsonObject(out);
    const ok = e && e.symptom && e.answerAr && e.answerEn && Array.isArray(e.keywords) && e.keywords.length && guideBySlug(e.guideSlug);
    const sc = ok && scrubBatch(sid, [e.symptom, e.answerAr, e.answerEn, ...e.keywords]);
    if (!ok || !sc.ok) return holdForHuman(c, meta, "kb entry rejected (" + (!ok ? "shape" : "scrub") + ")");
    const apply = isLive() || supportFlag("kbAuto"); // the scrub check above stays mandatory
    const f = outboxFile(c.school, c.id + "-kb-entry.json");
    writeJson(f, { ...e, source: "case " + c.id, createdBy: "support-loop" });
    const r = spawnSync("node", [path.join(HERE, "kb.mjs"), "add", "--file", f, "--roster-school", sid, ...(apply ? ["--apply"] : [])], { encoding: "utf8", timeout: 180000 });
    meta.note = "kb add " + (apply ? "applied" : "dry run") + " exit " + r.status;
  } else fs.writeFileSync(outboxFile(c.school, c.id + "-" + st + ".md"), out + "\n");
  const to = nextStage(c);
  handoff(c, st, to, "Stage " + st + " done on lane " + lane + (res.model ? " (" + res.model + ")" : "") + (c.draftPath && st === "draft" ? ". A reply draft is waiting for the human gate." : "."), meta);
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
    if (c.waitingOn !== "agent" || m.blocked || m.catchUp || !["draft", "diagnose", "fix", "review", "kb"].includes(c.stage)) continue;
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
// Inbox cases to a verdict: guide or change (keyword triage first, then the haiku lane when jobs.$support.intake or live); never fatal.
async function classify() {
  const r = await runClassify({ dryRun: hasFlag("dry-run"), school: flagVal("school"), caseId: flagVal("case"), log });
  log("classify: " + JSON.stringify({ candidates: r.candidates, guide: r.guide, change: r.change, failed: r.failed, skipped: r.skipped, patched: r.patched, ...(r.dryRun ? { dryRun: true } : {}) }));
}
// ── health, lock, catch-up ───────────────────────────────────────────────────────────────────
// health.json says whether the loop can read its sources. It never holds message text, only a reason.
const LOCK_STALE_MS = 15 * 60 * 1000, GAP_MS = 24 * 3600 * 1000;
const healthFile = () => path.join(stateDir(), "health.json");
const lockFile = () => path.join(stateDir(), "ingest.lock");
function takeLock() {
  fs.mkdirSync(stateDir(), { recursive: true });
  for (let n = 0; n < 2; n++) {
    try { const fd = fs.openSync(lockFile(), "wx"); fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: iso() })); fs.closeSync(fd); return { ok: true }; }
    catch (e) {
      if (e.code !== "EEXIST") throw e;
      const held = readJson(lockFile(), null);
      const since = held?.at ? new Date(held.at).getTime() : (() => { try { return fs.statSync(lockFile()).mtimeMs; } catch { return 0; } })();
      if (Date.now() - since < LOCK_STALE_MS) return { ok: false, since: new Date(since).toISOString() };
      fs.rmSync(lockFile(), { force: true }); // stale: the run that took it is long gone
    }
  }
  return { ok: false, since: "?" };
}
const dropLock = () => { if (readJson(lockFile(), {}).pid === process.pid) fs.rmSync(lockFile(), { force: true }); };
// Why a WhatsApp read failed, from sqlite's own words: no-access (macOS privacy), missing (no WhatsApp store) or error.
function waReason(e) {
  const t = String(e.stderr || "") + " " + String(e.message || "");
  if (/authorization denied|not authorized|operation not permitted|permission denied/i.test(t)) return "no-access";
  if (/unable to open|cannot open/i.test(t)) { try { fs.statSync(WA_DB); return "no-access"; } catch (x) { return x.code === "ENOENT" ? "missing" : "no-access"; } }
  return "error";
}
const cursorFile = (sname) => path.join(privateDir(sname, "."), "cursor.json");
// A gap: the last successful read (okAt, else the newest message it took in) is over 24 h old, or --catch-up.
const inGap = (sname) => {
  if (hasFlag("catch-up")) return true;
  const cur = readJson(cursorFile(sname), {});
  const t = cur.okAt ? new Date(cur.okAt).getTime() : cur.lastTs ? cur.lastTs * 1000 : 0;
  return !hasFlag("reset") && !!t && Date.now() - t > GAP_MS;
};

// Tags and fixed words only end up in the meta: what was picked, what the probe found, which fix waits.
async function proposeOne(c, m) {
  const raw = loadRaw(c);
  if (!raw?.text) { m.proposed = { at: iso(), held: "no text" }; return m.proposed; }
  try { const r = await runPropose(c.school, c, raw, { meta: m }); m.proposed = { at: iso(), playbook: r.playbook, finding: r.finding, verb: r.fix?.verb || null, shadow: r.shadow, ...(r.held ? { held: r.held } : {}) }; }
  catch (e) { m.proposed = { at: iso(), held: "error: " + String(e.message || e).split("\n")[0].slice(0, 100) }; }
  log("  " + c.id + " propose: " + (m.proposed.held || m.proposed.playbook + (m.proposed.finding ? " / " + m.proposed.finding : "") + (m.proposed.verb ? " -> " + m.proposed.verb + " waits for Apply" : "")));
  return m.proposed;
}
async function proposeNew(store, meta, names) {
  if (!supportFlag("propose") || !supportFlag("open")) return;
  const fresh = store.cases.filter((c) => names.includes(c.school) && !c.door && !["ingest", "kb", "done"].includes(c.stage) && !meta[c.id]?.catchUp && !meta[c.id]?.proposed && Date.now() - new Date(c.openedAt) < GAP_MS);
  for (const c of fresh.slice(0, 3)) await proposeOne(c, (meta[c.id] ||= {}));
}
async function propose() {
  const store = load(), c = store.cases.find((x) => x.id === argv[1]);
  if (!c) { console.error("no such case: " + argv[1]); process.exit(2); }
  const p = await proposeOne(c, {});
  const meta = loadMeta(); (meta[c.id] ||= {}).proposed = p; save(load(), meta);
  out({ case: c.id, ...p });
}

async function ingest() {
  const lock = takeLock();
  if (!lock.ok) { log("ingest: another run holds the lock (since " + lock.since + ") - skipping"); return; }
  try { await ingestRun(); } finally { dropLock(); }
}
async function ingestRun() {
  const names = flagVal("school") ? [flagVal("school")] : schoolNames();
  const catchAny = names.some(inGap);
  const health = { whatsapp: { ok: true, reason: null, at: iso(), lastMessageAt: null }, inbox: { ok: true, reason: null, detail: "ok", at: iso() } };
  if (hasFlag("no-inbox") || supportCfg().inbox === false) health.inbox = { ok: true, reason: "off", detail: hasFlag("no-inbox") ? "skipped by --no-inbox" : "jobs.$support.inbox is false", at: iso() };
  else {
    try { await inbox(); } catch (e) {
      const msg = String(e.message || e).split("\n")[0].slice(0, 200);
      log("inbox: skipped (" + msg + ")");
      health.inbox = { ok: false, reason: /HTTP \d+/.test(msg) ? "http" : "error", detail: msg, at: iso() };
    }
  }
  if (!hasFlag("no-inbox") && !hasFlag("no-read")) { try { await read(); } catch (e) { log("read: skipped (" + String(e.message).split("\n")[0] + ")"); } }
  if (!hasFlag("no-inbox") && !hasFlag("no-classify")) {
    if (catchAny) log("classify: skipped (catch-up: nothing is placed or posted)");
    else { try { await classify(); } catch (e) { log("classify: skipped (" + String(e.message).split("\n")[0] + ")"); } }
  }
  if (!hasFlag("no-ship")) { try { await ship(); } catch (e) { log("ship: skipped (" + String(e.message).split("\n")[0] + ")"); } }
  const live = canPost();
  const store = load(), meta = loadMeta();
  const want = flagVal("school");
  const seed = flagVal("seed");
  let created = 0, resolved = 0, caught = 0, caughtMsgs = 0, lastMsgTs = 0;
  for (const sname of names) {
    const cfg = school(sname);
    const curF = cursorFile(sname);
    const cur = hasFlag("reset") ? {} : readJson(curF, {});
    const catchUp = inGap(sname);
    const seen = new Set(cur.seen || []);
    const sinceTs = cur.lastTs ? cur.lastTs - 3600 : Math.floor(Date.now() / 1000) - parseWindow(flagVal("since"));
    let msgs = [], readFailed = null;
    try { msgs = readMessages(cfg, { sinceTs }); } catch (e) {
      readFailed = waReason(e);
      log(sname + ": cannot read WhatsApp (" + readFailed + ") - the cursor stays where it was");
      if (health.whatsapp.ok) health.whatsapp = { ...health.whatsapp, ok: false, reason: readFailed };
    }
    lastMsgTs = Math.max(lastMsgTs, ...msgs.map((m) => m.ts), cur.lastTs || 0);
    if (catchUp) caughtMsgs += msgs.length;
    if (seed) msgs.push({ id: -(Date.now() % 1e9), chat: cfg.chats.admin, ts: Math.floor(Date.now() / 1000), me: 0, type: 0, sender: "seed", text: seed, alias: "admin", voice: false, voiceCached: false });
    const { asks, byChat } = groupAsks(msgs, ASK_CHATS);
    const fresh = realAsks(asks).filter((a) => !a.msgs.some((m) => seen.has(m.id)));
    const us = msgs.filter((m) => m.me === 1);
    const voiceQ = path.join(privateDir(sname, "."), "voice-queue.json");
    const queue = readJson(voiceQ, []);
    const todo = [];
    // 0. cases waiting on a voice transcript that is cached now
    for (const c of store.cases.filter((x) => x.school === sname && x.stage === "ingest")) {
      const raw = loadRaw(c); if (!raw || c.door || !Array.isArray(raw.msgs)) continue; // inbox-door cases wait for classify, not a transcript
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
      const gapCase = catchUp && !(seed && a.sender === "seed"); // an explicit --seed is a person acting, not a replay
      const c = { id, school: sname, issue: null, url: null, title: "", topic: topic === "voice" ? "other" : topic, stage: "ingest", lane: "script", tier: 1, openedAt: iso(new Date(a.start * 1000)), slaDueAt: iso(), waitingOn: "agent", draftPath: null, updatedAt: iso(), queue: gapCase ? "waiting" : "new", waitReason: gapCase ? "caught-up" : null };
      store.cases.push(c);
      meta[id] = { answeredBy: raw.answeredBy, source: seed && a.sender === "seed" ? "seed" : "whatsapp", ...(gapCase ? { catchUp: true } : {}) };
      if (gapCase) caught++;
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
      const wo = tri.tier >= 2 && raw.answeredBy !== "us" && !meta[c.id]?.catchUp ? issueFor({ ...c, tier: tri.tier, stage: stageAfterTriage(tri.tier), lane: laneFor(stageAfterTriage(tri.tier)), slaDueAt: slaDue(tri.tier) }, raw, tri) : null;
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
      else if (raw.answeredBy) { c.stage = "done"; c.waitingOn = "human"; c.lane = "human"; c.tier = tri.tier; c.slaDueAt = c.openedAt; m.note = "already answered by " + raw.answeredBy; if (c.queue) { c.queue = "done"; c.waitReason = "answered"; } }
      else if (m.catchUp) { c.stage = "triage"; c.lane = "human"; c.waitingOn = "human"; c.tier = tri.tier; m.note = "caught up after a gap"; } // no route, no work order, no clock
      else applyRoute(c, tri);
      c.updatedAt = iso();
      writeJson(rawPath(c), raw);
      if (p.wo && !raw.voicePending && !raw.answeredBy) {
        const wo = issueFor(c, raw, tri);
        placeWorkOrder(c, m, wo, [rText, ...rWo].filter((r) => !r.ok), { live, log });
      }
      if (c.stage !== "ingest" && !m.blocked) log("  " + c.id + " [" + c.topic + "] tier " + c.tier + " -> " + c.stage + " on " + c.lane + (tri.covered ? " (covered by " + tri.guideSlug + ")" : ""));
    }
    if (!readFailed) writeJson(curF, { lastTs: Math.max(cur.lastTs || 0, ...msgs.map((m) => m.ts), 0) || cur.lastTs || Math.floor(Date.now() / 1000), seen: [...seen].slice(-3000), at: iso(), okAt: iso() }); // a failed read never moves the cursor
    writeJson(voiceQ, queue);
  }
  if (catchAny) log("catch-up: " + caught + " case(s) recorded from " + caughtMsgs + " message(s); nothing posted, placed, run, drafted or sent - a person decides");
  else if (!hasFlag("no-advance")) { await advance(store, meta); await proposeNew(store, meta, names); }
  save(store, meta);
  health.whatsapp.lastMessageAt = lastMsgTs ? iso(new Date(lastMsgTs * 1000)) : null;
  writeJson(healthFile(), health);
  log("ingest: " + created + " new case(s), " + resolved + " voice resolved, " + store.cases.length + " total, posting=" + live + " -> " + CASES);
  if (!health.whatsapp.ok || !health.inbox.ok) {
    log("ingest: FAILED - " + [!health.whatsapp.ok && "whatsapp " + health.whatsapp.reason, !health.inbox.ok && "inbox " + health.inbox.reason].filter(Boolean).join(", ") + " (see " + healthFile() + ")");
    process.exitCode = 1;
  }
}

// ── sla ──────────────────────────────────────────────────────────────────────────────────────
function sla() {
  const store = load(), meta = loadMeta();
  let bumped = 0, risk = 0;
  for (const c of store.cases) {
    if (c.stage === "done" || Date.now() <= new Date(c.slaDueAt) || meta[c.id]?.catchUp) continue; // a caught-up case waits for a person, no clock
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
async function send() {
  const id = argv[1];
  const store = load(), meta = loadMeta();
  const c = store.cases.find((x) => x.id === id);
  if (!c) { console.error("no such case: " + id); process.exit(2); }
  if (c.stage !== "send" || !c.draftPath) { console.error(id + " is at stage " + c.stage + (c.draftPath ? "" : ", no draft yet") + " - nothing to send"); process.exit(2); }
  const cfg = school(c.school);
  const m = (meta[id] ||= {});
  if (c.door === "report" || c.door === "chatbot") return deliver(c, m, store, meta);
  return sendWhatsApp(c, m, store, meta, cfg);
}
// whatsapp door. The text is the draft file, trimmed; hash = sha256 of exactly that. send.mjs does every check and the press; this decides nothing about the screen.
const sendBin = () => process.env.SUPPORT_SEND_BIN || path.join(HERE, "send.mjs");
const runSender = (sname, file, extra, check) => runSenderArgs(sname, ["--file", file, ...extra], check);
function runSenderArgs(sname, args, check) {
  const r = spawnSync(process.execPath, [sendBin(), sname, ...args], { encoding: "utf8", timeout: 120000 });
  try { return JSON.parse((r.stdout || "").trim().split("\n").filter(Boolean).pop() || ""); }
  catch { return { ok: false, sent: check ? false : "unknown", reason: "no-result", detail: "send.mjs gave no result (exit " + r.status + ")" }; } // after a --go, no answer = unknown, never a retry
}
// One file per case and text, created before the press and removed only when nothing was posted. cases-meta.json alone is not enough:
// an ingest that started earlier may save its old copy over it and bring a sent reply back as approved.
const pressFile = (id, hash) => path.join(stateDir(), "pressed", id + "-" + hash.slice(0, 16) + ".json");
function sendWhatsApp(c, m, store, meta, cfg) {
  const refuse = (why) => { console.error(c.id + ": refused - " + why + " (nothing sent)"); process.exit(2); };
  let text = "";
  try { text = fs.readFileSync(c.draftPath, "utf8").trim(); } catch { /* handled below */ }
  if (!text) refuse("draft is missing or empty: " + c.draftPath);
  const hash = createHash("sha256").update(text).digest("hex");
  if (hasFlag("clear-unknown")) {
    if (!m.sendUnknown) refuse("no unknown send to clear");
    fs.rmSync(pressFile(c.id, hash), { force: true });
    delete m.sendUnknown; m.note = "unknown send cleared by a person"; c.updatedAt = iso(); save(store, meta);
    out({ cleared: true, case: c.id });
    if (!hasFlag("go")) return;
  }
  if (hasFlag("cancel")) { delete m.approved; m.note = "approval taken back"; c.waitingOn = "human"; c.updatedAt = iso(); save(store, meta); out({ cancelled: true, case: c.id }); return; }
  if (hasFlag("approve")) {
    if (m.sendUnknown) refuse("an earlier send ended unknown (" + m.sendUnknown.reason + "): look at the group first");
    if (flagVal("expect") !== hash) refuse("the draft changed since the preview (hash mismatch): run the preview again");
    m.approved = { hash, at: iso() }; m.note = "approved: goes out when the Mac is free"; c.updatedAt = iso(); save(store, meta);
    out({ approved: true, case: c.id, hash, expiresAt: iso(new Date(Date.now() + APPROVAL_MS)) }); return;
  }
  if (!hasFlag("go")) { // preview: read-only checks, nothing on screen
    const { chatTitle, ...check } = runSender(c.school, c.draftPath, ["--check", "--case", c.id], true);
    if (!hasFlag("dry-run")) { m.sendRequestedAt = iso(); m.sendRequested = true; c.updatedAt = iso(); save(store, meta); } // a hand-sent reply is still picked up by the next ingest
    out({ preview: true, case: c.id, chat: cfg.replyChat, text, chatTitle: chatTitle ?? null, check, hash, attach: attachList(c).map((a) => ({ kind: a.kind, slug: a.slug })) });
    return;
  }
  if (m.sendUnknown) refuse("an earlier send ended unknown (" + m.sendUnknown.reason + "): look at the group, then run send " + c.id + " --clear-unknown");
  const expect = flagVal("expect");
  if (!expect) refuse("--go needs --expect <hash> from the preview");
  if (expect !== hash) refuse("the draft changed since the preview (hash mismatch): run the preview again");
  const snap = path.join(privateDir(c.school, "outbox"), c.id + "-send.txt");
  fs.writeFileSync(snap, text, { mode: 0o600 });
  fs.mkdirSync(path.dirname(pressFile(c.id, hash)), { recursive: true });
  try { fs.writeFileSync(pressFile(c.id, hash), JSON.stringify({ at: iso() }), { flag: "wx" }); }
  catch (e) {
    if (e.code !== "EEXIST") throw e;
    m.sendUnknown = { at: iso(), reason: "already-pressed", detail: "this text was already sent or tried for this case", row: null }; delete m.approved; c.waitingOn = "human"; save(store, meta);
    refuse("this exact text was already sent or tried for this case: look at the group first");
  }
  // Marked before the press: if this process dies mid-send, the next --go is refused instead of posting twice.
  m.sendUnknown = { at: iso(), reason: "in-flight", detail: "a send started and never reported back", row: null }; save(store, meta);
  const r = runSender(c.school, snap, ["--case", c.id], false);
  store = load(); meta = loadMeta(); // the send takes seconds; an ingest may have saved meanwhile
  c = store.cases.find((x) => x.id === c.id) || c; m = (meta[c.id] ||= {}); delete m.sendUnknown;
  c.updatedAt = iso();
  if (r.sent === false) fs.rmSync(pressFile(c.id, hash), { force: true }); // nothing was posted: it may be tried again
  if (r.ok && r.sent === true) {
    const raw = loadRaw(c); if (raw) writePrivateJson(rawPath(c), { ...raw, reply: text, scrubbedReply: null });
    m.sentAt = r.at || iso(); m.sentRow = r.row; m.sendRequested = true; m.sendRequestedAt = m.sendRequestedAt || m.sentAt; c.deliveredVia = "whatsapp";
    c.stage = "kb"; c.waitingOn = "agent"; c.lane = laneFor("kb");
    if (c.queue) { c.queue = "sent"; c.waitReason = null; }
    const pend = attachList(c); if (pend.length) m.attachPending = pend; // one per later run: the idle gate needs 2 minutes after our own Return key
    save(store, meta); out({ go: true, case: c.id, ...r, attachments: { pending: pend.length } }); return;
  }
  if (r.sent === "unknown") {
    m.sendUnknown = { at: iso(), reason: r.reason, detail: r.detail, row: r.row ?? null };
    m.note = "send ended unknown (" + r.reason + "): look at the group by hand; do not resend; then send " + c.id + " --clear-unknown";
    c.waitingOn = "human";
  } else m.note = "send refused: " + r.reason + (r.detail ? " - " + r.detail : "");
  save(store, meta); out({ go: true, case: c.id, ...r }); process.exit(1);
}
// A person approves while sitting at the Mac, and send.mjs needs the Mac free for two minutes: the approval waits here in between.
const APPROVAL_MS = 2 * 3600 * 1000;
function outgoing() {
  const store = load(), meta = loadMeta(), done = (o) => out({ outgoing: true, ...o });
  let expired = 0;
  for (const [id, m] of Object.entries(meta)) {
    if (!m.approved) continue;
    const c = store.cases.find((x) => x.id === id);
    if (c && c.stage === "send" && Date.now() - new Date(m.approved.at) <= APPROVAL_MS) continue;
    delete m.approved; expired++;
    if (c && c.stage === "send") { m.note = "approved but not sent within 2 hours: read it again before sending"; c.waitingOn = "human"; c.updatedAt = iso(); }
  }
  if (expired) save(store, meta);
  const c = store.cases.filter((x) => meta[x.id]?.approved).sort((a, b) => (meta[a.id].approved.at < meta[b.id].approved.at ? -1 : 1))[0];
  if (!c) return done({ waiting: 0, expired, attachments: drainAttachments({ pressed: false }) });
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "send", c.id, "--go", "--expect", meta[c.id].approved.hash], { encoding: "utf8", timeout: 180000 });
  let j = {}; try { j = JSON.parse((r.stdout || "").trim().split("\n").pop() || "{}"); } catch { /* refused before the sender ran */ }
  const s2 = load(), m2 = loadMeta(), m = (m2[c.id] ||= {});
  if (j.sent === false) { m.note = "approved: waiting for the Mac (" + j.reason + ")"; } // nothing was posted: try again next minute
  else delete m.approved; // sent, unknown, or refused (changed draft): never again by itself
  save(s2, m2);
  done({ case: c.id, sent: j.sent ?? false, reason: j.reason || (r.status ? "refused" : null), expired });
}
// report / chatbot doors: the human's `send` delivers the approved draft in-app through the hogwarts inbox. No chat to watch afterwards.
async function deliver(c, m, store, meta) {
  const refuse = (why) => { console.error(c.id + ": refused - " + why + " (nothing sent, case unchanged)"); process.exit(2); };
  if (!c.inboxId) refuse("case has no inboxId");
  let reply = "";
  try { reply = fs.readFileSync(c.draftPath, "utf8").trim(); } catch { /* handled below */ }
  if (!reply) refuse("draft is missing or empty: " + c.draftPath);
  if (reply.length > 2000) refuse("draft is over 2000 chars");
  const raw = loadRaw(c) || {};
  const bad = checkDraft(reply, raw);
  if (bad) refuse("draft check failed: " + bad);
  const sc = scrubBatch(school(c.school).schoolId, [reply]);
  if (!sc.results[0].ok) refuse("scrub blocked the draft: " + sc.results[0].hits.map((h) => h.kind).join(","));
  const body = { id: c.inboxId, reply, status: "done" };
  if (hasFlag("dry-run")) { log("send dry-run (" + c.door + " door), nothing sent, case unchanged. PATCH " + inboxBaseUrl() + "/api/support/inbox\n" + JSON.stringify(body)); return; }
  const r = await patchReply(body);
  c.updatedAt = iso();
  if (!["thread", "notification", "already", "none"].includes(r.delivered)) {
    m.note = "send failed: " + (r.error || r.delivered); save(store, meta);
    console.error(c.id + ": " + m.note + " - the case stays at send, nothing lost; run send again.");
    process.exit(1);
  }
  c.deliveredVia = r.delivered; m.sentAt = iso(); m.sendRequested = true; m.sendRequestedAt = m.sendRequestedAt || m.sentAt;
  if (loadRaw(c)) writePrivateJson(rawPath(c), { ...raw, reply, scrubbedReply: reply });
  c.stage = "kb"; c.waitingOn = "agent"; c.lane = laneFor("kb");
  save(store, meta);
  log("sent: " + c.id + " (" + c.door + " door) delivered via " + r.delivered);
  if (r.delivered === "none") log("The person could not be reached in-app (anonymous reporter); the answer still joins the knowledge base.");
  log("The case moved to the kb stage.");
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
  const r = spawnSync("gh", ["issue", "list", "--repo", ISSUE_REPO, "--label", "support", "--state", "all", "--limit", "300", "--json", "number,title,body,labels,state,stateReason,url,createdAt,closedAt,comments"], { encoding: "utf8", timeout: 90000, maxBuffer: 1 << 26 });
  if (r.status !== 0) return { ok: false, error: "gh issue list failed: " + String(r.stderr || r.error || "").trim().slice(0, 200) };
  try { return { ok: true, issues: JSON.parse(r.stdout || "[]") }; } catch { return { ok: false, error: "gh gave unreadable JSON" }; }
}

// ── fix shipped -> KB entry ──────────────────────────────────────────────────────────────────
// A change / both case whose work-order issue is now CLOSED: completed = the fix shipped, so the case goes to stage kb (the agent writes the
// entry; applied LIVE when kbAuto, after the scrub) with raw.reply = a short note; not planned = done, no KB. Runs on the issues pull already
// fetched (one gh call for every case), and from ingest (one call, only when a change case with an issue is still open).
const fixReason = (i) => String(i.stateReason || "").toUpperCase().replace(/[\s-]+/g, "_");
function fixOutcome(c, m, i) {
  if (!["change", "both"].includes(c.kind) || c.closedBy || m.fixHandled || c.stage === "kb") return null;
  if (String(i.state || "").toUpperCase() !== "CLOSED") return null;
  const r = fixReason(i);
  return r === "COMPLETED" ? "completed" : r === "NOT_PLANNED" ? "not_planned" : null;
}
const fixNote = (i) => (String(i.title || "").trim() + " - fixed on " + String(i.closedAt || iso()).slice(0, 10)).slice(0, 300);
function shipFixes(store, meta, issues) {
  const byNum = new Map(issues.map((i) => [i.number, i]));
  const done = [], shipped = [];
  for (const c of store.cases) {
    const i = c.issue && byNum.get(c.issue);
    const m = (meta[c.id] ||= {});
    const o = i && fixOutcome(c, m, i);
    if (!o) continue;
    if (o === "not_planned") {
      c.stage = "done"; c.waitingOn = "human"; c.lane = "human"; c.updatedAt = iso();
      m.fixHandled = "not_planned"; m.note = "issue #" + c.issue + " closed as not planned - no KB entry"; done.push(c.id);
    } else shipped.push({ c, m, i, note: fixNote(i) });
  }
  if (shipped.length) {
    const sc = scrubBatch(school(shipped[0].c.school).schoolId, shipped.map((x) => x.note)); // one scrub call for the whole tick
    shipped.forEach((x, k) => {
      const raw = loadRaw(x.c);
      if (!raw) { x.m.note = "fix shipped on #" + x.c.issue + " but the raw case file is missing - no KB entry"; return; }
      if (!sc.results[k]?.ok) { x.m.note = "fix shipped on #" + x.c.issue + " but the note failed the scrub - left for a human"; x.c.waitingOn = "human"; return; }
      raw.reply = x.note; raw.scrubbedReply = x.note; writeJson(rawPath(x.c), raw);
      x.c.stage = "kb"; x.c.waitingOn = "agent"; x.c.lane = laneFor("kb"); x.c.updatedAt = iso();
      x.m.fixHandled = "completed"; x.m.note = "fix shipped on #" + x.c.issue + " - moved to kb";
    });
  }
  return { fixShipped: shipped.filter((x) => x.m.fixHandled === "completed").map((x) => x.c.id), fixNotPlanned: done };
}
async function ship() { // ingest step: one gh call, and only when a change case with an issue is still waiting on it
  const store = load(), meta = loadMeta();
  const open = store.cases.some((c) => ["change", "both"].includes(c.kind) && c.issue && !c.closedBy && !(meta[c.id] || {}).fixHandled && !["kb", "done"].includes(c.stage));
  if (!open) return;
  const r = ghIssues();
  if (!r.ok) { log("ship: skipped (" + r.error + ")"); return; }
  const fx = shipFixes(store, meta, r.issues);
  if (fx.fixShipped.length || fx.fixNotPlanned.length) { save(store, meta); log("ship: " + fx.fixShipped.length + " to kb, " + fx.fixNotPlanned.length + " not planned"); }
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
    const m = (meta[c.id] ||= { source: "github" });
    if (c.closedBy === "ali" || c.closedBy === "ali+agent" || (isClosed && !c.closedBy && c.stage !== "kb" && !fixOutcome(c, m, i))) { c.stage = "done"; c.waitingOn = "human"; }
    c.updatedAt = iso();
    if (names.includes("privacy:incident")) m.privacyIncident = true;
    const mark = [...(i.comments || [])].reverse().map((cm) => MARKER.exec(cm.body || "")).find(Boolean);
    if (mark) {
      m.closedBy = WHO_BY_CODE[mark[1]];
      m.repliedAt = unb36(mark[2]) ? iso(new Date(unb36(mark[2]))) : m.repliedAt || null;
      m.closedAt = unb36(mark[3]) ? iso(new Date(unb36(mark[3]))) : m.closedAt || null;
    } else if (c.closedBy && !m.closedAt && i.closedAt) m.closedAt = i.closedAt;
  }
  const fx = shipFixes(store, meta, r.issues);
  save(store, meta);
  out({ ok: true, source: FIXTURE ? "fixture" : "gh", pulled, ...fx, created, updated, total: store.cases.length, path: CASES });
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


// ── the Claude brain, the automatic reply, the follow-up (databayt/kun#446) ─────────────────────────────────
const FOLLOWUP_LINE = "اشتغل معاك؟ 🙏"; // the fixed line of departments/support/voice.md
const MAX_BRAIN_PER_TICK = 3, FOLLOWUP_AFTER_MS = 90 * 60e3, QUIET_DONE_MS = 24 * 3600e3, PENDING_MAX_MS = 3 * 3600e3, ASK_MAX_MS = 2 * 3600e3;
const NON_TRANSIENT = ["empty-text", "too-long", "unfilled-tag", "pin-like", "no-reply-chat", "read-only-chat", "no-chat-title", "duplicate-title", "no-school", "attach-missing", "attach-not-allowed"];
const isWa = (c) => !c.door || c.door === "whatsapp";
const patchMeta = (id, fn) => { const m = loadMeta(); fn((m[id] ||= {})); writeJson(META, m); };
const autoFile = () => path.join(stateDir(), "auto.json");
const autoState = () => { const enabled = autopilot().enabled === true, on = readJson(autoFile(), {}).on === true; return { on, enabled, mode: enabled && on ? "live" : "shadow" }; };
function autoSwitch() {
  const a = argv[1];
  if (a === "on" || a === "off") writeJson(autoFile(), { on: a === "on", at: iso() });
  else if (a !== "status") { console.error("usage: loop.mjs auto-switch on|off|status"); process.exit(2); }
  out(autoState());
}
const wantSchools = () => (flagVal("school") ? [flagVal("school")] : schoolNames());
const tr = (sname, id, line) => { try { trace.append(sname, id, line); } catch { /* the trace is a record, not a gate */ } };
// Automatic replies today: distinct cases with an automatic text send that went out (or may have). Follow-ups and guide links are text sends of the same case.
const sentTodayCount = () => sentTodayIds().size;
function sentTodayIds() {
  const today = localDay(), ids = new Set();
  let t = ""; try { t = fs.readFileSync(path.join(stateDir(), "sends.jsonl"), "utf8"); } catch { return ids; }
  for (const l of t.split("\n")) {
    if (!l) continue; let j; try { j = JSON.parse(l); } catch { continue; }
    if (j.auto && !j.attach && (j.sent === true || j.sent === "unknown") && j.case && localDay(new Date(j.at)) === today) ids.add(j.case);
  }
  return ids;
}
// The verdict's attachments of a case (a guide is a link message, a video is a file): what a send leaves pending.
function attachList(c) {
  const v = readVerdict(c.school, c.id);
  return v && v.caseId === c.id && Array.isArray(v.attach) ? v.attach.filter((a) => (a.kind === "video" && a.path) || (a.kind === "guide" && a.url)).map((a) => ({ kind: a.kind, slug: a.slug, ...(a.path ? { path: a.path } : { url: a.url }) })) : [];
}
// Press ONE text once. The press file (shared with `send --go`) makes a second try of the same text impossible; unknown parks the case.
// Never throws, never exits: this runs inside tick.
function autoPress(c, text, { name = "auto", file = null } = {}) {
  const hash = createHash("sha256").update(file ? "attach:" + file : text).digest("hex"), pf = pressFile(c.id, hash);
  fs.mkdirSync(path.dirname(pf), { recursive: true });
  try { fs.writeFileSync(pf, JSON.stringify({ at: iso(), by: "auto" }), { flag: "wx" }); } catch (e) { return { ok: false, sent: "unknown", reason: "already-pressed", detail: e.code === "EEXIST" ? "this was already sent or tried for this case" : "press file" }; }
  patchMeta(c.id, (m) => { m.sendUnknown = { at: iso(), reason: "in-flight", detail: "an automatic send started and never reported back", row: null }; });
  let r;
  try {
    if (file) r = runSenderArgs(c.school, ["--attach", file, "--auto", "--case", c.id], false);
    else { const snap = path.join(privateDir(c.school, "outbox"), c.id + "-" + name + ".txt"); fs.writeFileSync(snap, text, { mode: 0o600 }); r = runSender(c.school, snap, ["--auto", "--case", c.id], false); }
  } catch (e) { r = { ok: false, sent: "unknown", reason: "no-result", detail: String(e.message || e).slice(0, 80) }; }
  if (r.sent === false) fs.rmSync(pf, { force: true }); // nothing was posted: it may be tried again
  patchMeta(c.id, (m) => { if (r.sent === "unknown") m.sendUnknown = { at: iso(), reason: r.reason, detail: r.detail, row: r.row ?? null }; else delete m.sendUnknown; });
  return r;
}
// Someone answered between the brain and the press (the ask's window in the group, read from WhatsApp's own store).
function freshAnswered(cfg, raw) {
  try {
    const ts = (raw.msgs || []).map((m) => m.ts).filter(Number.isFinite); if (!ts.length) return "read-failed";
    const start = Math.min(...ts), end = Math.max(...ts);
    const after = readMessages(cfg, { chats: ["admin"], sinceTs: start - 60 }).filter((m) => m.ts > end);
    if (after.some((m) => m.me === 1)) return "us";
    if (after.some((m) => m.me !== 1 && m.sender !== raw.sender && m.ts - start <= 7200)) return "school";
    return null;
  } catch { return "read-failed"; }
}
const heldFor = (r) => (NON_TRANSIENT.includes(r.reason) ? "needs-human" : "mac-busy");
// After an automatic press: what the case and its trace say.
function pressed(c, r, d, extra = {}) {
  const sname = c.school;
  if (r.ok && r.sent === true) return "sent";
  if (r.sent === "unknown") { updateCase(c.id, { queue: "waiting", waitReason: "needs-human" }); tr(sname, c.id, { station: extra.station || "send", outcome: "unknown", reason: r.reason }); return "unknown"; }
  const why = heldFor(r);
  if (c.waitReason !== why || why === "needs-human") tr(sname, c.id, { station: extra.station || "send", outcome: "refused", reason: r.reason });
  if (!extra.keepQueue) updateCase(c.id, { queue: "waiting", waitReason: why });
  return "refused";
}

// The brain, one case at a time (a run is minutes long: cases.json is never held in memory across it).
async function brainStage({ only = null, max = MAX_BRAIN_PER_TICK, dryRun = false } = {}) {
  const res = { ran: 0, skipped: 0, parked: 0, results: [] };
  for (const sname of wantSchools()) {
    const store = load(), meta = loadMeta();
    for (const c of store.cases.filter((x) => x.school === sname && isWa(x) && (only ? x.id === only : x.queue === "new"))) {
      const raw = loadRaw(c);
      if (!only) {
        const park = (queue, why) => { res.parked++; if (!dryRun) updateCase(c.id, { queue, waitReason: why }); };
        if (meta[c.id]?.catchUp) { park("waiting", "caught-up"); continue; }
        if (raw?.answeredBy) { park("done", "answered"); continue; }
        if (!raw || raw.chat !== "admin") { park("waiting", "not-reply-chat"); continue; }
        if (Date.now() - new Date(c.openedAt).getTime() >= ASK_MAX_MS) { park("waiting", "too-old"); continue; }
        if (raw.voicePending || !String(raw.text || "").trim() || (c.brainRetryAt && new Date(c.brainRetryAt) > now())) { res.skipped++; continue; }
      }
      if (res.ran >= max) { res.skipped++; continue; }
      res.ran++;
      if (dryRun) { res.results.push({ case: c.id, would: "think" }); continue; }
      let r; try { r = await think(sname, c.id); } catch (e) { r = { ok: false, error: "think-threw: " + String(e.message || e).slice(0, 80) }; updateCase(c.id, { queue: "waiting", waitReason: "brain-failed" }); }
      res.results.push({ case: c.id, ok: r.ok, ...(r.ok ? { queue: r.queue, waitReason: r.waitReason, playbook: r.verdict?.playbook } : { error: r.error }) });
    }
  }
  return { ok: res.results.every((r) => r.ok), ...res };
}
async function brain() {
  const only = flagVal("case", null), r = await brainStage({ only, max: only ? 1 : Number(flagVal("max", MAX_BRAIN_PER_TICK)), dryRun: hasFlag("dry-run") });
  if (only && !r.ran) { out({ ok: false, error: "no such case: " + only }); process.exitCode = 1; return; }
  out(r);
}

// One pending attachment per run, whatever the switch says: it completes a reply a person or the loop already sent.
function drainAttachments(budget) {
  const meta = loadMeta(), store = load();
  const id = Object.keys(meta).find((k) => meta[k].attachPending?.length && store.cases.some((c) => c.id === k));
  if (!id) return { pending: 0 };
  const c = store.cases.find((x) => x.id === id), m = meta[id], n = m.attachPending.length;
  if (m.sendUnknown) return { pending: n, case: id, held: "send-unknown" };
  if (Date.now() - new Date(m.sentAt || 0).getTime() > PENDING_MAX_MS) { patchMeta(id, (x) => { delete x.attachPending; }); tr(c.school, id, { station: "send", outcome: "attach-dropped", reason: "too-old" }); return { pending: 0, dropped: id }; }
  if (budget.pressed) return { pending: n, case: id, held: "busy" };
  const a = m.attachPending[0];
  const r = a.kind === "video" ? autoPress(c, "", { name: "attach", file: a.path }) : autoPress(c, a.url, { name: "guide-" + a.slug });
  budget.pressed = true;
  if (r.ok && r.sent === true) { patchMeta(id, (x) => { x.attachPending = (x.attachPending || []).slice(1); if (!x.attachPending.length) delete x.attachPending; }); tr(c.school, id, { station: "send", outcome: "attached", reason: a.kind }); return { pending: n - 1, case: id, sent: a.kind }; }
  if (r.sent === "unknown") { tr(c.school, id, { station: "send", outcome: "unknown", reason: r.reason }); return { pending: n, case: id, unknown: r.reason }; }
  if (NON_TRANSIENT.includes(r.reason)) { patchMeta(id, (x) => { x.attachPending = (x.attachPending || []).slice(1); }); tr(c.school, id, { station: "send", outcome: "attach-dropped", reason: r.reason }); }
  return { pending: n, case: id, refused: r.reason };
}

const CAN_RETRY = [null, undefined, "shadow", "auto-off", "mac-busy", "daily-cap"];
function autoStage({ dryRun = false, budget = { pressed: false } } = {}) {
  const st = autoState(), conf = autopilot(), res = { mode: st.mode, decided: 0, would: 0, sent: 0, decisions: [] };
  res.attachments = dryRun ? { pending: Object.values(loadMeta()).filter((m) => m.attachPending?.length).length } : drainAttachments(budget);
  let sentToday = sentTodayCount();
  for (const sname of wantSchools()) {
    const cfg = school(sname), store = load(), meta = loadMeta();
    for (const c of store.cases.filter((x) => x.school === sname && isWa(x) && x.queue === "waiting" && CAN_RETRY.includes(x.waitReason))) {
      const verdict = readVerdict(sname, c.id), raw = loadRaw(c), m = meta[c.id] || {};
      if (!verdict || !raw || m.sendUnknown) continue;
      const d = decideVerdict({ case: c, raw, verdict, now: Date.now(), sentToday, switchOn: st.on, config: conf, meta: m, cfg });
      res.decided++; if (d.would) res.would++;
      res.decisions.push({ case: c.id, would: d.would, mode: d.mode, reasons: d.reasons });
      if (dryRun) continue;
      if (!d.would) {
        const why = d.waitReason, final = d.reasons.includes("answered") ? { queue: "done", waitReason: "answered" } : { queue: "waiting", waitReason: why };
        if (c.waitReason !== why) tr(sname, c.id, { station: "send", outcome: "held", reason: why });
        updateCase(c.id, final); continue;
      }
      if (d.mode === "shadow") {
        const why = conf.enabled === true ? "auto-off" : "shadow";
        if (m.shadowMode !== d.mode || c.waitReason !== why) { recordDecision(d); tr(sname, c.id, { station: "send", outcome: "shadow", reason: why }); patchMeta(c.id, (x) => { x.shadowMode = d.mode; }); }
        updateCase(c.id, { waitReason: why }); continue;
      }
      if (budget.pressed) continue; // one message per run
      const fresh = freshAnswered(cfg, raw);
      if (fresh === "read-failed") { updateCase(c.id, { waitReason: "mac-busy" }); continue; }
      if (fresh) { tr(sname, c.id, { station: "send", outcome: "held", reason: "answered" }); updateCase(c.id, { queue: "done", waitReason: "answered" }); continue; }
      const r = autoPress(c, d.text, { name: "auto" });
      budget.pressed = true; // a refusal would repeat for the next case: try again next run
      const o = pressed(c, r, d);
      if (o !== "sent") continue;
      const sent = new Date(r.at || Date.now()).toISOString(), pend = d.attach.filter((a) => (a.kind === "video" && a.path) || (a.kind === "guide" && a.url)).map((a) => ({ kind: a.kind, slug: a.slug, ...(a.path ? { path: a.path } : { url: a.url }) }));
      patchMeta(c.id, (x) => { x.sentAt = sent; x.sentRow = r.row; x.sendRequested = true; x.sendRequestedAt ||= sent; x.autoSent = true; if (pend.length) x.attachPending = pend; });
      try { writePrivateJson(rawPath(c), { ...raw, reply: d.text, scrubbedReply: null }); } catch { /* the sent reply is the record in WhatsApp */ }
      updateCase(c.id, { queue: "sent", waitReason: null, deliveredVia: "whatsapp", stage: "kb", waitingOn: "agent", lane: laneFor("kb") });
      recordDecision(d); tr(sname, c.id, { station: "send", outcome: "sent", reason: "auto" });
      res.sent++; sentToday++;
    }
  }
  return { ok: true, ...res };
}
async function auto() { out(autoStage({ dryRun: hasFlag("dry-run") })); }

// A reply from the school after ours: a yes closes the case, a no hands it to a person.
const YES = /^(ايوه|ايوة|اي|نعم|اشتغل|اشتغلت|شغال|شغاله|تمام|الحمد لله|شكرا|جزاك|جزاكم|يعطيك|ok|okay|yes|works|working|thanks|thank)/;
const NO = /^(لا|ما اشتغل|ما شغال|لسه|لسا|ما اتحل|مازال|no|not working|still)/;
function followupStage({ dryRun = false, budget = { pressed: false } } = {}) {
  const st = autoState(), conf = autopilot(), res = { mode: st.mode, checked: 0, due: 0, sent: 0, closed: 0 };
  const sentIds = sentTodayIds();
  for (const sname of wantSchools()) {
    const cfg = school(sname), store = load(), meta = loadMeta();
    const cases = store.cases.filter((x) => x.school === sname && isWa(x) && ["sent", "followup"].includes(x.queue) && meta[x.id]?.sentAt);
    if (!cases.length) continue;
    let msgs = []; try { msgs = readMessages(cfg, { chats: ["admin"], sinceTs: Math.floor(Math.min(...cases.map((x) => new Date(meta[x.id].sentAt).getTime())) / 1000) - 5 }).filter((m) => m.me !== 1); } catch { /* no read: only the clock decides */ }
    for (const c of cases) {
      const m = meta[c.id], at = new Date(m.sentAt).getTime(), age = Date.now() - at; res.checked++;
      const replies = msgs.filter((x) => x.ts * 1000 > at && x.text).map((x) => fold(x.text).trim());
      const yes = replies.some((t) => YES.test(t)), no = !yes && replies.some((t) => NO.test(t));
      if (yes || no || age >= QUIET_DONE_MS) {
        const o = yes ? ["yes", "done", null] : no ? ["wrong", "waiting", "needs-human"] : ["quiet", "done", null];
        res.closed++; if (dryRun) continue;
        tr(sname, c.id, { station: "keep", outcome: o[0] }); updateCase(c.id, { queue: o[1], waitReason: o[2] }); continue;
      }
      const v = readVerdict(sname, c.id);
      if (c.queue !== "sent" || m.followupAt || age < FOLLOWUP_AFTER_MS || !(v && (v.fix || (v.attach || []).some((a) => a.kind === "guide")))) continue;
      if (m.attachPending?.length || m.sendUnknown) continue; // the reply is not complete yet
      res.due++; if (dryRun) continue;
      if (st.mode !== "live") { if (m.followupShadow !== st.mode) { tr(sname, c.id, { station: "followup", outcome: "shadow", reason: conf.enabled === true ? "auto-off" : "shadow" }); patchMeta(c.id, (x) => { x.followupShadow = st.mode; }); } continue; }
      if (!sentIds.has(c.id) && sentIds.size >= (Number(conf.max_auto_per_day) || 20)) continue; // the cap counts cases; a case that went out today is already in it
      if (budget.pressed || replies.length) continue; // the school is talking about it already: no nudge
      const r = autoPress(c, FOLLOWUP_LINE, { name: "followup" });
      budget.pressed = true;
      const o = pressed(c, r, null, { station: "followup", keepQueue: true });
      if (o === "sent") { patchMeta(c.id, (x) => { x.followupAt = iso(); }); updateCase(c.id, { queue: "followup", waitReason: null }); tr(sname, c.id, { station: "followup", outcome: "sent", reason: "auto" }); res.sent++; sentIds.add(c.id); }
    }
  }
  return { ok: true, ...res };
}
async function followup() { out(followupStage({ dryRun: hasFlag("dry-run") })); }

function traceCmd() {
  const id = argv[1];
  if (!id) { out({ ok: false, error: "usage: loop.mjs trace <caseId>" }); process.exitCode = 2; return; }
  out({ case: id, lines: trace.read(caseSchool(id), id) });
}

const tickLock = () => path.join(stateDir(), "tick.lock");
function takeTickLock() {
  fs.mkdirSync(stateDir(), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try { const fd = fs.openSync(tickLock(), "wx"); fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: iso() })); fs.closeSync(fd); return true; }
    catch {
      const held = readJson(tickLock(), null), since = held?.at ? new Date(held.at).getTime() : 0;
      if (Date.now() - since < 30 * 60e3) return false; // a brain run takes minutes: a held lock is a run in progress
      fs.rmSync(tickLock(), { force: true });
    }
  }
  return false;
}
// ingest -> brain -> auto -> followup. Never throws; a failed stage is in its own key of the JSON line and the rest still run.
async function tick() {
  if (!takeTickLock()) { out({ ok: true, skipped: "tick-running" }); return; }
  const res = { ok: true, at: iso() }, budget = { pressed: false }, errors = [];
  const stage = async (name, fn) => {
    try { res[name] = await fn(); if (res[name] && res[name].ok === false) errors.push(name); }
    catch (e) { res[name] = { ok: false, error: String(e.message || e).split("\n")[0].slice(0, 160) }; errors.push(name); }
  };
  try {
    if (!hasFlag("no-ingest")) await stage("ingest", async () => { const prev = process.exitCode; process.exitCode = 0; await ingest(); const code = process.exitCode; process.exitCode = prev; return { ok: !code }; });
    await stage("brain", () => brainStage({ max: Number(flagVal("max", MAX_BRAIN_PER_TICK)) }));
    await stage("auto", () => autoStage({ budget }));
    await stage("followup", () => followupStage({ budget }));
  } finally { if (readJson(tickLock(), {}).pid === process.pid) fs.rmSync(tickLock(), { force: true }); }
  res.ok = errors.length === 0; if (errors.length) res.errors = errors;
  out(res); process.exitCode = 0; // the app reads the JSON line; a stage's failure is data, not a crash
}

const TRIAL_CMDS = ["pull", "close", "mark", "kbdraft", "scorecard"];
const BRAIN_CMDS = ["tick", "brain", "auto", "followup", "trace", "auto-switch"]; // one JSON line, also on failure
const USAGE = "usage: loop.mjs <ingest|inbox|read|classify|sla|promote|digest|ledger|bench|run|pin|propose|send|outgoing|check|status|" + [...TRIAL_CMDS, ...BRAIN_CMDS].join("|") + "> [args]";
const table = { ingest, inbox, read, classify, sla, promote, digest, ledger, bench, run, pin, propose, send, outgoing, check, status, pull, close, mark, kbdraft, scorecard, tick, brain, auto, followup, trace: traceCmd, "auto-switch": autoSwitch };
if (!table[cmd]) { console.error(USAGE); process.exit(2); }
try { await table[cmd](); } catch (e) {
  if (TRIAL_CMDS.includes(cmd) || BRAIN_CMDS.includes(cmd)) { out({ ok: false, error: String(e.message || e).split("\n")[0] }); process.exit(1); }
  console.error("loop " + cmd + ": " + (e.stack || e.message)); process.exit(1);
}
