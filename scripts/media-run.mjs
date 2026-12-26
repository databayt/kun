#!/usr/bin/env node

/**
 * media-run — the render supervisor: one pack, several seats (Gemini/Nano Banana, ChatGPT/GPT Image),
 * resumes by itself after a limit, fails over between seats, one JSON line per event.
 *
 * Usage:
 *   node scripts/media-run.mjs <pack-dir> [--seats gemini,chatgpt] [--only 06,07] [--force]
 *                              [--until HH:MM] [--once] [--dry-run] [--sweep] [--daemon]
 *
 *   --seats   the seats it may use, in order of preference (default: gemini,chatgpt); a job's `prefer` goes first
 *   --only    run exactly these job ids (even if their file exists), once each
 *   --force   run every job again, once each
 *   --until   stop at HH:MM today (tomorrow if already past); default: run until the pack is done
 *   --once    one pass: never wait for a limit to reset, never wait for a locked screen; exit instead
 *   --dry-run print the remaining jobs, the seat each would go to and the seat state; no browser, no writes
 *   --sweep   only recover orphaned downloads (below), then exit
 *   --daemon  write ~/Library/LaunchAgents/com.databayt.media-run.<pack>.plist and print the launchctl line (does not run it)
 *
 * State: ~/.claude/state/media-seats.json  { seat: { limitedUntil, lastOk, failStreak } }
 * Events: <pack>/runs.jsonl (same file gemini-web.mjs writes), with a `seat` field; <pack>/report.json and
 * <pack>/lessons.md when it finishes. Exit 0 = every job done · 1 = a job was given up · 2 = stopped early (--until, --once).
 *
 * Local only, a person's seats at a person's pace, one picture at a time; the browser is the vault Chrome's
 * hidden pages (quietPage) — never a tab in front of him.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';
import { quietPage } from './lib/vault-page.mjs';
import { allowedSeats } from './lib/brand-guard.mjs';
import { home, loadPack, log as packLog, print } from './lib/media-pack.mjs';
import { saveAs } from './lib/media-pack.mjs';
import seats from './media-seats/index.mjs';
import { CDP } from './media-seats/common.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = process.env.KUN_MEDIA_SEATS_STATE || path.join(os.homedir(), '.claude', 'state', 'media-seats.json');
const MIN_PX = 256;
const MIN_FREE_KB = 5 * 1024 * 1024;
const MIN_MEM_FREE_PCT = 10;
const RESET_PAD_MS = 3 * 60 * 1000;
const LOGIN_RETRY_MS = 30 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const a = { seats: Object.keys(seats), only: null, until: null, force: false, dry: false, once: false, sweep: false, daemon: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${k} needs a value`);
      return v;
    };
    if (k === '--seats') a.seats = value().split(',').map((s) => s.trim()).filter(Boolean);
    else if (k === '--only') a.only = value().split(',').map((s) => s.trim());
    else if (k === '--until') a.until = value();
    else if (k === '--force') a.force = true;
    else if (k === '--dry-run') a.dry = true;
    else if (k === '--once') a.once = true;
    else if (k === '--sweep') a.sweep = true;
    else if (k === '--daemon') a.daemon = true;
    else if (!k.startsWith('--') && !a.dir) a.dir = k;
    else throw new Error(`unknown argument ${k}`);
  }
  for (const s of a.seats) if (!seats[s]) throw new Error(`unknown seat "${s}" (have: ${Object.keys(seats).join(', ')})`);
  if (a.until && !/^\d{1,2}:\d{2}$/.test(a.until)) throw new Error('--until wants HH:MM');
  return a;
}

// ---- seat state ------------------------------------------------------------------------------------
const readState = () => {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
};
const writeState = (st) => {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE + '.tmp', JSON.stringify(st, null, 2));
  fs.renameSync(STATE_FILE + '.tmp', STATE_FILE);
};
const seatState = (st, id) => (st[id] ??= { limitedUntil: null, lastOk: null, failStreak: 0 });
const limitedNow = (st, id, now = Date.now()) => {
  const u = st[id]?.limitedUntil;
  return u && Date.parse(u) > now ? Date.parse(u) : 0;
};

// ---- files -----------------------------------------------------------------------------------------
function dims(file) {
  try {
    const o = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return { width: Number(o.match(/pixelWidth: (\d+)/)?.[1]), height: Number(o.match(/pixelHeight: (\d+)/)?.[1]) };
  } catch {
    return { width: 0, height: 0 };
  }
}
const valid = (file) => {
  if (!fs.existsSync(file)) return false;
  const d = dims(file);
  return d.width > MIN_PX && d.height > MIN_PX;
};

// ---- guards ----------------------------------------------------------------------------------------
const screenLocked = () => {
  try {
    return /"IOConsoleLocked" = Yes/.test(execFileSync('ioreg', ['-n', 'Root', '-d1'], { encoding: 'utf8' }));
  } catch {
    return false;
  }
};
const freeKb = () => {
  try {
    return Number(execFileSync('df', ['-k', '/'], { encoding: 'utf8' }).trim().split('\n').at(-1).split(/\s+/)[3]);
  } catch {
    return Infinity;
  }
};
const memFreePct = () => {
  try {
    const o = execFileSync('memory_pressure', { encoding: 'utf8', timeout: 20000 });
    const m = o.match(/free percentage:\s*(\d+)%/);
    return m ? Number(m[1]) : 100;
  } catch {
    return 100;
  }
};
// Which guard, if any, says wait right now.
function guard() {
  if (screenLocked()) return 'screen locked';
  const kb = freeKb();
  if (kb < MIN_FREE_KB) return 'disk low (under 5 GB free)';
  const mem = memFreePct();
  if (mem < MIN_MEM_FREE_PCT) return `memory low (under ${MIN_MEM_FREE_PCT}% free)`;
  return null;
}

// ---- main ------------------------------------------------------------------------------------------
let a;
try {
  a = parseArgs(process.argv.slice(2));
  if (!a.dir) throw new Error('usage: node scripts/media-run.mjs <pack-dir> [--seats gemini,chatgpt] [--only 01,02] [--until HH:MM] [--once] [--dry-run] [--daemon]');
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const dir = path.resolve(home(a.dir));
try {
  // the project's brand kit may close a seat: it is left out here, so no job can fail over to it
  a.seats = allowedSeats(a.seats, [dir, process.cwd()]);
} catch (e) {
  print({ status: 'refused', error: e.message });
  process.exit(1);
}
const pack = loadPack(dir);
const dest = (job) => path.resolve(dir, home(job.save));
const parts = dir.split(path.sep).filter(Boolean);
const slug = (path.basename(dir) === 'pack' ? parts.slice(-3, -1) : parts.slice(-2)).join('-');

if (a.daemon) {
  const label = `com.databayt.media-run.${slug.replace(/[^A-Za-z0-9._-]/g, '-')}`;
  const tpl = fs.readFileSync(path.join(HERE, 'media-seats', 'launchd', 'com.databayt.media-run.plist.template'), 'utf8');
  const passthrough = [
    '--seats', a.seats.join(','),
    ...(a.only ? ['--only', a.only.join(',')] : []),
    ...(a.until ? ['--until', a.until] : []),
    ...(a.force ? ['--force'] : []),
    ...(a.once ? ['--once'] : []),
  ];
  const jobRun = path.join(os.homedir(), '.claude', 'bin', 'job-run.sh');
  const args = [];
  if (fs.existsSync(jobRun)) args.push(jobRun, `media-run-${slug}`, '--');
  args.push(fs.existsSync('/opt/homebrew/bin/node') ? '/opt/homebrew/bin/node' : process.execPath, path.join(HERE, 'media-run.mjs'), dir, ...passthrough);
  const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const plist = tpl
    .replaceAll('{{LABEL}}', xml(label))
    .replaceAll('{{ARGS}}', args.map((x) => `    <string>${xml(x)}</string>`).join('\n'))
    .replaceAll('{{LOG}}', xml(path.join(dir, 'media-run.log')))
    .replaceAll('{{WORKDIR}}', xml(path.resolve(HERE, '..')))
    .replaceAll('{{HOME}}', xml(os.homedir()))
    .replaceAll('{{PATH}}', xml(`${path.dirname(process.execPath)}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin`));
  const file = path.join(os.homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, plist);
  print({ status: 'daemon', plist: file, ledger: fs.existsSync(jobRun) ? `job-run.sh media-run-${slug}` : 'none (job-run.sh missing)' });
  console.log(`launchctl bootstrap gui/$(id -u) ${file}`);
  console.log(`# stop: launchctl bootout gui/$(id -u)/${label}`);
  process.exit(0);
}

// until: HH:MM today, or tomorrow if that has passed
let untilMs = null;
if (a.until) {
  const [h, m] = a.until.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  if (d <= new Date()) d.setDate(d.getDate() + 1);
  untilMs = d.getTime();
}
const pastUntil = () => untilMs && Date.now() >= untilMs;

const events = [];
function emit(r) {
  const row = { ...r };
  print(row);
  packLog(dir, row);
  events.push({ at: new Date().toISOString(), ...row });
}

// ---- orphan sweep: a download Chrome wrote to ~/Downloads while Playwright's copy was gone (ENOENT) -----
function runsRows() {
  const f = path.join(dir, 'runs.jsonl');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
}
function sweep({ dry = false } = {}) {
  const rows = runsRows();
  const downloads = path.join(os.homedir(), 'Downloads');
  const last = new Map();
  for (const r of rows) if (r.id) last.set(r.id, r);
  let n = 0;
  for (const [id, r] of last) {
    if (r.status !== 'failed' || !r.error) continue;
    const name = r.error.match(/Gemini_Generated_Image_[A-Za-z0-9_]+\.jpe?g/)?.[0];
    if (!name) continue;
    const job = pack.jobs.find((j) => j.id === id);
    if (!job || valid(dest(job))) continue;
    const src = path.join(downloads, name);
    if (!fs.existsSync(src)) continue;
    const failedAt = Date.parse(r.at);
    const mt = fs.statSync(src).mtimeMs;
    if (failedAt && (mt < failedAt - 10 * 60000 || mt > failedAt + 10 * 60000)) continue; // someone else's file of the same name pattern
    if (dry) {
      print({ id, status: 'would-recover', seat: 'gemini', from: src, to: dest(job) });
      n++;
      continue;
    }
    try {
      const size = saveAs(src, dest(job));
      if (size.width > MIN_PX && size.height > MIN_PX) {
        emit({ id, status: 'ok', seat: 'gemini', recovered: true, file: dest(job), ...size, from: src });
        n++;
      } else {
        fs.rmSync(dest(job), { force: true });
      }
    } catch {
      /* leave it to the next sweep */
    }
  }
  return n;
}

