#!/usr/bin/env node
// bench.mjs — a lane EARNS a stage. Runs each candidate lane on N real (scrubbed) cases per stage and scores the output
// against simple acceptance checks; the holder of a stage is the cheapest lane within 5 points of claude.
//   bench.mjs [--school alabidae] [--n 5] [--stages draft,kb,triage] [--lanes script,hermes,free,haiku,claude]
//             [--dry-run]   build the case set and print the plan; call NO model
//             [--paid]      allow the Max-pool lanes (haiku, claude). Without it they are skipped, never run.
//   The `open` lane (free pool, open weights) is a candidate like the others, but sees MASKED text only (mask.mjs); a case that does
//   not mask cleanly is skipped for it. Stage `pick` (the playbook picker, pick.mjs) is a different bench, with human labels:
//   bench.mjs --pick-candidates [--days N]   writes ~/.cache/support/<school>/bench/pick-cases.json (0600, local, label:null); a person labels it
//   bench.mjs --stages pick --split dev|test [--models a,b,c] [--n N] [--mask-only]   masks, asks each open model alone, scores, writes bench.json -> pick (no text).
//   The test split runs ONCE (a second run needs --again). It never touches the other stages, engine.json or jobs.$lanes.
// Cases come from ~/.claude/state/support-ledger.json (label per ask) joined to the local WhatsApp rows; only text that
// passes scrub-cli (phones, codes, PINs, roster names) is used — the rest is dropped. Free/hermes see scrubbed text only.
// Writes ~/.claude/state/support/bench.json (scores, no text) and engine.json → jobs.$lanes for the stages whose holder moved
// (never a pinned stage). Per-run detail (scrubbed prompts/outputs): ~/.cache/support/_shared/bench-<date>.json
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  HOME, school, readMessages, groupAsks, realAsks, ASK_CHATS, STATE_DIR, BENCH_STAGES, DEFAULT_LANE, ENGINE_LANE, LANE_COST, normLane,
  readJson, writeJson, scrubBatch, runLane, hasArabic, hasLatin, matchGuide, TOPIC_GUIDE, guideBySlug, guides, draftPrompt, kbPrompt, triagePrompt,
  parseJsonObject, TOPICS, TRIAGE_TOPICS, laneFor, setEngineLane, topicOf, privateDir, writePrivateJson, supportCfg, stateDir,
} from "./lib.mjs";
import { maskText } from "./mask.mjs";
import { pickMasked, keywordPick, splitOf, scoreRows, playbookIds } from "./pick.mjs";
import { decide } from "./auto.mjs";

