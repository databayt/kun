#!/usr/bin/env node
// trace.mjs — one line per station a support case passed (databayt/kun#446). NEVER message text: the line is rebuilt from a whitelist
// of keys, and every word is cut and shape-checked, so a caller cannot put a sentence in by mistake.
//   append(school, caseId, line)   -> the stored line | null (a bad case id or station)
//   read(school, caseId)           -> [lines] (oldest first)
//   rollup(school, {since})        -> {cases, firstReplyMedianMin, autoShare, wrong, unknown, missingVideo}
// File: ~/.cache/support/<school>/trace/<caseId>.jsonl (0600). Line: {at, station, outcome, ms?, model?, tokens?, reason?}.
// Words the rollup reads (the rest is free):
//   send / sent + reason auto|manual        a reply went out (auto = sent by the brain's own loop)
//   understand / unknown                    the brain found no playbook (or needsHuman because it did not know)
//   answer / missing-video                  the brain wanted a video that is not on disk
//   keep / wrong                            the school said the answer was wrong (follow-up «no»)
import fs from "node:fs";
import path from "node:path";
import { cacheRoot } from "./lib.mjs";

export const STATIONS = ["read", "understand", "check", "answer", "send", "followup", "keep"];
const CASE_RE = /^[\w-]{1,80}$/;
const WORD = /[^A-Za-z0-9:._+/-]+/g; // one word: letters, digits and a little punctuation; anything else (spaces, Arabic) becomes "-"
const word = (v, n) => String(v ?? "").trim().replace(WORD, "-").replace(/-{2,}/g, "-").replace(/^-|-$/g, "").slice(0, n);

export const traceDir = (school) => path.join(cacheRoot(), school, "trace");
export const traceFile = (school, caseId) => path.join(traceDir(school), caseId + ".jsonl");

export function clean(line, now = Date.now) {
  const l = line || {};
  if (!STATIONS.includes(l.station)) return null;
  const out = { at: typeof l.at === "string" && !Number.isNaN(Date.parse(l.at)) ? new Date(l.at).toISOString() : new Date(now()).toISOString(), station: l.station, outcome: word(l.outcome, 40) || "ok" };
  if (Number.isFinite(l.ms)) out.ms = Math.max(0, Math.round(l.ms));
  if (l.model) out.model = word(l.model, 60);
  if (Number.isFinite(l.tokens)) out.tokens = Math.max(0, Math.round(l.tokens));
  if (l.reason) out.reason = word(l.reason, 60);
  return out;
}

export function append(school, caseId, line, { now = Date.now } = {}) {
  if (!CASE_RE.test(String(caseId || ""))) return null;
  const row = clean(line, now);
  if (!row) return null;
  const f = traceFile(school, caseId);
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  fs.appendFileSync(f, JSON.stringify(row) + "\n", { mode: 0o600 });
  return row;
}

export function read(school, caseId) {
  if (!CASE_RE.test(String(caseId || ""))) return [];
  try {
    return fs.readFileSync(traceFile(school, caseId), "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

const median = (a) => { const s = a.filter((v) => Number.isFinite(v)).sort((x, y) => x - y); if (!s.length) return null; const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

// since: ISO string, Date or ms; only cases with a line at or after it count (a case's whole trace is read).
export function rollup(school, { since = 0 } = {}) {
  const t0 = typeof since === "number" ? since : new Date(since).getTime() || 0;
  let files = [];
  try { files = fs.readdirSync(traceDir(school)).filter((f) => f.endsWith(".jsonl")); } catch { /* no trace yet */ }
  const r = { cases: 0, firstReplyMedianMin: null, autoShare: null, wrong: 0, unknown: 0, missingVideo: 0 };
  const firsts = []; let sent = 0, auto = 0;
  for (const f of files) {
    const lines = read(school, f.slice(0, -6)); // one parse per file
    if (!lines.some((l) => Date.parse(l.at) >= t0)) continue;
    r.cases++;
    const start = lines.map((l) => Date.parse(l.at)).filter(Number.isFinite).sort((a, b) => a - b)[0];
    const s = lines.find((l) => l.station === "send" && l.outcome === "sent");
    if (s) { sent++; if (s.reason === "auto") auto++; if (Number.isFinite(start)) firsts.push((Date.parse(s.at) - start) / 60000); }
    if (lines.some((l) => l.station === "keep" && l.outcome === "wrong")) r.wrong++;
    if (lines.some((l) => l.station === "understand" && l.outcome === "unknown")) r.unknown++;
    if (lines.some((l) => l.station === "answer" && l.outcome === "missing-video")) r.missingVideo++;
  }
  const m = median(firsts);
  r.firstReplyMedianMin = m == null ? null : Math.round(m * 10) / 10;
  r.autoShare = sent ? Math.round((auto / sent) * 100) / 100 : null;
  return r;
}