if (a.sweep) {
  const n = sweep({ dry: a.dry });
  print({ status: 'swept', recovered: n });
  process.exit(0);
}

// ---- which jobs remain, which seat takes one ----------------------------------------------------------
const handled = new Set(); // ids finished or given up in this run
const gaveUp = new Map(); // id -> error
const excluded = new Map(); // id -> Set of seats that failed it
const wantRerun = (job) => a.force || (a.only && a.only.includes(job.id));
const inScope = (job) => !a.only || a.only.includes(job.id);
const remaining = () => pack.jobs.filter((j) => inScope(j) && !handled.has(j.id) && (wantRerun(j) || !valid(dest(j))));
// the first job whose attached files exist (a later job may attach an earlier job's save)
function nextJob() {
  const pending = remaining();
  const made = new Set(pending.map((j) => path.resolve(dir, home(j.save))));
  for (const j of pending) {
    const missing = j.attach.map((f) => path.resolve(dir, home(f))).filter((f) => !fs.existsSync(f));
    if (missing.length && missing.every((f) => made.has(f) && f !== path.resolve(dir, home(j.save)))) continue; // waits on an earlier job
    return j; // ready — or truly missing files, which the loop reports and gives up
  }
  return null;
}
const seatOrder = (job) => [...new Set([job.prefer, ...a.seats].filter((s) => s && a.seats.includes(s)))].filter((s) => seats[s].kinds.includes(job.kind || 'image'));