const argv = process.argv.slice(2);
const val = (k, d) => { const i = argv.indexOf("--" + k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const has = (k) => argv.includes("--" + k);
const N = Number(val("n", 5)), DRY = has("dry-run"), PAID = has("paid");
const sname = val("school", "alabidae"), cfg = school(sname);
const STAGES = val("stages", "draft,kb,triage").split(",");
const LANES = val("lanes", "script,open,hermes,free,haiku,claude").split(",");
const PAID_LANES = ["haiku", "claude"];
const BENCH = path.join(stateDir(), "bench.json");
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

// ── stage pick: the playbook picker, against human labels ────────────────────────────────────
const BDIR = () => privateDir(sname, "bench"), PICK_CASES = () => path.join(BDIR(), "pick-cases.json"), PICK_MASKED = () => path.join(BDIR(), "pick-masked.json");
const keyOf = (a) => crypto.createHash("sha256").update(sname + "|" + a.alias + "|" + a.start + "|" + a.msgs[0].id).digest("hex").slice(0, 12);

// Past asks from the local WhatsApp rows (read-only), as far back as --days: text asks only (no voice), with the human reply that followed.
function pickCandidates() {
  const days = Number(val("days", 400));
  const msgs = readMessages(cfg, { chats: ASK_CHATS, sinceTs: Math.floor(Date.now() / 1000) - days * 86400 });
  const { asks } = groupAsks(msgs, ASK_CHATS);
  const us = msgs.filter((m) => m.me === 1 && m.text);
  const old = new Map((readJson(PICK_CASES(), { cases: [] }).cases || []).map((c) => [c.key, c]));
  const cases = [];
  for (const a of realAsks(asks)) {
    if (a.msgs.some((m) => m.voice)) continue;
    const text = a.msgs.map((m) => m.text).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    if (text.length < 12) continue;
    const r = us.find((m) => m.alias === a.alias && m.ts > a.start && m.ts - a.start <= 86400);
    const key = keyOf(a);
    cases.push({ key, chat: a.alias, at: new Date(a.start * 1000).toISOString(), sender: a.sender, text: text.slice(0, 800), reply: r ? r.text.replace(/\s+/g, " ").trim().slice(0, 600) : "", label: null, reason: "", ...(old.get(key) ? { label: old.get(key).label, reason: old.get(key).reason, ...(old.get(key).exclude ? { exclude: old.get(key).exclude } : {}) } : {}) });
  }
  writePrivateJson(PICK_CASES(), { school: sname, days, builtAt: new Date().toISOString(), cases });
  const byChat = {}; for (const c of cases) byChat[c.chat] = (byChat[c.chat] || 0) + 1;
  say("pick candidates: " + cases.length + " (" + Object.entries(byChat).map(([k, v]) => k + " " + v).join(", ") + ", with a reply " + cases.filter((c) => c.reply).length + ", " + (cases[0] ? "oldest " + cases.reduce((m, c) => (c.at < m ? c.at : m), cases[0].at).slice(0, 10) : "none") + ") -> " + PICK_CASES());
}

// Mask once per case (cached privately); a case that does not mask cleanly is HELD and never reaches a model.
async function maskAll(cases) {
  const cache = readJson(PICK_MASKED(), {}), out = {};
  for (const c of cases) {
    if (cache[c.key]?.text === c.text) { out[c.key] = cache[c.key]; continue; }
    const m = await maskText(sname, "bench-" + c.key, [c.text], { senders: [c.sender] });
    out[c.key] = { text: c.text, ok: m.ok, masked: m.ok ? m.texts[0] : null, error: m.ok ? null : String(m.error || "").slice(0, 160) };
    cache[c.key] = out[c.key]; writePrivateJson(PICK_MASKED(), cache);
  }
  return out;
}

async function runPick() {
  const split = val("split", ""); if (!["dev", "test"].includes(split)) throw new Error("--split dev|test is required");
  const labeled = (readJson(PICK_CASES(), { cases: [] }).cases || []).filter((c) => c.label != null && !c.exclude);
  const bad = labeled.filter((c) => !playbookIds().includes(c.label)); if (bad.length) throw new Error("unknown label on " + bad.length + " case(s)");
  const bench = readJson(BENCH, { updated: null, stages: {} });
  if (split === "test" && bench.pick?.test && !has("again")) throw new Error("the test split already ran (" + bench.pick.test.at + "); it runs once. --again overrides, and the report must say so");
  const set = labeled.filter((c) => splitOf(c.key) === split).slice(0, Number(val("n", 1e6)));
  const models = (val("models", "") ? val("models").split(",") : supportCfg().openModels || []).slice(0, val("models", "") ? 99 : 3);
  say("pick - school " + sname + ", split " + split + ": " + set.length + " labelled cases, models " + models.length + (DRY ? " (--dry-run: nothing is masked or sent)" : ""));
  if (DRY) return;
  const masked = await maskAll(set), held = set.filter((c) => !masked[c.key].ok), live = set.filter((c) => masked[c.key].ok);
  const reasons = {}; for (const c of held) { const r = masked[c.key].error.replace(/\(.*$/, "").replace(/:.*$/, "").trim(); reasons[r] = (reasons[r] || 0) + 1; }
  say("  masking held " + held.length + " of " + set.length + " " + JSON.stringify(reasons));
  if (has("mask-only")) { for (const c of set) say("  " + c.key + " " + (masked[c.key].ok ? masked[c.key].masked.slice(0, 800) : "HELD " + masked[c.key].error)); return; } // look at the masked text before any model sees it
  const kw = live.map((c) => ({ label: c.label, playbook: keywordPick(c.text).playbook })); // the script-only baseline, on the raw text, local
  const res = { at: new Date().toISOString(), n: set.length, masked: { ok: live.length, held: held.length, reasons }, labels: {}, keyword: scoreRows(kw), models: {}, auto: {} };
  for (const c of set) res.labels[c.label] = (res.labels[c.label] || 0) + 1;
  const now = Date.now(), rowsFile = path.join(BDIR(), "pick-run-" + split + "-" + res.at.replace(/[:.]/g, "-") + ".jsonl");
  const newAuto = () => ({ would: 0, wrong: 0, wrongBy: {}, byPlaybook: {} });
  for (const model of models) {
    const rows = [], auto = newAuto(), anyChat = newAuto();
    for (const c of live) {
      const m = masked[c.key].masked, p = pickMasked(m, { models: [model], timeout: 60000 });
      const k = keywordPick(c.text), row = { label: c.label, playbook: p.playbook, held: p.held, timeout: p.timeout, ms: p.ms };
      rows.push(row);
      if (p.held) { say("  " + model.split("/").pop() + " " + c.key + ": " + p.held.slice(0, 70)); fs.appendFileSync(rowsFile, JSON.stringify({ model, key: c.key, label: c.label, held: p.held }) + "\n", { mode: 0o600 }); continue; }
      // the real rules (chat, voice, caught-up, held, auto, agree, sure, reply); age, answered and the daily cap are relaxed; anyChat also relaxes the chat
      const dec = (chat) => decide({ case: { id: c.key, school: sname }, raw: { id: c.key, chat, chatId: cfg.chats[chat], msgs: [{ ts: now / 1000 - 60 }], answeredBy: null }, pick: { ...p, keyword: k.playbook }, now, sentToday: 0, config: { enabled: false } });
      for (const [acc, d] of [[auto, dec(c.chat)], [anyChat, dec("admin")]]) if (d.would) { acc.would++; acc.byPlaybook[d.playbook] = (acc.byPlaybook[d.playbook] || 0) + 1; if (d.playbook !== c.label) { acc.wrong++; const w = d.playbook + " for " + c.label; acc.wrongBy[w] = (acc.wrongBy[w] || 0) + 1; } }
      fs.appendFileSync(rowsFile, JSON.stringify({ model, key: c.key, label: c.label, playbook: p.playbook, sure: p.sure, keyword: k.playbook, chat: c.chat }) + "\n", { mode: 0o600 });
    }
    res.models[model] = scoreRows(rows); res.auto[model] = { realChat: auto, anyChat };
    say("  " + model + ": " + JSON.stringify(res.models[model]) + " auto " + JSON.stringify(res.auto[model]));
  }
  bench.pick = { ...(bench.pick || {}), school: sname, updated: res.at, models, [split]: res }; // no text; stages and updated stay as they were
  writeJson(BENCH, bench);
  say("written: " + BENCH + " -> pick." + split);
}

if (has("pick-candidates")) { pickCandidates(); process.exit(0); }
if (STAGES.includes("pick")) { await runPick(); process.exit(0); }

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
      let out = "", cc = c;
      if (lane === "open") { // masked text only; a case that does not mask cleanly is skipped for this lane (counted as a failed case)
        const mk = await maskText(sname, "bench-" + crypto.createHash("sha256").update(c.text).digest("hex").slice(0, 12), [c.text, c.reply || "-"], { senders: [] });
        if (!mk.ok) { say("  " + stage + "/open case held by masking: " + String(mk.error).slice(0, 60)); tot += stage === "draft" ? 4 : stage === "kb" ? 5 : 1; continue; }
        cc = { ...c, text: mk.texts[0], reply: c.reply ? mk.texts[1] : "" };
      }
      if (lane === "script") out = topicOf(c.text, false);
      else { const r = runLane(lane, promptFor(stage, cc), { stage: "bench", timeout: 240000 }); if (!r.ok) { say("  " + stage + "/" + lane + " case failed: " + r.error.slice(0, 80)); tot += stage === "draft" ? 4 : stage === "kb" ? 5 : 1; continue; } out = r.text; }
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
