import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modeFields, nextOverride, parseMode, rewriteInterval, rewriteToCalendar, JOBS_VERSION, applyPaused, buildCatalog, humanCalendar, humanCron, humanInterval, keyForPlist, makeCtx, nextPaused, normCron, parsePlist, parseSchedule, rewriteCalendar, reschedulePaths, reloadCommands, timeOf, parseWorkflow, parseWrangler, planCommands, publicRow, tailText, validateAction } from './jobs.mjs';

const F = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'jobs');
const fx = (n) => readFileSync(join(F, n), 'utf8');
const js = (n) => JSON.parse(fx(n));
const NOW = Date.parse('2026-12-05T10:00:00Z');
const engine = { jobs: { 'social-drafts': { label: 'com.databayt.social-drafts', owner: 'kun' }, 'sales-weekly': { label: 'com.databayt.sales-weekly', owner: 'kun' }, $owners: { kun: { repo: 'databayt/kun' } }, $cloud: { gh: [], workers: [] } } };
const inputs = (extra = {}) => ({
  engine,
  plists: [js('plist-interval.json'), js('plist-calendar.json'), js('plist-daemon.json')].map((json) => ({ json, file: `/la/${json.Label}.plist` })),
  hermes: js('hermes-jobs.json').jobs,
  runsRows: js('runs-sample.json').rows,
  workflows: [{ repo: 'kun', file: 'social-drain.yml', ...parseWorkflow(fx('workflow.yml')) }],
  wranglers: [{ repo: 'seek', ...parseWrangler(fx('wrangler-snippet.jsonc')) }],
  cronMaps: {},
  logs: { 'social-drafts': ['/tmp/drain.out'] },
  ...extra,
});

test('humanize intervals, calendars and crons', () => {
  assert.equal(humanInterval(1800), 'every 30 min');
  assert.equal(humanInterval(3600), 'hourly');
  assert.equal(humanInterval(21600), 'every 6 h');
  assert.equal(humanCalendar({ Hour: 7, Minute: 0 }), 'daily 07:00');
  assert.equal(humanCalendar({ Hour: 9, Minute: 30, Weekday: 1 }), 'Mon 09:30');
  assert.equal(humanCalendar({ Minute: 0 }), 'hourly :00');
  assert.equal(humanCalendar([{ Hour: 1, Minute: 30 }, { Hour: 4, Minute: 30 }]), 'daily 01:30, 04:30');
  assert.equal(humanCron('0 */4 * * *'), 'every 4 h');
  assert.equal(humanCron('*/15 * * * *', true), 'every 15 min');
  assert.equal(humanCron('30 8 * * 1-5'), 'Mon-Fri 08:30');
  assert.equal(humanCron('0 9 * * *', true), 'daily 09:00 UTC');
  assert.equal(humanCron('45 6,18 * * *'), 'cron 45 6,18 * * *');
});

test('day names normalize and next slot is computed', () => {
  assert.equal(normCron('0 6-13 * * SUN-THU'), '0 6-13 * * 0-4');
  const rows = buildCatalog(inputs(), NOW);
  const seek = rows.find((r) => r.key === 'cf:seek/cron[0 4 * * *]');
  assert.equal(seek.next, '2026-12-06T04:00:00Z');
  assert.equal(rows.find((r) => r.key === 'sales-weekly').schedule, 'Thu 09:00');
});

test('key derivation: engine label, job-run argv, label fallback', () => {
  const map = { 'com.databayt.sales-weekly': 'sales-weekly' };
  assert.equal(keyForPlist(parsePlist(js('plist-calendar.json')), map), 'sales-weekly');
  assert.equal(keyForPlist(parsePlist(js('plist-interval.json')), {}), 'social-drafts');
  assert.equal(keyForPlist(parsePlist(js('plist-daemon.json')), {}), 'omniroute');
});