if (a.dry) {
  const st = readState();
  const rows = remaining();
  const now = Date.now();
  for (const id of a.seats) print({ seat: id, ...seatState(st, id), limited: !!limitedNow(st, id, now) });
  for (const job of rows) {
    const order = seatOrder(job);
    const pick = order.find((s) => !limitedNow(st, s, now) && !excluded.get(job.id)?.has(s));
    const waitUntil = order.map((s) => limitedNow(st, s, now)).filter(Boolean).sort()[0];
    print({ id: job.id, title: job.title, kind: job.kind, prefer: job.prefer, save: job.save, order, seat: pick ?? null, ...(pick ? {} : { waitsUntil: waitUntil ? new Date(waitUntil).toISOString() : null }) });
  }
  const orphans = sweep({ dry: true });
  print({ status: 'dry-run', remaining: rows.length, total: pack.jobs.length, seats: a.seats, orphansRecoverable: orphans });
  process.exit(0);
}

// ---- the loop -----------------------------------------------------------------------------------------
const perSeat = Object.fromEntries(a.seats.map((s) => [s, { ok: 0, failed: 0, limited: 0 }]));
const lessons = [];
const lesson = (t) => lessons.push(t);
let browser = null;
const waitedFor = new Set();
// log a wait once per reason, then sleep; false when the run should stop instead (--once, --until)
async function hold(reason, ms) {
  if (a.once) return false;
  if (!waitedFor.has(reason)) {
    waitedFor.add(reason);
    emit({ status: 'waiting', reason, ...(ms > 60000 ? { until: new Date(Date.now() + ms).toISOString() } : {}) });
  }
  if (untilMs && Date.now() + ms > untilMs) {
    await sleep(Math.max(0, untilMs - Date.now()));
    return false;
  }
  await sleep(ms);
  return true;
}
async function connect() {
  if (browser?.isConnected()) return browser;
  try {
    browser = await chromium.connectOverCDP(CDP, { timeout: 10000 });
    return browser;
  } catch {
    return null;
  }
}

