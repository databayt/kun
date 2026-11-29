#!/usr/bin/env node
// bench.mjs — a lane EARNS a stage. Runs each candidate lane on N real (scrubbed) cases per stage and scores the output
// against simple acceptance checks; the holder of a stage is the cheapest lane within 5 points of claude.
//   bench.mjs [--school alabidae] [--n 5] [--stages draft,kb,triage] [--lanes script,hermes,free,haiku,claude]
//             [--dry-run]   build the case set and print the plan; call NO model
//             [--paid]      allow the Max-pool lanes (haiku, claude). Without it they are skipped, never run.
// Cases come from ~/.claude/state/support-ledger.json (label per ask) joined to the local WhatsApp rows; only text that
// passes scrub-cli (phones, codes, PINs, roster names) is used — the rest is dropped. Free/hermes see scrubbed text only.
// Writes ~/.claude/state/support/bench.json (scores, no text) and engine.json → jobs.$lanes for the stages whose holder moved
// (never a pinned stage). Per-run detail (scrubbed prompts/outputs): ~/.cache/support/_shared/bench-<date>.json
import fs from "node:fs";
import path from "node:path";
import {
  HOME, school, readMessages, groupAsks, realAsks, ASK_CHATS, STATE_DIR, BENCH_STAGES, DEFAULT_LANE, ENGINE_LANE, LANE_COST, normLane,
  readJson, writeJson, scrubBatch, runLane, hasArabic, hasLatin, matchGuide, TOPIC_GUIDE, guideBySlug, guides, draftPrompt, kbPrompt, triagePrompt,
  parseJsonObject, TOPICS, TRIAGE_TOPICS, laneFor, setEngineLane, topicOf, privateDir,
} from "./lib.mjs";