test('parsers ignore comments', () => {
  assert.deepEqual(parseWorkflow(fx('workflow.yml')), { name: 'Social drain', crons: ['*/15 * * * *', '0 4 * * 1'] });
  assert.deepEqual(parseWrangler(fx('wrangler-snippet.jsonc')), { name: 'seek', crons: ['0 4 * * *', '*/10 * * * *', '0 6-13 * * SUN-THU'] });
});

test('merge: every source appears once, unsupervised is unknown', () => {
  const rows = buildCatalog(inputs(), NOW);
  const keys = rows.map((r) => r.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const k of ['social-drafts', 'sales-weekly', 'omniroute', 'hermes:mkan-tiktok-post', 'hermes:old-review', 'gh:databayt/kun/social-drain.yml', 'cf:seek/cron[*/10 * * * *]']) assert.ok(keys.includes(k), k);
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.equal(by.omniroute.state, 'unknown');
  assert.equal(by.omniroute.schedule, 'always on');
  assert.equal(by['sales-weekly'].state, 'red');
  assert.equal(by['sales-weekly'].needs_human, true);
  assert.equal(by['hermes:mkan-tiktok-post'].state, 'running');
  assert.equal(by['hermes:old-review'].state, 'paused');
  assert.equal(by['gh:databayt/kun/social-drain.yml'].schedule, 'every 15 min + Mon 04:00 UTC');
  assert.deepEqual(Object.keys(publicRow(by['social-drafts'])).filter((k) => k.startsWith('_')), []);
});

test('paused overlay beats red and swaps the action', () => {
  const rows = buildCatalog(inputs({ paused: { 'sales-weekly': { at: '2026-12-05T09:00:00Z', by: 'abdout' } } }), NOW);
  const r = rows.find((x) => x.key === 'sales-weekly');
  assert.equal(r.state, 'paused');
  assert.equal(r.needs_human, false);
  assert.ok(r.actions.includes('resume') && !r.actions.includes('pause'));
  const d = buildCatalog(inputs({ disabled: new Set(['com.databayt.omniroute']) }), NOW).find((x) => x.key === 'omniroute');
  assert.equal(d.state, 'paused');
  assert.deepEqual(applyPaused([], {}), []);
});

