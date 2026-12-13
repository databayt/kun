#!/usr/bin/env node
// Summarises ~/.kun/machine/voice-metrics.jsonl (one line per live-voice session, written by the Kun app) into the
// table row the docs track: content/docs/voice.mdx → "Live voice: numbers". Usage: node scripts/voice-metrics.mjs [file]
import fs from 'fs';
import os from 'os';
import path from 'path';

const file = process.argv[2] || path.join(os.homedir(), '.kun/machine/voice-metrics.jsonl');
const rows = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
const real = rows.filter((r) => !r.probe);
const ok = real.filter((r) => r.ok);
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const sec = (ms) => (ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`);
const reasons = {};
for (const r of real.filter((r) => !r.ok)) reasons[r.reason || 'other'] = (reasons[r.reason || 'other'] || 0) + 1;
const out = {
  sessions: real.length,
  ok: ok.length,
  success_rate: real.length ? `${Math.round((100 * ok.length) / real.length)}%` : '—',
  press_to_briefed_median: sec(median(ok.map((r) => r.briefed_ms))),
  press_to_live_median: sec(median(ok.map((r) => r.live_ms))),
  brief_bytes_median: median(ok.map((r) => r.brief_bytes)),
  failures: reasons,
  limit_hits: reasons.limit || 0,
};
console.log(JSON.stringify(out, null, 2));