sweep();
let stoppedEarly = false;
while (true) {
  if (pastUntil()) {
    stoppedEarly = true;
    break;
  }
  const job = nextJob();
  if (!job) break;

  const why = guard();
  if (why) {
    if (!(await hold(why, 60000))) {
      stoppedEarly = true;
      break;
    }
    continue;
  }
  sweep();
  if (!remaining().includes(job)) continue; // the sweep recovered it

  const st = readState();
  const order = seatOrder(job);
  const free = order.filter((s) => !excluded.get(job.id)?.has(s));
  if (!free.length) {
    const error = [...(excluded.get(job.id) ?? [])].length ? `failed on ${[...excluded.get(job.id)].join(', ')}` : 'no seat makes this kind of job';
    handled.add(job.id);
    gaveUp.set(job.id, job.lastError || error);
    emit({ id: job.id, status: 'gave-up', error: job.lastError || error });
    continue;
  }
  const now = Date.now();
  const seat = free.find((s) => !limitedNow(st, s, now));
  if (!seat) {
    const until = Math.min(...free.map((s) => limitedNow(st, s, now)));
    const ms = until - now + RESET_PAD_MS;
    if (!(await hold(`all seats limited until ${new Date(until).toISOString()}`, ms))) {
      stoppedEarly = true;
      break;
    }
    continue;
  }

  const missing = job.attach.map((f) => path.resolve(dir, home(f))).filter((f) => !fs.existsSync(f));
  if (missing.length) {
    const error = `missing ${missing.map((f) => path.basename(f)).join(', ')}`;
    handled.add(job.id);
    gaveUp.set(job.id, error);
    emit({ id: job.id, status: 'failed', seat, error });
    continue;
  }

  waitedFor.clear(); // a seat is free and the Mac is ready: the next wait logs again
  const b = await connect();
  if (!b) {
    if (!(await hold('no vault Chrome on ' + CDP + ' (bash ~/.claude/bin/chrome-debug.sh)', 60000))) {
      stoppedEarly = true;
      break;
    }
    continue;
  }
  const page = await quietPage(b, { width: 1440, height: 900 });
  let r;
  try {
    r = await seats[seat].run(page, job, { dir });
  } catch (e) {
    r = { id: job.id, status: 'failed', error: String(e.message).split('\n')[0] };
  } finally {
    await page.close().catch(() => {});
  }

  const ss = seatState(st, seat);
  if (r.status === 'ok') {
    const d = valid(r.file || dest(job)) ? dims(r.file || dest(job)) : null;
    if (!d) {
      r = { ...r, status: 'failed', error: `saved file is missing or under ${MIN_PX}px` };
    }
  }
  if (r.status === 'ok') {
    ss.lastOk = new Date().toISOString();
    ss.failStreak = 0;
    ss.limitedUntil = null;
    delete ss.needsLogin;
    writeState(st);
    perSeat[seat].ok++;
    handled.add(job.id);
    emit({ ...r, seat });
  } else if (r.status === 'limited') {
    ss.limitedUntil = r.resetsAt || new Date(Date.now() + 75 * 60000).toISOString();
    writeState(st);
    perSeat[seat].limited++;
    lesson(`${seat} hit its limit on job ${job.id}: "${(r.error || '').slice(0, 120)}" — resets ${ss.limitedUntil}`);
    emit({ ...r, seat, status: 'limited' });
  } else if (r.error === 'needs login') {
    ss.limitedUntil = new Date(Date.now() + LOGIN_RETRY_MS).toISOString();
    ss.needsLogin = true;
    writeState(st);
    lesson(`${seat} needs a login in the vault Chrome (retry after ${ss.limitedUntil})`);
    // this job moves on (or gives up) instead of parking the whole pack behind a login nobody is there to do
    if (!excluded.has(job.id)) excluded.set(job.id, new Set());
    excluded.get(job.id).add(seat);
    job.lastError = `${seat} needs login`;
    emit({ ...r, seat });
  } else {
    ss.failStreak = (ss.failStreak || 0) + 1;
    writeState(st);
    perSeat[seat].failed++;
    job.lastError = r.error;
    if (/^no image came back/.test(r.error || '')) lesson(`${seat} answered job ${job.id} in words only: "${(r.error || '').replace(/^no image came back;?\s*/, '').slice(0, 120)}"`);
    else lesson(`${seat} failed job ${job.id}: ${(r.error || '').slice(0, 140)}`);
    if (!excluded.has(job.id)) excluded.set(job.id, new Set());
    excluded.get(job.id).add(seat);
    emit({ ...r, seat });
  }
}