const argv = process.argv.slice(2);
const val = (k, d) => { const i = argv.indexOf("--" + k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const has = (k) => argv.includes("--" + k);
const N = Number(val("n", 5)), DRY = has("dry-run"), PAID = has("paid");
const sname = val("school", "alabidae"), cfg = school(sname);
const STAGES = val("stages", "draft,kb,triage").split(",");
const LANES = val("lanes", "script,hermes,free,haiku,claude").split(",");
const PAID_LANES = ["haiku", "claude"];
const BENCH = path.join(STATE_DIR, "bench.json");
const say = (...a) => console.log(...a);

// ── the case set ─────────────────────────────────────────────────────────────────────────────
function buildCases() {
  const led = readJson(path.join(HOME, ".claude/state/support-ledger.json"), null);
  if (!led) throw new Error("no ~/.claude/state/support-ledger.json - run: node scripts/support/ledger.mjs " + sname);
  const since = Math.floor(new Date(led.since + "T00:00:00").getTime() / 1000);
  const msgs = readMessages(cfg, { sinceTs: since });
  const { asks } = groupAsks(msgs, ASK_CHATS);
  const byAt = new Map(realAsks(asks).map((a) => [new Date(a.start * 1000).toISOString() + "|" + a.alias, a]));
  const us = msgs.filter((m) => m.me === 1 && m.text);
  const cand = [];
  for (const l of led.asks) {
    if (l.voice || l.solvedBy !== "us") continue;
    const a = byAt.get(l.at + "|" + l.chat); if (!a) continue;
    const text = a.msgs.map((m) => m.text).filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 500);
    if (text.length < 12) continue;
    const reply = us.find((m) => m.ts > a.start && m.ts - a.start <= 86400);
    cand.push({ at: l.at, label: l.topic, text, reply: reply?.text?.replace(/\s+/g, " ").trim().slice(0, 600) || "" });
  }
  cand.sort((x, y) => (x.at < y.at ? 1 : -1));
  // scrub everything in one call; drop a case when its question fails, drop its reply when only the reply fails
  const texts = cand.flatMap((c) => [c.text, c.reply || "-"]);
  const sc = scrubBatch(cfg.schoolId, texts);
  const clean = [];
  cand.forEach((c, i) => {
    if (!sc.results[2 * i].ok) return;
    clean.push({ ...c, reply: sc.results[2 * i + 1].ok && c.reply ? c.reply : "" });
  });
  // stratify by label so one topic cannot fill the set
  const byLabel = {}; for (const c of clean) (byLabel[c.label] ||= []).push(c);
  const out = []; let more = true;
  while (out.length < Math.max(N, 1) * 3 && more) { more = false; for (const k of Object.keys(byLabel)) { const c = byLabel[k].shift(); if (c) { out.push(c); more = true; } } }
  return { cases: out, total: cand.length, clean: clean.length, scrubError: sc.error };
}

// ── acceptance checks (each returns passes / checks) ────────────────────────────────────────
function scoreDraft(c, out, pii) {
  const checks = [];
  checks.push(hasArabic(c.text) === hasArabic(out)); // language matches
  checks.push(pii);                                                                                               // no PII per scrub
  const slug = TOPIC_GUIDE[c.label] || "contact", g = matchGuide(c.text), want = guideBySlug(g && g.hits >= 2 ? g.slug : slug);
  const o = out.toLowerCase();
  checks.push(!!want && (want.keywords || []).some((k) => k.length >= 3 && o.includes(k.toLowerCase())) || (want?.title && Object.values(want.title).some((t) => o.includes(String(t).toLowerCase()))) || !want); // right topic
  checks.push(out.length <= 600);
  return checks;
}
function scoreKb(c, out, pii) {
  const e = parseJsonObject(out);
  const slugs = new Set(guides().map((g) => g.slug));
  return [!!e, !!(e && e.symptom && Array.isArray(e.keywords) && e.keywords.length), !!(e && hasArabic(e.answerAr || "") && /[A-Za-z]{3}/.test(e.answerEn || "")), !!(e && slugs.has(e.guideSlug)), pii];
}
const scoreTriage = (c, out) => [TRIAGE_TOPICS.includes(out.trim().split(/\s+/)[0].toLowerCase()) && out.trim().split(/\s+/)[0].toLowerCase() === c.label];

function promptFor(stage, c) {
  if (stage === "draft") { const g = matchGuide(c.text); return draftPrompt({ text: c.text, topic: c.label, guide: guideBySlug(g && g.hits >= 2 ? g.slug : TOPIC_GUIDE[c.label]) }); }
  if (stage === "kb") return kbPrompt({ text: c.text, topic: c.label, reply: c.reply });
  return triagePrompt({ text: c.text });
}

// ── run ──────────────────────────────────────────────────────────────────────────────────────
const { cases, total, clean, scrubError } = buildCases();
say("bench - school " + sname + ": " + total + " ledger asks solved by us, " + clean + " scrub-clean" + (scrubError ? " (SCRUB ERROR: " + scrubError + " - failing closed)" : "") + ", set of " + cases.length);
const labels = {}; for (const c of cases) labels[c.label] = (labels[c.label] || 0) + 1;
say("  set by topic: " + Object.entries(labels).map(([k, v]) => k + " " + v).join(", "));
const runnable = (lane) => !(PAID_LANES.includes(lane) && !PAID);
say("\nplan (n=" + N + " per cell):");
for (const s of STAGES) say("  " + s.padEnd(8) + LANES.map((l) => l + (l === "script" && s !== "triage" ? "(n/a)" : runnable(l) ? "" : "(skipped: paid, pass --paid)")).join("  "));
if (DRY) { say("\n--dry-run: no model was called, bench.json untouched."); process.exit(0); }

const bench = readJson(BENCH, { updated: null, stages: {} });
const detail = [];
for (const stage of STAGES) {
  if (!BENCH_STAGES.includes(stage)) continue;
  const entry = (bench.stages[stage] ||= { holder: normLane(DEFAULT_LANE[stage]), pinned: null, livePass: null, lanes: {} });
  const set = stage === "kb" ? cases.filter((c) => c.reply).slice(0, N) : cases.slice(0, N);
  for (const lane of LANES) {
    if (lane === "script" && stage !== "triage") continue;
    if (!runnable(lane)) { say(stage + " / " + lane + ": skipped (paid)"); continue; }
    let pass = 0, tot = 0, ran = 0;
    for (const c of set) {
      let out = "";
      if (lane === "script") out = topicOf(c.text, false);
      else { const r = runLane(lane, promptFor(stage, c), { stage: "bench", timeout: 240000 }); if (!r.ok) { say("  " + stage + "/" + lane + " case failed: " + r.error.slice(0, 80)); tot += stage === "draft" ? 4 : stage === "kb" ? 5 : 1; continue; } out = r.text; }
      ran++;
      const pii = stage === "triage" ? true : scrubBatch(cfg.schoolId, [out]).results[0].ok;
      const checks = stage === "draft" ? scoreDraft(c, out, pii) : stage === "kb" ? scoreKb(c, out, pii) : scoreTriage(c, out);
      pass += checks.filter(Boolean).length; tot += checks.length;
      detail.push({ stage, lane, label: c.label, checks, out: out.slice(0, 700) });
    }
    if (tot) { entry.lanes[lane] = { score: Math.round((100 * pass) / tot), n: set.length }; say(stage + " / " + lane + ": " + entry.lanes[lane].score + " (n=" + set.length + ", " + ran + " ran)"); }
  }
  // holder = the cheapest lane within 5 points of claude; no claude score = unchanged (nothing to compare against)
  const ref = entry.lanes.claude?.score;
  if (ref != null) {
    const pick = LANE_COST.find((l) => entry.lanes[l] && entry.lanes[l].score >= ref - 5) || "claude";
    if (pick !== entry.holder) { say("  " + stage + ": holder " + entry.holder + " -> " + pick); entry.holder = pick; }
    if (!entry.pinned) setEngineLane(stage, pick === "claude" ? ENGINE_LANE[stage] : pick);
  } else say("  " + stage + ": claude not measured - holder stays " + entry.holder + " (pass --paid to measure the reference)");
}
bench.updated = new Date().toISOString();
writeJson(BENCH, bench);
fs.writeFileSync(path.join(privateDir("_shared", "cache"), "bench-" + new Date().toLocaleDateString("en-CA") + ".json"), JSON.stringify(detail, null, 1));
say("\nwritten: " + BENCH);