test('action validation and planning', () => {
  const rows = buildCatalog(inputs({ launchctl: {} }), NOW);
  assert.equal(validateAction(rows, 'nope', 'run').ok, false);
  assert.match(validateAction(rows, 'cf:seek/cron[0 4 * * *]', 'run').error, /can't be fired/);
  assert.match(validateAction(rows, 'sales-weekly', 'resume').error, /not paused/);
  assert.match(validateAction(rows, 'hermes:old-review', 'run').error, /paused/);
  assert.equal(validateAction(rows, 'social-drafts', 'pause').ok, true);
  assert.match(validateAction([{ key: 'supervisor', label: 'com.databayt.supervisor', platform: 'launchd', paused: false, _logs: [] }], 'supervisor', 'pause').error, /core/);
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.deepEqual(planCommands(by['social-drafts'], 'run', 501), [{ cmd: 'launchctl', argv: ['kickstart', 'gui/501/com.databayt.social-drafts'] }]);
  assert.deepEqual(planCommands(by['social-drafts'], 'pause', 501).map((c) => c.argv[0]), ['disable', 'bootout']);
  assert.deepEqual(planCommands(by['hermes:mkan-tiktok-post'], 'run', 501)[0].argv, ['cron', 'run', 'aaa111']);
  assert.deepEqual(planCommands(by['gh:databayt/kun/social-drain.yml'], 'run', 501)[0].argv, ['workflow', 'run', 'social-drain.yml', '--repo', 'databayt/kun']);
});

test('pause record round trip, tail, ctx, version', () => {
  const p = nextPaused({}, 'a', 'pause', 'me', new Date('2026-12-05T00:00:00Z'));
  assert.deepEqual(p, { a: { at: '2026-12-05T00:00:00Z', by: 'me' } });
  assert.deepEqual(nextPaused(p, 'a', 'resume'), {});
  assert.deepEqual(tailText('1\n2\n3\n', 2), ['2', '3']);
  assert.equal(makeCtx({ JOBS_HOME: '/h' }).la, '/h/Library/LaunchAgents');
  assert.equal(JOBS_VERSION, '1');
});

const CAL = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
\t<key>Label</key>
\t<string>com.databayt.cadence</string>
\t<key>StartCalendarInterval</key>
\t<dict>
\t\t<key>Hour</key>
\t\t<integer>7</integer>
\t\t<key>Minute</key>
\t\t<integer>30</integer>
\t</dict>
\t<key>WorkingDirectory</key>
\t<string>/Users/abdout/kun</string>
</dict>
</plist>
`;
test('reschedule: parseSchedule reads HH:MM and weekday HH:MM, and refuses nonsense', () => {
  assert.deepEqual(parseSchedule(['08:00']), { hour: 8, minute: 0, weekday: null });
  assert.deepEqual(parseSchedule(['8:05']), { hour: 8, minute: 5, weekday: null });
  assert.deepEqual(parseSchedule(['Mon', '06:30']), { hour: 6, minute: 30, weekday: 1 });
  assert.deepEqual(parseSchedule(['sunday', '23:59']), { hour: 23, minute: 59, weekday: 0 });
  assert.deepEqual(parseSchedule(['7', '01:00']), { hour: 1, minute: 0, weekday: 0 });
  for (const bad of [[], ['25:00'], ['08:60'], ['08'], ['funday', '08:00'], ['mon', 'tue', '08:00']]) assert.ok(parseSchedule(bad).error, JSON.stringify(bad));
});
test('reschedule: rewriteCalendar swaps the one dict, keeps the rest byte for byte', () => {
  const r = rewriteCalendar(CAL, { hour: 8, minute: 0, weekday: null });
  assert.equal(r.replaced, 1);
  assert.equal(r.xml, CAL.replace('<integer>7</integer>', '<integer>8</integer>').replace('<integer>30</integer>', '<integer>0</integer>'));
  const w = rewriteCalendar(CAL, { hour: 9, minute: 15, weekday: 5 });
  assert.match(w.xml, /<key>Weekday<\/key>\n\t\t<integer>5<\/integer>\n\t<\/dict>\n\t<key>WorkingDirectory/);
  const arr = CAL.replace(/<dict>\n\t\t<key>Hour[\s\S]*?<\/dict>/, '<array>\n\t\t<dict><key>Hour</key><integer>1</integer></dict>\n\t\t<dict><key>Hour</key><integer>2</integer></dict>\n\t</array>');
  const a = rewriteCalendar(arr, { hour: 8, minute: 0, weekday: null });
  assert.equal(a.replaced, 2);
  assert.doesNotMatch(a.xml, /<array>/);
  assert.ok(rewriteCalendar('<plist><dict><key>StartInterval</key><integer>60</integer></dict></plist>', { hour: 1, minute: 0, weekday: null }).error);
});
test('reschedule: files touched and the reload commands', () => {
  const ctx = { la: '/la', kun: '/kun' };
  assert.deepEqual(reschedulePaths(ctx, 'com.databayt.x', () => ['scripts/issues/launchd/com.databayt.x.plist']), ['/la/com.databayt.x.plist', '/kun/scripts/issues/launchd/com.databayt.x.plist']);
  assert.deepEqual(reschedulePaths(ctx, 'com.databayt.x', () => []), ['/la/com.databayt.x.plist']);
  const c = reloadCommands('com.databayt.x', '/la/com.databayt.x.plist', 501);
  assert.deepEqual(c.map((x) => [x.cmd, ...x.argv].join(' ')), ['launchctl bootout gui/501/com.databayt.x', 'launchctl bootstrap gui/501 /la/com.databayt.x.plist']);
});
test('list --json carries time for a launchd job', () => {
  assert.equal(timeOf({ Hour: 7, Minute: 30 }), '07:30');
  assert.equal(timeOf({ Hour: 9, Minute: 0, Weekday: 1 }), '09:00');
  assert.equal(timeOf([{ Hour: 1, Minute: 30 }, { Hour: 4, Minute: 30 }]), null);
  assert.equal(timeOf({ Minute: 0 }), null);
  assert.equal(timeOf(null), null);
  const rows = buildCatalog(inputs(), NOW);
  const cal = rows.find((r) => r.platform === 'launchd' && r.schedule === 'Thu 09:00');
  assert.equal(cal.time, '09:00');
  assert.equal(publicRow(cal).time, cal.time);
  assert.equal(rows.find((r) => r.platform === 'launchd' && r.schedule.startsWith('every')).time, null);
});

test('parseMode: auto | time HH:MM | every N', () => {
  assert.deepEqual(parseMode(['auto']), { mode: 'auto' });
  assert.equal(parseMode(['time', '8:30']).at, '08:30');
  assert.deepEqual(parseMode(['every', '4']), { mode: 'interval', every_hours: 4 });
  assert.ok(parseMode(['every', '0']).error && parseMode(['time', '25:00']).error && parseMode(['sometimes']).error && parseMode([]).error);
});

test('nextOverride keeps other keys and replaces the mode fields', () => {
  assert.deepEqual(nextOverride({ x: 1, schedule: { at: '09:00', auto: { idle_minutes: 5 } } }, { mode: 'interval', every_hours: 6 }), { x: 1, schedule: { at: '09:00', auto: { idle_minutes: 5 }, mode: 'interval', every_hours: 6 } });
});

test('rewriteInterval swaps the calendar for StartInterval, and rewriteToCalendar the other way', () => {
  const cal = fx('plist-calendar.json') && `<?xml version="1.0"?>\n<plist version="1.0">\n<dict>\n\t<key>Label</key>\n\t<string>x</string>\n\t<key>StartCalendarInterval</key>\n\t<dict>\n\t\t<key>Hour</key>\n\t\t<integer>7</integer>\n\t\t<key>Minute</key>\n\t\t<integer>0</integer>\n\t</dict>\n\t<key>RunAtLoad</key>\n\t<true/>\n</dict>\n</plist>\n`;
  const a = rewriteInterval(cal, 14400);
  assert.ok(!/StartCalendarInterval/.test(a.xml) && /<key>StartInterval<\/key>\s*<integer>14400<\/integer>/.test(a.xml) && /RunAtLoad/.test(a.xml));
  assert.equal(rewriteInterval(a.xml, 7200).xml.match(/<integer>7200<\/integer>/).length, 1);
  const b = rewriteToCalendar(a.xml, { hour: 8, minute: 5, weekday: null });
  assert.ok(!/StartInterval/.test(b.xml) && /<integer>8<\/integer>/.test(b.xml) && /<integer>5<\/integer>/.test(b.xml));
  assert.ok(rewriteToCalendar(cal, { hour: 9, minute: 0, weekday: null }).xml.includes('<integer>9</integer>'));
});

test('modeFields: a modes job reads schedule + status, a plain job its plist', () => {
  const e = { modes: ['auto', 'time', 'interval'], schedule: { mode: 'auto', at: '08:00', every_hours: 4 } };
  const f = modeFields('sub-tick', e, { interval: 900 }, { override: { schedule: { mode: 'time', at: '09:30' } }, status: { go: false, why: 'waiting: on battery', lastRun: '2026-12-12T08:00:00.000Z' } }, null);
  assert.deepEqual(f, { modes: e.modes, mode: 'time', at: '09:30', every: 4, waiting: 'waiting: on battery', lastRun: '2026-12-12T08:00:00.000Z' });
  assert.equal(modeFields('sub-tick', e, { interval: 900 }, { status: { go: true, why: 'go: x' } }, null).waiting, null);
  const p = modeFields('cadence', {}, { calendar: { Hour: 7, Minute: 30 } }, null, { ts: '2026-12-12T07:30:00Z' });
  assert.deepEqual(p, { mode: 'time', at: '07:30', every: null, waiting: null, lastRun: '2026-12-12T07:30:00Z' });
  assert.equal(modeFields('x', {}, { interval: 21600 }, null, null).every, 6);
  assert.ok(!('modes' in p));
});
