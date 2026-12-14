#!/usr/bin/env node
// jobs.mjs contract v1
// jobs.mjs — the one catalog of every scheduled job databayt runs, plus run / pause / resume / log.
//
//   node jobs.mjs list [--json|--md] [--gh]   every job: launchd, Hermes, GitHub workflows, Cloudflare crons
//   node jobs.mjs run <key> [--dry-run] [--json]
//   node jobs.mjs pause <key> [--dry-run] [--json]
//   node jobs.mjs resume <key> [--dry-run] [--json]
//   node jobs.mjs log <key> [--lines N] [--json]
//   node jobs.mjs reschedule <key> <HH:MM | weekday HH:MM> [--apply] [--dry-run] [--json]
//       rewrites StartCalendarInterval in ~/Library/LaunchAgents/<label>.plist and in the repo source plist
//       (scripts/**/launchd/<label>.plist) and prints the launchctl bootout/bootstrap it would run; --apply runs them.
//       --dry-run writes nothing. A launchd row's JSON carries `time` (HH:MM, or null when it is not one daily slot).
//   node jobs.mjs mode <key> auto | time HH:MM | every <N> [--apply] [--dry-run] [--json]
//       how a job decides when to run. A job whose engine.json entry lists `modes` (sub-tick) keeps its schedule in
//       engine.json and a per-machine override ~/.claude/state/<key>/config.json ({schedule:{mode,at,every_hours}}):
//       `mode` writes that file, no plist change. Any other launchd job: `time HH:MM` = reschedule; `every N` rewrites
//       the plist to StartInterval N*3600 (drops StartCalendarInterval) like reschedule; `auto` is refused.
//       list --json rows add: modes (array|absent), mode (auto|time|interval|null), at (HH:MM|null), every (hours|null),
//       waiting (why the job is holding, or null), lastRun (ISO|null).
//   node jobs.mjs version                      JOBS_VERSION (the Machine app sniffs it)
//
// It judges nothing: health comes from runs.sh --json (the judge) and supervise.json (cloud rows,
// open job-health issues). `list` stays under 10 s: gh is only called with --gh (cached 5 min).
// Row shape (JSON array element): { key, platform: launchd|hermes|gh|cf, repo, owner, schedule, cron,
//   next, purpose, state: ok|warn|red|stale|paused|running|unknown, why, needs_human, last_ok, issue,
//   label, logs, paused, actions: [run|pause|resume|log] }
// Keys are the ones runs.sh and the supervisor use: `domains`, `hermes:<name>`, `gh:databayt/<repo>/<file>`,
// `cf:<worker><route>`. Pausing records ~/.claude/state/jobs-paused.json; runs.sh then reports `paused`
// and the supervisor leaves the job alone.
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, globSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { mergeSchedule, configFile, statusFile } from './job-schedule.mjs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { calendarMatcher, cronMatcher, nextFire } from './supervise.mjs';