// ---- finish -------------------------------------------------------------------------------------------
const doneIds = pack.jobs.filter((j) => valid(dest(j))).map((j) => j.id);
const left = pack.jobs.filter((j) => inScope(j) && !valid(dest(j)) && !gaveUp.has(j.id)).map((j) => j.id);
const recovered = events.filter((e) => e.recovered).map((e) => e.id);
if (recovered.length) lesson(`recovered ${recovered.length} download(s) from ~/Downloads after Playwright lost its copy (ENOENT): ${recovered.join(', ')}`);
const report = {
  finishedAt: new Date().toISOString(),
  done: doneIds,
  gaveUp: [...gaveUp].map(([id, error]) => ({ id, error })),
  remaining: left,
  stoppedEarly,
  perSeat,
  seatState: readState(),
};
fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
if (lessons.length) {
  const day = new Date().toISOString().slice(0, 10);
  const f = path.join(dir, 'lessons.md');
  if (!fs.existsSync(f)) fs.writeFileSync(f, '# Lessons\n\n');
  fs.appendFileSync(f, [...new Set(lessons)].map((l) => `- ${day} — ${l}\n`).join(''));
}
print({ status: 'finished', done: doneIds.length, total: pack.jobs.length, gaveUp: gaveUp.size, remaining: left.length, perSeat });
process.exit(gaveUp.size ? 1 : left.length ? 2 : 0);