export const JOBS_VERSION = '1';
export const CORE = new Set(['supervisor', 'ai.hermes.gateway']); // pausing these would blind or stop the engine
const REPOS = ['kun', 'hogwarts', 'mkan', 'codebase', 'food', 'seek'];
const CF_REPOS = ['kun', 'hogwarts', 'mkan', 'seek', 'food'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// ~/.local/bin holds hermes; without it run/pause on a Hermes job spawned ENOENT.
const PATH = `${join(homedir(), '.local', 'bin')}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`;

// ── paths (injectable: JOBS_HOME) ──────────────────────────────────────────────────────────────
export function makeCtx(env = process.env) {
  const home = env.JOBS_HOME ?? homedir();
  return {
    home,
    kun: env.KUN_DIR ?? join(home, 'kun'),
    la: join(home, 'Library', 'LaunchAgents'),
    hermes: join(home, '.hermes', 'cron', 'jobs.json'),
    hermesOut: join(home, '.hermes', 'cron', 'output'),
    runsDir: join(home, '.claude', 'state', 'runs'),
    sup: env.SUPERVISE_STATE ?? join(home, '.claude', 'state', 'supervise.json'),
    paused: env.JOBS_PAUSED_FILE ?? join(home, '.claude', 'state', 'jobs-paused.json'),
    cache: join(home, '.claude', 'state', 'jobs-issues-cache.json'),
    runsSh: join(home, '.claude', 'scripts', 'runs.sh'),
    uid: process.getuid?.() ?? 501,
  };
}

// ── small helpers ──────────────────────────────────────────────────────────────────────────────
const readJson = (p, d) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return d;
  }
};
export function writeJsonAtomic(p, v) {
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(`${p}.tmp`, JSON.stringify(v, null, 1));
  renameSync(`${p}.tmp`, p);
}
const iso = (ms) => (ms ? new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z') : null);
const safe = (job) => job.replace(/[^A-Za-z0-9._-]/g, '_');
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (h, m) => `${pad(h)}:${pad(m ?? 0)}`;
const sh = (cmd, argv, opts = {}) => {
  try {
    return { ok: true, out: execFileSync(cmd, argv, { encoding: 'utf8', timeout: 60_000, env: { ...process.env, PATH }, stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim() };
  } catch (e) {
    return { ok: false, out: `${e.stdout ?? ''}`.trim(), err: `${e.stderr ?? e.message ?? ''}`.trim().slice(0, 400), code: e.status };
  }
};

// ── schedule humanizing ────────────────────────────────────────────────────────────────────────
export function humanInterval(sec) {
  const s = Number(sec);
  if (s < 3600 && s % 60 === 0) return `every ${s / 60} min`;
  if (s % 3600 === 0) return s === 3600 ? 'hourly' : `every ${s / 3600} h`;
  if (s % 60 === 0) return `every ${s / 60} min`;
  return `every ${s} s`;
}

export function humanCalendar(entries) {
  const list = Array.isArray(entries) ? entries : [entries];
  const one = (e) => {
    const time = e.Hour === undefined ? null : hhmm(e.Hour, e.Minute);
    if (e.Weekday !== undefined) return `${DOW[e.Weekday % 7]} ${time ?? 'every hour'}`;
    if (e.Day !== undefined) return `monthly day ${e.Day} ${time ?? ''}`.trim();
    if (time) return `daily ${time}`;
    return e.Minute !== undefined ? `hourly :${pad(e.Minute)}` : 'every minute';
  };
  const parts = list.map(one);
  if (parts.length > 1 && parts.every((p) => p.startsWith('daily '))) return `daily ${parts.map((p) => p.slice(6)).join(', ')}`;
  return parts.join(', ');
}

const DAYS = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };
/** Day names to numbers ("0 6-13 * * SUN-THU" → "... 0-4"); the slot math only reads digits. */
export function normCron(expr) {
  const f = String(expr).trim().split(/\s+/);
  if (f.length === 5) f[4] = f[4].replace(/[A-Za-z]{3}/g, (d) => (DAYS[d.toUpperCase()] ?? d));
  return f.join(' ');
}

export function humanCron(expr, utc = false) {
  const n = normCron(expr);
  const f = n.split(/\s+/);
  if (f.length !== 5) return `cron ${expr}`;
  const [m, h, dom, mon, dow] = f;
  const num = (v) => /^\d+$/.test(v);
  const z = utc ? ' UTC' : '';
  if (dom === '*' && mon === '*' && dow === '*') {
    if (m === '*' && h === '*') return 'every minute';
    let r = /^\*\/(\d+)$/.exec(m);
    if (r && h === '*') return `every ${r[1]} min`;
    r = /^\*\/(\d+)$/.exec(h);
    if (r && m === '0') return Number(r[1]) === 1 ? 'hourly' : `every ${r[1]} h`;
    if (num(m) && h === '*') return `hourly :${pad(m)}`;
    if (num(m) && num(h)) return `daily ${hhmm(h, m)}${z}`;
  }
  if (dom === '*' && mon === '*' && num(m) && num(h)) {
    const r = /^(\d)(?:-(\d))?$/.exec(dow);
    if (r) return `${DOW[Number(r[1]) % 7]}${r[2] ? `-${DOW[Number(r[2]) % 7]}` : ''} ${hhmm(h, m)}${z}`;
  }
  if (num(m) && num(h) && num(dom) && mon === '*' && dow === '*') return `monthly day ${dom} ${hhmm(h, m)}${z}`;
  return `cron ${expr}${z}`;
}

export const cronNext = (expr, utc, now) => nextFire(cronMatcher(normCron(expr), utc), now, 62);

// ── parsers (pure) ─────────────────────────────────────────────────────────────────────────────
/** A plist already converted to JSON → the fields the catalog needs. */
export function parsePlist(p) {
  const args = p.ProgramArguments ?? [];
  const i = args.findIndex((a) => a.endsWith('job-run.sh'));
  const wrapped = i >= 0 && args[i + 1] && args[i + 1] !== '--' ? args[i + 1] : null;
  return {
    label: p.Label,
    wrapped,
    interval: p.StartInterval ?? null,
    calendar: p.StartCalendarInterval ?? null,
    keepAlive: !!p.KeepAlive,
    runAtLoad: !!p.RunAtLoad,
    args,
    out: p.StandardOutPath ?? null,
    err: p.StandardErrorPath ?? null,
  };
}

/** The one HH:MM a StartCalendarInterval fires at, or null (no calendar, several different times, or hourly). */
export function timeOf(calendar) {
  if (!calendar) return null;
  const list = Array.isArray(calendar) ? calendar : [calendar];
  const times = new Set(list.map((e) => (e && e.Hour !== undefined ? hhmm(e.Hour, e.Minute) : null)));
  return times.size === 1 && !times.has(null) ? [...times][0] : null;
}

// ── reschedule (pure parts) ────────────────────────────────────────────────────────────────────
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** ["08:00"] or ["mon","08:00"] / ["Monday","8:30"] → { hour, minute, weekday|null } or { error }. */
export function parseSchedule(args) {
  const a = (args ?? []).map((x) => String(x).trim()).filter(Boolean);
  if (a.length < 1 || a.length > 2) return { error: 'usage: reschedule <key> <HH:MM | weekday HH:MM>' };
  let weekday = null;
  if (a.length === 2) {
    const w = a[0].toLowerCase();
    const i = /^[0-7]$/.test(w) ? Number(w) % 7 : WEEKDAYS.findIndex((d) => d === w || (w.length >= 3 && d.startsWith(w)));
    if (i < 0) return { error: `"${a[0]}" is not a weekday (sun..sat)` };
    weekday = i;
  }
  const m = /^(\d{1,2}):(\d{2})$/.exec(a[a.length - 1]);
  if (!m) return { error: `"${a[a.length - 1]}" is not a time (HH:MM, 24 h)` };
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return { error: `${a[a.length - 1]} is not a valid time` };
  return { hour, minute, weekday };
}
/** plist XML → XML with StartCalendarInterval replaced by one dict. Pure. { xml, replaced, error }. */
export function rewriteCalendar(xml, spec) {
  const re = /([ \t]*)<key>StartCalendarInterval<\/key>(\s*)(<dict>[\s\S]*?<\/dict>|<array>[\s\S]*?<\/array>)/;
  const m = re.exec(xml);
  if (!m) return { error: 'the plist has no StartCalendarInterval (it runs on an interval or at load)' };
  const ind = m[1];
  const nl = m[2].includes('\n') ? m[2] : '\n' + ind;
  const entries = (m[3].match(/<dict>/g) ?? []).length;
  const t = '\t';
  const lines = [`${ind}${t}<key>Hour</key>`, `${ind}${t}<integer>${spec.hour}</integer>`, `${ind}${t}<key>Minute</key>`, `${ind}${t}<integer>${spec.minute}</integer>`];
  if (spec.weekday != null) lines.push(`${ind}${t}<key>Weekday</key>`, `${ind}${t}<integer>${spec.weekday}</integer>`);
  const dict = `<dict>\n${lines.join('\n')}\n${ind}</dict>`;
  return { xml: xml.replace(re, `${ind}<key>StartCalendarInterval</key>${nl}${dict}`), replaced: entries };
}
/** The scheduling fields of a launchd row: a `modes` job reads its merged schedule + status.json; any other job reads its plist + ledger. */
export function modeFields(key, e, pl, st, ledger) {
  const timeAt = timeOf(pl.calendar);
  if (Array.isArray(e?.modes) && e.modes.length) {
    const sch = mergeSchedule(e.schedule, st?.override?.schedule);
    const status = st?.status ?? {};
    return { modes: e.modes, mode: sch.mode, at: sch.at ?? null, every: Number(sch.every_hours) || null, waiting: status.go === false && status.why ? status.why : null, lastRun: status.lastRun ?? null };
  }
  return { mode: timeAt ? 'time' : pl.interval ? 'interval' : null, at: timeAt, every: pl.interval ? Math.round((pl.interval / 3600) * 100) / 100 : null, waiting: null, lastRun: ledger?.ts ?? null };
}

// ── mode (pure parts) ─────────────────────────────────────────────────────────────────────────
/** ["auto"] | ["time","08:00"] | ["every","4"] → { mode, at?, every_hours? } or { error }. */
export function parseMode(args) {
  const a = (args ?? []).map((x) => String(x).trim()).filter(Boolean);
  const usage = 'usage: mode <key> auto | time HH:MM | every <N hours>';
  if (a[0] === 'auto' && a.length === 1) return { mode: 'auto' };
  if (a[0] === 'time' && a.length === 2) {
    const t = parseSchedule([a[1]]);
    return t.error ? { error: t.error } : { mode: 'time', at: hhmm(t.hour, t.minute), spec: t };
  }
  if (a[0] === 'every' && a.length === 2) {
    const n = Number(a[1]);
    return Number.isFinite(n) && n > 0 && n <= 168 ? { mode: 'interval', every_hours: n } : { error: `"${a[1]}" is not a number of hours (0 < N <= 168)` };
  }
  return { error: usage };
}
/** The override file's next content: the old file with schedule.mode (+ at / every_hours) replaced. Pure. */
export function nextOverride(old, m) {
  const sch = { ...(old?.schedule ?? {}), mode: m.mode };
  if (m.at) sch.at = m.at;
  if (m.every_hours) sch.every_hours = m.every_hours;
  return { ...(old ?? {}), schedule: sch };
}
/** plist XML → XML with StartCalendarInterval removed and StartInterval = seconds. Pure. { xml, replaced, error }. */
export function rewriteInterval(xml, seconds) {
  const cal = /[ \t]*<key>StartCalendarInterval<\/key>\s*(?:<dict>[\s\S]*?<\/dict>|<array>[\s\S]*?<\/array>)[ \t]*\n?/;
  const had = cal.test(xml);
  let out = xml.replace(cal, '');
  const si = /(<key>StartInterval<\/key>\s*)<integer>\d+<\/integer>/;
  if (si.test(out)) out = out.replace(si, `$1<integer>${seconds}</integer>`);
  else {
    const i = out.lastIndexOf('</dict>');
    if (i < 0) return { error: 'the plist has no closing </dict>' };
    out = `${out.slice(0, i)}\t<key>StartInterval</key>\n\t<integer>${seconds}</integer>\n${out.slice(i)}`;
  }
  return { xml: out, replaced: had ? 1 : 0 };
}
/** Like rewriteCalendar, but a plist that runs on StartInterval gets the calendar instead (StartInterval removed). Pure. */
export function rewriteToCalendar(xml, spec) {
  const r = rewriteCalendar(xml, spec);
  if (!r.error) return r;
  const stripped = xml.replace(/[ \t]*<key>StartInterval<\/key>\s*<integer>\d+<\/integer>[ \t]*\n?/, '');
  const i = stripped.lastIndexOf('</dict>');
  if (i < 0) return { error: 'the plist has no closing </dict>' };
  const body = [`\t<key>StartCalendarInterval</key>`, `\t<dict>`, `\t\t<key>Hour</key>`, `\t\t<integer>${spec.hour}</integer>`, `\t\t<key>Minute</key>`, `\t\t<integer>${spec.minute}</integer>`, ...(spec.weekday != null ? [`\t\t<key>Weekday</key>`, `\t\t<integer>${spec.weekday}</integer>`] : []), `\t</dict>`].join('\n');
  return { xml: `${stripped.slice(0, i)}${body}\n${stripped.slice(i)}`, replaced: 0 };
}
/** The plist files a reschedule touches: the live LaunchAgent plus the repo source(s). */
export function reschedulePaths(ctx, label, glob = globSync) {
  const live = join(ctx.la, `${label}.plist`);
  let src = [];
  try {
    src = glob(`scripts/**/launchd/${label}.plist`, { cwd: ctx.kun }).map((f) => join(ctx.kun, f));
  } catch {
    src = [];
  }
  return [live, ...src];
}
/** The launchctl commands that reload one job: [{cmd, argv}]. */
export const reloadCommands = (label, plist, uid) => [{ cmd: 'launchctl', argv: ['bootout', `gui/${uid}/${label}`] }, { cmd: 'launchctl', argv: ['bootstrap', `gui/${uid}`, plist] }];

/** label → key. engine.json's label wins; then the job-run.sh argv; then the label without its prefix. */
export function keyForPlist(pl, labelToKey) {
  if (labelToKey[pl.label]) return labelToKey[pl.label];
  if (pl.wrapped) return pl.wrapped;
  return pl.label.replace(/^com\.databayt\./, '');
}

/** A workflow file's text → its name and its schedule crons (comments ignored). */
export function parseWorkflow(text) {
  const lines = text.split('\n');
  const name = (/^name:\s*["']?(.+?)["']?\s*$/m.exec(text) ?? [])[1] ?? '';
  const crons = [];
  for (const l of lines) {
    if (/^\s*#/.test(l)) continue;
    const m = /^\s*-\s*cron:\s*["']?([^"'#\n]+?)["']?\s*(?:#.*)?$/.exec(l);
    if (m) crons.push(m[1].trim());
  }
  return { name, crons };
}

/** wrangler.jsonc text → its worker name and triggers.crons. */
export function parseWrangler(text) {
  const clean = text.replace(/^\s*\/\/.*$/gm, '');
  const name = (/"name"\s*:\s*"([^"]+)"/.exec(clean) ?? [])[1] ?? null;
  const m = /"triggers"\s*:\s*\{[^}]*?"crons"\s*:\s*\[([^\]]*)\]/s.exec(clean);
  const crons = m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
  return { name, crons };
}

const prettyRoute = (path) => {
  const w = path.split('/').filter((x) => x && x !== 'cron' && x !== 'api').pop() ?? path;
  const s = w.replace(/[-_]+/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Built-in one-liners for the jobs that have no `purpose` in engine.json (engine.json wins). */
export const PURPOSES = {
  jobs: 'Income loop: opportunities for Abdout and Databayt',
  funnel: 'Funnel loop: qualify, nurture and follow up replied leads',
  textbook: 'Textbook PDF to Markdown conversion loop',
  disk: 'Hourly disk guard: prunes by free-space tier, lists repos at risk',
  maintain: 'Daily engine maintenance and health digest',
  'social-drafts': 'Drains the social draft queue',
  'social-nudge': 'Daily nudge about social drafts waiting for review',
  'social-seed': 'Weekly seeding of social drafts',
  'social-digest': 'Weekly social digest',
  domains: 'Weekly domain and mail health probe',
  'twenty-backup': 'Backup of the Twenty CRM',
  'mkan-crm-hygiene': 'mkan CRM hygiene pass',
  'mkan-crm-sync-up': 'mkan CRM sync-up, hourly',
  'mkan-home-sweep': 'mkan home intake sweep',
  'mkan-monetize-snapshot': 'mkan monetize snapshot, hourly',
  'mkan-master-sweep': 'mkan mastering queue sweep',
  'mkan-mastering-reconcile': 'mkan mastering reconcile',
  'mkan-mastering-webhook': 'mkan mastering webhook server',
  'support:ingest': 'Support desk ingest from school WhatsApp groups',
  'team-loop': 'Team WhatsApp group loop: read, file tasks, answer tags',
  'team-digest': 'Team group digest at 18:00 Sudan time',
  aware: 'Refreshes the live state in aware.md',
  'sales-daily': 'Sales department daily loop',
  'sales-weekly': 'Sales department weekly loop',
  'sales-funding': 'Sales: draws the sponsor and funding proposal, sends nothing',
  'sales-businesses': 'Sales: drafts Databayt\'s business first touches, sends nothing',
  'sales-hosts': 'Sales: drafts Mkan host first touches, sends nothing',
  'sales-sync': 'Sales: pushes state, applies approvals and teammates\' job requests',
  'captain-weekly': 'Captain weekly plan',
  'chrome-vault': 'Session-vault Chrome on :9222',
  'remote-control': 'Remote-control server for devices',
  presence: 'Presence loop that holds the Mac awake as a server',
  supervisor: 'Job supervisor: re-fires, heals and escalates (core)',
  'ai.hermes.gateway': 'Hermes gateway: runs every Hermes cron (core)',
  omniroute: 'OmniRoute model router on :20128',
  'twenty-tunnel': 'SSH tunnel to the Twenty CRM on Hetzner (:3100)',
  'tiktok-chrome': 'Headless Chrome for the TikTok jobs on :9223',
  'video-gates': 'Video: films waiting on a human gate, oldest first',
  'video-ready': 'Video: readiness of the tools, browsers and disk',
  'video-cdn': 'Video: shipped films and tutorial clips answer on the CDN',
  'video-prune': 'Video: lists local video files safe to delete (deletes only on a confirm)',
  'dispatch-runner': 'Runs queued dispatch tasks',
  'brain-sync': 'Syncs the company brain for the Machine app',
  'knowledge-sync': 'Syncs the knowledge base',
};

// ── the catalog (pure: every input is passed in) ───────────────────────────────────────────────
/**
 * inputs: { engine, plists:[{json, file}], hermes:[...], hermesLogs:{id:path}, runsRows:[...], sup, paused,
 *           workflows:[{repo,file,name,crons}], wranglers:[{repo,name,crons}], cronMaps:{repo:{schedules}},
 *           launchctl:{label:{pid,exit}}, disabled:Set, logs:{key:[paths]}, ledger:{key:{last_ok,status,ts}},
 *           issues:{key:url} }
 */
export function buildCatalog(inp, now = Date.now()) {
  const jobs = inp.engine?.jobs ?? {};
  const owners = jobs.$owners ?? {};
  const eng = (k) => (jobs[k] && typeof jobs[k] === 'object' && !k.startsWith('$') ? jobs[k] : null);
  const labelToKey = Object.fromEntries(Object.entries(jobs).filter(([k, v]) => !k.startsWith('$') && v?.label).map(([k, v]) => [v.label, k]));
  const runs = Object.fromEntries((inp.runsRows ?? []).map((r) => [r.job, r]));
  const cloudRows = inp.sup?.cloud?.rows ?? {};
  const alerts = inp.sup?.alerts ?? {};
  const paused = inp.paused ?? {};
  const rows = new Map();
  const repoOf = (owner) => owners[owner]?.repo ?? `databayt/${owner}`;
  const issueOf = (key) => (alerts[key]?.open ? `https://github.com/${alerts[key].repo}/issues/${alerts[key].issue}` : (inp.issues ?? {})[key] ?? null);
  const lastOkOf = (key, fallback) => {
    const l = (inp.ledger ?? {})[key];
    const ok = l?.last_ok ?? (l?.status === 'ok' ? l.ts : null);
    return ok ?? fallback ?? null;
  };
  const judged = (key) => {
    const r = runs[key];
    if (!r) return null;
    let state = ['ok', 'warn', 'red', 'stale', 'paused'].includes(r.state) ? r.state : 'ok'; // defer reads as ok, the why says deferred
    if (state === 'ok' && /^running for/.test(r.why ?? '')) state = 'running';
    return { state, why: r.why ?? '', needs_human: !!r.needs_human };
  };
  const base = (o) => ({
    key: o.key,
    platform: o.platform,
    repo: o.repo,
    owner: o.owner,
    schedule: o.schedule,
    time: o.time ?? null,
    cron: o.cron ?? null,
    next: o.next ? iso(o.next) : null,
    purpose: eng(o.key)?.purpose ?? PURPOSES[o.key] ?? o.purpose ?? '',
    state: o.state ?? 'unknown',
    why: o.why ?? '',
    needs_human: !!o.needs_human,
    last_ok: o.last_ok ?? null,
    issue: issueOf(o.key),
    label: o.label ?? null,
    logs: o.logs ?? null,
    paused: false,
    actions: [],
    modes: o.modes,
    mode: o.mode ?? null,
    at: o.at ?? null,
    every: o.every ?? null,
    waiting: o.waiting ?? null,
    lastRun: o.lastRun ?? null,
    _id: o.id,
    _plist: o.plist,
    _file: o.file,
    _repo: o.shortRepo,
    _logs: o.logList ?? [],
  });
  const add = (row) => {
    let r = row;
    if (rows.has(r.key)) {
      if (r.platform === 'cf') {
        // one route under several crons: one row, every schedule
        const first = rows.get(r.key);
        first._crons = [...(first._crons ?? [first.cron]), r.cron];
        first.schedule = first._crons.map((c) => humanCron(c, true)).join(' + ');
        return;
      }
      r = { ...r, key: r.label ?? `${r.key}#2` };
    }
    rows.set(r.key, r);
  };

  // launchd
  for (const { json, file } of inp.plists ?? []) {
    const pl = parsePlist(json);
    if (!pl.label) continue;
    const key = keyForPlist(pl, labelToKey);
    const e = eng(key);
    const matchers = pl.calendar ? calendarMatcher(pl.calendar) : null;
    const always = pl.keepAlive || e?.cadence_hours === 0;
    const schedule = pl.calendar ? humanCalendar(pl.calendar) : pl.interval ? humanInterval(pl.interval) : always ? 'always on' : pl.runAtLoad ? 'at load' : 'on demand';
    const j = judged(key);
    const lc = (inp.launchctl ?? {})[pl.label];
    let state = 'unknown';
    let why = 'not in engine.json: runs.sh does not judge it';
    if (j) ({ state, why } = j);
    else if (lc) why += lc.pid ? ` (launchd pid ${lc.pid})` : lc.exit && lc.exit !== '0' ? ` (launchd last exit ${lc.exit})` : ' (loaded in launchd)';
    else why += ' (not loaded in launchd)';
    const cand = [...((inp.logs ?? {})[key] ?? [])];
    add(
      base({
        key,
        platform: 'launchd',
        repo: repoOf(e?.owner ?? 'kun'),
        owner: e?.owner ?? 'kun',
        schedule,
        time: timeOf(pl.calendar),
        ...modeFields(key, e, pl, (inp.modeState ?? {})[key], (inp.ledger ?? {})[key]),
        next: matchers ? nextFire(matchers, now, 62) : null,
        state,
        why,
        needs_human: j?.needs_human,
        last_ok: lastOkOf(key),
        label: pl.label,
        logs: cand[0] ?? null,
        logList: cand,
        plist: file,
      }),
    );
  }

  // hermes
  for (const h of inp.hermes ?? []) {
    const key = `hermes:${h.name ?? h.id}`;
    const e = eng(key);
    const expr = h.schedule?.kind === 'cron' ? h.schedule.expr : null;
    const j = judged(key);
    const disabled = h.enabled === false;
    const first = (h.prompt ?? '').split('\n').map((x) => x.trim()).find(Boolean) ?? '';
    const lg = (inp.hermesLogs ?? {})[h.id];
    add(
      base({
        key,
        platform: 'hermes',
        repo: repoOf(e?.owner ?? 'kun'),
        owner: e?.owner ?? 'kun',
        schedule: expr ? humanCron(expr, false) : (h.schedule?.display ?? 'unscheduled'),
        cron: expr,
        next: disabled ? null : expr ? cronNext(expr, false, now) : Date.parse(h.next_run_at) || null,
        purpose: first.length > 110 ? `${first.slice(0, 107)}...` : first,
        state: disabled ? 'paused' : (j?.state ?? 'unknown'),
        why: disabled ? `paused in Hermes${h.paused_at ? ` since ${h.paused_at.slice(0, 10)}` : ''}` : (j?.why ?? ''),
        needs_human: j?.needs_human,
        last_ok: lastOkOf(key, h.last_status === 'ok' ? h.last_run_at : null),
        label: null,
        logs: lg ?? null,
        logList: lg ? [lg] : [],
        id: h.id,
      }),
    );
  }

  // GitHub workflows
  const ghOwners = Object.fromEntries((jobs.$cloud?.gh ?? []).map((g) => [`${g.repo}/${g.workflow}`, g.owner]));
  for (const w of inp.workflows ?? []) {
    if (!w.crons.length) continue;
    const key = `gh:databayt/${w.repo}/${w.file}`;
    const c = cloudRows[key];
    const owner = ghOwners[`databayt/${w.repo}/${w.file}`] ?? w.repo;
    const nexts = w.crons.map((x) => cronNext(x, true, now)).filter(Boolean);
    add(
      base({
        key,
        platform: 'gh',
        repo: `databayt/${w.repo}`,
        owner,
        schedule: w.crons.map((x) => humanCron(x, true)).join(' + '),
        cron: w.crons[0],
        next: nexts.length ? Math.min(...nexts) : null,
        purpose: w.name,
        state: c ? c.state : 'unknown',
        why: c ? c.why : ghOwners[`databayt/${w.repo}/${w.file}`] ? 'not checked yet by the supervisor' : 'not supervised (not in engine.json $cloud)',
        file: w.file,
        shortRepo: w.repo,
      }),
    );
  }

  // Cloudflare Worker crons: one row per route (the supervisor's key), or per cron when there is no route map
  for (const wr of inp.wranglers ?? []) {
    const worker = wr.name ?? wr.repo;
    const map = inp.cronMaps?.[wr.repo]?.schedules ?? null;
    const owner = (jobs.$cloud?.workers ?? []).find((x) => x.worker === worker)?.owner ?? wr.repo;
    const seen = new Set();
    const emit = (expr, path) => {
      const key = path ? `cf:${worker}${path}` : `cf:${worker}/cron[${expr}]`;
      seen.add(`${expr}|${path}`);
      const c = cloudRows[key];
      add(
        base({
          key,
          platform: 'cf',
          repo: `databayt/${wr.repo}`,
          owner,
          schedule: humanCron(expr, true),
          cron: expr,
          next: cronNext(expr, true, now),
          purpose: path ? prettyRoute(path) : map ? 'Trigger registered with no routes' : '',
          state: c ? c.state : 'unknown',
          why: c ? c.why : map ? 'not checked yet by the supervisor' : 'not supervised: no cf/crons.json route map to judge it by',
          shortRepo: wr.repo,
        }),
      );
    };
    for (const [expr, paths] of Object.entries(map ?? {})) {
      if (paths.length) for (const p of paths) emit(expr, p);
      else emit(expr, null);
    }
    for (const expr of wr.crons) if (![...seen].some((s) => s.startsWith(`${expr}|`))) emit(expr, null);
  }

  return applyPaused([...rows.values()], paused, inp.disabled);
}

/** The pause overlay: a key in jobs-paused.json, a disabled launchd label or a disabled Hermes job reads `paused`, not red. */
export function applyPaused(list, paused = {}, disabled = new Set()) {
  return list.map((r) => {
    const rec = paused[r.key];
    const off = rec || r.state === 'paused' || (r.label && disabled?.has?.(r.label));
    if (off) {
      r.paused = true;
      r.state = 'paused';
      r.needs_human = false;
      if (rec) r.why = `paused ${rec.at ?? ''} by ${rec.by ?? '?'}`.replace(/\s+/g, ' ').trim();
      else if (!r.why || r.platform === 'launchd') r.why = 'disabled in launchd';
    }
    r.actions = actionsFor(r);
    return r;
  });
}

export function actionsFor(r) {
  if (r.platform === 'cf') return [];
  const a = ['run'];
  if (!CORE.has(r.key) && !CORE.has(r.label)) a.push(r.paused ? 'resume' : 'pause');
  if (r.platform === 'gh' || r.logs) a.push('log');
  return a;
}

export const publicRow = (r) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_')));

// ── actions (pure planning, then execution) ────────────────────────────────────────────────────
/** Which row an action targets, or the reason it cannot run. */
export function validateAction(list, key, action) {
  if (!['run', 'pause', 'resume', 'log'].includes(action)) return { ok: false, error: `unknown action "${action}" (run, pause, resume, log)` };
  if (!key) return { ok: false, error: `usage: jobs.mjs ${action} <key>` };
  const row = list.find((r) => r.key === key);
  if (!row) {
    const near = list.filter((r) => r.key.includes(key) || key.includes(r.key)).slice(0, 5).map((r) => r.key);
    return { ok: false, error: `no such job "${key}"${near.length ? `; did you mean: ${near.join(', ')}` : ''}` };
  }
  if (row.platform === 'cf' && action !== 'log') return { ok: false, row, error: `cf crons can't be ${action === 'run' ? 'fired' : action === 'pause' ? 'paused' : 'resumed'} from here (${row.key}): edit the Worker's triggers and deploy` };
  if (row.platform === 'cf') return { ok: false, row, error: `${row.key} has no local log: read its Workers Logs in the Cloudflare dashboard` };
  if ((action === 'pause' || action === 'resume') && (CORE.has(row.key) || CORE.has(row.label))) return { ok: false, row, error: `${row.key} is core: pausing it would stop the engine's own watchdog or scheduler` };
  if (action === 'pause' && row.paused) return { ok: false, row, error: `${row.key} is already paused` };
  if (action === 'resume' && !row.paused) return { ok: false, row, error: `${row.key} is not paused` };
  if (action === 'run' && row.paused) return { ok: false, row, error: `${row.key} is paused: resume it first` };
  if (action === 'log' && row.platform !== 'gh' && !row._logs.length) return { ok: false, row, error: `${row.key} has no log file on record` };
  return { ok: true, row };
}

/** The commands an action runs: [{cmd, argv, tolerate?}]. argv only, no shell. */
export function planCommands(row, action, uid) {
  const dom = `gui/${uid}`;
  const t = `${dom}/${row.label}`;
  if (row.platform === 'launchd') {
    if (action === 'run') return [{ cmd: 'launchctl', argv: ['kickstart', t] }];
    if (action === 'pause') return [{ cmd: 'launchctl', argv: ['disable', t] }, { cmd: 'launchctl', argv: ['bootout', t], tolerate: 'unloaded' }];
    if (action === 'resume') return [{ cmd: 'launchctl', argv: ['enable', t] }, { cmd: 'launchctl', argv: ['bootstrap', dom, row._plist], tolerate: 'loaded', check: ['print', t] }];
  }
  if (row.platform === 'hermes') {
    const verb = { run: 'run', pause: 'pause', resume: 'resume' }[action];
    return [{ cmd: 'hermes', argv: ['cron', verb, row._id] }];
  }
  if (row.platform === 'gh') {
    const slug = `databayt/${row._repo}`;
    if (action === 'run') return [{ cmd: 'gh', argv: ['workflow', 'run', row._file, '--repo', slug] }];
    if (action === 'pause') return [{ cmd: 'gh', argv: ['workflow', 'disable', row._file, '--repo', slug] }];
    if (action === 'resume') return [{ cmd: 'gh', argv: ['workflow', 'enable', row._file, '--repo', slug] }];
  }
  return [];
}

/** The pause record after an action (pure): pause adds the key, resume removes it. */
export function nextPaused(paused, key, action, by = 'jobs.mjs', at = new Date()) {
  const out = { ...paused };
  if (action === 'pause') out[key] = { at: iso(at.getTime()), by };
  if (action === 'resume') delete out[key];
  return out;
}

export function tailText(text, n) {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines.slice(-n);
}
function tailFile(path, n) {
  const size = statSync(path).size;
  const len = Math.min(size, 512 * 1024);
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    return tailText(buf.toString('utf8'), n);
  } finally {
    closeSync(fd);
  }
}

// ── gather (IO) ────────────────────────────────────────────────────────────────────────────────
const expand = (p, home) => p.replace(/^~/, home);
function newest(paths) {
  return paths
    .map((p) => {
      try {
        return [p, statSync(p).mtimeMs];
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b[1] - a[1])
    .map(([p]) => p);
}

export function gather(ctx, opts = {}) {
  const engine = readJson(join(ctx.kun, '.claude', 'engine.json'), {});
  const jobs = engine.jobs ?? {};
  const plists = [];
  if (existsSync(ctx.la)) {
    for (const f of readdirSync(ctx.la).sort()) {
      if (!f.endsWith('.plist') || !(f.startsWith('com.databayt.') || f === 'ai.hermes.gateway.plist')) continue;
      const r = sh('plutil', ['-convert', 'json', '-o', '-', join(ctx.la, f)]);
      if (r.ok) plists.push({ json: JSON.parse(r.out), file: join(ctx.la, f) });
    }
  }
  const hd = readJson(ctx.hermes, {});
  const hermes = Array.isArray(hd) ? hd : (hd.jobs ?? []);
  const hermesLogs = {};
  for (const h of hermes) {
    try {
      const dir = join(ctx.hermesOut, h.id);
      const f = readdirSync(dir).filter((x) => x.endsWith('.md')).sort().at(-1);
      if (f) hermesLogs[h.id] = join(dir, f);
    } catch {}
  }
  // runs.sh is the judge. Its own copy lives in ~/.claude/scripts; the kun copy is the same file.
  let runsRows = [];
  const rs = existsSync(ctx.runsSh) ? ctx.runsSh : join(ctx.kun, '.claude', 'scripts', 'runs.sh');
  const raw = opts.runsJson ?? sh('bash', [rs, '--json'], { timeout: 90_000 }).out;
  try {
    runsRows = JSON.parse(raw).rows ?? [];
  } catch {}
  const workflows = [];
  for (const repo of REPOS) {
    const dir = join(ctx.home, repo, '.github', 'workflows');
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).sort()) {
      if (!/\.ya?ml$/.test(f)) continue;
      const w = parseWorkflow(readFileSync(join(dir, f), 'utf8'));
      if (w.crons.length) workflows.push({ repo, file: f, ...w });
    }
  }
  const wranglers = [];
  const cronMaps = {};
  for (const repo of CF_REPOS) {
    const p = join(ctx.home, repo, 'wrangler.jsonc');
    if (!existsSync(p)) continue;
    const w = parseWrangler(readFileSync(p, 'utf8'));
    const map = readJson(join(ctx.home, repo, 'cf', 'crons.json'), null);
    if (map) cronMaps[repo] = map;
    if (w.crons.length || map) wranglers.push({ repo, ...w, crons: w.crons });
  }
  const launchctl = {};
  for (const row of sh('launchctl', ['list']).out.split('\n').slice(1)) {
    const [pid, exit, label] = row.split('\t');
    if (label) launchctl[label] = { pid: pid === '-' ? '' : pid, exit };
  }
  const disabled = new Set([...sh('launchctl', ['print-disabled', `gui/${ctx.uid}`]).out.matchAll(/"([^"]+)"\s*=>\s*(?:true|disabled)/g)].map((m) => m[1]));
  // logs per key: engine.json globs (newest first), then the plist's own stdout/stderr
  const logs = {};
  const labelToKey = Object.fromEntries(Object.entries(jobs).filter(([k, v]) => !k.startsWith('$') && v?.label).map(([k, v]) => [v.label, k]));
  const ledger = {};
  for (const { json } of plists) {
    const pl = parsePlist(json);
    const key = keyForPlist(pl, labelToKey);
    const e = jobs[key];
    const c = [];
    for (const g of e?.logs ?? []) c.push(...newest(globSync(expand(g, ctx.home))));
    for (const p of [pl.out, pl.err]) if (p && existsSync(p)) c.push(p);
    logs[key] = [...new Set(c)];
  }
  for (const k of [...Object.keys(logs), ...hermes.map((h) => `hermes:${h.name ?? h.id}`)]) {
    const l = readJson(join(ctx.runsDir, `${safe(k)}.json`), null);
    if (l) ledger[k] = { last_ok: l.last_ok ?? null, status: l.status, ts: l.ts };
  }
  const sup = readJson(ctx.sup, {});
  const issues = opts.gh ? ghIssues(ctx, engine) : {};
  const modeState = {};
  for (const [k, v] of Object.entries(jobs)) {
    if (!k.startsWith('$') && Array.isArray(v?.modes)) modeState[k] = { override: readJson(configFile(k, ctx.home), {}), status: readJson(statusFile(k, ctx.home), {}) };
  }
  return { engine, plists, modeState, hermes, hermesLogs, runsRows, sup, paused: readJson(ctx.paused, {}), workflows, wranglers, cronMaps, launchctl, disabled, logs, ledger, issues };
}

/** Open job-health issues by key, from GitHub: opt-in (--gh), cached 5 minutes. */
function ghIssues(ctx, engine) {
  const c = readJson(ctx.cache, null);
  if (c && Date.now() - (c.at ?? 0) < 300_000) return c.issues ?? {};
  const label = engine.jobs?.$supervise?.issue_label ?? 'job-health';
  const repos = [...new Set(Object.values(engine.jobs?.$owners ?? {}).map((o) => o.repo))];
  const issues = {};
  for (const repo of repos) {
    const r = sh('gh', ['issue', 'list', '--repo', repo, '--label', label, '--state', 'open', '--json', 'title,url', '--limit', '50'], { timeout: 8000 });
    try {
      for (const i of JSON.parse(r.out || '[]')) {
        const k = /^job-health: (.+?) — /.exec(i.title)?.[1];
        if (k) issues[k] = i.url;
      }
    } catch {}
  }
  try {
    writeJsonAtomic(ctx.cache, { at: Date.now(), issues });
  } catch {}
  return issues;
}

// ── output ─────────────────────────────────────────────────────────────────────────────────────
const when = (s) => (s ? new Date(s).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '');
export function renderTable(rows) {
  const w = Math.max(...rows.map((r) => r.key.length), 3);
  const s = Math.max(...rows.map((r) => r.schedule.length), 8);
  return rows
    .map((r) => `${r.state.padEnd(8)} ${r.platform.padEnd(7)} ${r.key.padEnd(w)}  ${r.schedule.padEnd(s)}  ${when(r.next).padEnd(10)} ${r.why}`.trimEnd())
    .join('\n');
}
export function renderMd(rows) {
  const cell = (v) => String(v ?? '').replace(/\|/g, '\\|');
  return [
    '| Key | Platform | Owner | Schedule | State | Purpose |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map((r) => `| \`${cell(r.key)}\` | ${r.platform} | ${r.owner} | ${cell(r.schedule)} | ${r.state} | ${cell(r.purpose)} |`),
  ].join('\n');
}

export function catalog(ctx = makeCtx(), opts = {}) {
  return buildCatalog(gather(ctx, opts), Date.now());
}

// ── cli ────────────────────────────────────────────────────────────────────────────────────────
function fail(msg, json, extra = {}) {
  console.error(`jobs: ${msg}`);
  if (json) console.log(JSON.stringify({ ok: false, error: msg, ...extra }));
  process.exit(1);
}

function reschedule(ctx, rest, pos, flag, json) {
  const key = pos[0];
  const spec = parseSchedule(pos.slice(1));
  if (!key || spec.error) return fail(spec?.error ?? 'usage: reschedule <key> <HH:MM | weekday HH:MM>', json, { key, action });
  const when = `${spec.weekday != null ? DOW[spec.weekday] + ' ' : ''}${hhmm(spec.hour, spec.minute)}`;
  return rewriteJob(ctx, key, flag, json, 'reschedule', (xml) => rewriteCalendar(xml, spec), when);
}
/** Rewrite every plist of a launchd job with `rewrite(xml)` and print or run the reload. */
function rewriteJob(ctx, key, flag, json, action, rewrite, when) {
  const rows = catalog(ctx);
  const row = rows.find((r) => r.key === key);
  if (!row) return fail(`no such job "${key}"`, json, { key, action });
  if (row.platform !== 'launchd' || !row.label) return fail(`${key} is a ${row.platform} job: only launchd jobs are rescheduled here`, json, { key, action });
  const dry = flag('--dry-run');
  const touched = [];
  for (const file of reschedulePaths(ctx, row.label)) {
    if (!existsSync(file)) {
      touched.push({ file, status: 'missing' });
      continue;
    }
    const r = rewrite(readFileSync(file, 'utf8'));
    if (r.error) return fail(`${file}: ${r.error}`, json, { key, action });
    if (!dry) {
      const tmp = `${file}.tmp-${process.pid}`;
      writeFileSync(tmp, r.xml);
      const lint = sh('plutil', ['-lint', tmp]);
      if (!lint.ok && !/ENOENT/.test(lint.err ?? '')) {
        sh('rm', ['-f', tmp]);
        return fail(`plutil refused the rewritten ${file}: ${lint.out || lint.err}`, json, { key, action });
      }
      renameSync(tmp, file);
    }
    touched.push({ file, status: dry ? 'would rewrite' : 'rewritten', replaced: r.replaced });
  }
  const plan = reloadCommands(row.label, touched[0]?.file ?? join(ctx.la, `${row.label}.plist`), ctx.uid);
  const shown = plan.map((p) => [p.cmd, ...p.argv].join(' '));
  if (flag('--apply') && !dry) {
    for (const p of plan) {
      const r = sh(p.cmd, p.argv);
      if (!r.ok && !(p.argv[0] === 'bootout' && /not (found|loaded)|No such process|Could not find/i.test(`${r.err}${r.out}`))) return fail(`${shown.join('; ')} failed at ${p.argv[0]}: ${r.err || r.out}`, json, { key, action, touched, commands: shown });
    }
  }
  const applied = flag('--apply') && !dry;
  if (json) return console.log(JSON.stringify({ ok: true, key, action, time: when, dry_run: dry, applied, touched, commands: shown }));
  for (const t of touched) console.log(`${t.status}: ${t.file}${t.replaced > 1 ? ` (replaced ${t.replaced} entries with one)` : ''}`);
  console.log(`${key} now fires ${when}`);
  console.log(applied ? `ran: ${shown.join('; ')}` : `${dry ? 'would run' : 'to load it, run (or add --apply)'}: ${shown.join('; ')}`);
}

function setMode(ctx, rest, pos, flag, json) {
  const key = pos[0];
  const m = parseMode(pos.slice(1));
  const fl = { key, action: 'mode' };
  if (!key || m.error) return fail(m?.error ?? 'usage: mode <key> auto | time HH:MM | every <N>', json, fl);
  const row = catalog(ctx).find((r) => r.key === key);
  if (!row) return fail(`no such job "${key}"`, json, fl);
  const dry = flag('--dry-run');
  const modes = readJson(join(ctx.kun, '.claude', 'engine.json'), {})?.jobs?.[key]?.modes;
  if (Array.isArray(modes) && modes.length) {
    const want = m.mode;
    if (!modes.includes(want)) return fail(`${key} does not offer mode "${want}" (${modes.join(', ')})`, json, fl);
    const file = configFile(key, ctx.home);
    const next = nextOverride(readJson(file, {}), m);
    if (!dry) writeJsonAtomic(file, next);
    if (json) return console.log(JSON.stringify({ ok: true, key, action: 'mode', mode: m.mode, at: m.at ?? null, every: m.every_hours ?? null, file, dry_run: dry, wrote: next }));
    return console.log(`${dry ? 'would write' : 'wrote'} ${file}: ${JSON.stringify(next.schedule)} (no plist change)`);
  }
  if (m.mode === 'auto') return fail(`${key} is a plain launchd job with no auto mode: use "mode ${key} time HH:MM" or "mode ${key} every N"`, json, fl);
  if (row.platform !== 'launchd' || !row.label) return fail(`${key} is a ${row.platform} job: only launchd jobs change mode here`, json, fl);
  if (m.mode === 'time') return rewriteJob(ctx, key, flag, json, 'mode', (xml) => rewriteToCalendar(xml, m.spec), m.at);
  return rewriteJob(ctx, key, flag, json, 'mode', (xml) => rewriteInterval(xml, Math.round(m.every_hours * 3600)), `every ${m.every_hours} h`);
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const flag = (f) => rest.includes(f);
  const pos = rest.filter((a, i) => !a.startsWith('--') && rest[i - 1] !== '--lines');
  const json = flag('--json');
  const ctx = makeCtx();
  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log('usage: jobs.mjs list [--json|--md] [--gh] | run|pause|resume <key> [--dry-run] [--json] | reschedule <key> <HH:MM | weekday HH:MM> [--apply] [--dry-run] | mode <key> auto | time HH:MM | every <N> [--apply] [--dry-run] | log <key> [--lines N] | version');
    return;
  }
  if (cmd === 'version') return console.log(JOBS_VERSION);
  if (cmd === 'list') {
    const rows = catalog(ctx, { gh: flag('--gh') });
    if (json) return console.log(JSON.stringify(rows.map(publicRow)));
    return console.log(flag('--md') ? renderMd(rows) : renderTable(rows));
  }
  if (cmd === 'reschedule') return reschedule(ctx, rest, pos, flag, json);
  if (cmd === 'mode') return setMode(ctx, rest, pos, flag, json);
  const rows = catalog(ctx);
  const key = pos[0];
  const v = validateAction(rows, key, cmd);
  if (!v.ok) return fail(v.error, json, { key, action: cmd });
  const row = v.row;
  if (cmd === 'log') {
    const n = Number(rest[rest.indexOf('--lines') + 1]) || 80;
    if (row.platform === 'gh') {
      const r = sh('gh', ['run', 'list', '--repo', `databayt/${row._repo}`, '--workflow', row._file, '--limit', '1', '--json', 'url,conclusion,status,createdAt,event']);
      if (!r.ok) return fail(`gh run list failed: ${r.err}`, json);
      const last = JSON.parse(r.out || '[]')[0];
      if (!last) return fail(`no runs of ${row._file} yet`, json);
      return console.log(json ? JSON.stringify({ ok: true, key, url: last.url, run: last }) : `${last.url}  (${last.status}${last.conclusion ? `/${last.conclusion}` : ''}, ${last.createdAt})`);
    }
    const path = row._logs[0];
    const lines = tailFile(path, n);
    return console.log(json ? JSON.stringify({ ok: true, key, path, lines }) : `# ${path}\n${lines.join('\n')}`);
  }
  const plan = planCommands(row, cmd, ctx.uid);
  const dry = flag('--dry-run');
  const shown = plan.map((p) => [p.cmd, ...p.argv].join(' '));
  if (dry) return console.log(json ? JSON.stringify({ ok: true, key, action: cmd, dry_run: true, commands: shown }) : shown.map((c) => `would run: ${c}`).join('\n'));
  for (const p of plan) {
    const r = sh(p.cmd, p.argv);
    if (r.ok) continue;
    if (p.tolerate === 'unloaded') continue; // already not loaded
    if (p.tolerate === 'loaded' && sh(p.cmd, p.check).ok) continue; // already bootstrapped
    return fail(`${[p.cmd, ...p.argv].join(' ')} failed: ${r.err || r.out}`, json, { key, action: cmd, commands: shown });
  }
  if (cmd === 'pause' || cmd === 'resume') writeJsonAtomic(ctx.paused, nextPaused(readJson(ctx.paused, {}), key, cmd, process.env.JOBS_BY ?? 'jobs.mjs'));
  console.log(json ? JSON.stringify({ ok: true, key, action: cmd, commands: shown }) : `${cmd} ${key}: done (${shown.join('; ')})`);
}

const entry = (() => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (entry) main(process.argv.slice(2));
