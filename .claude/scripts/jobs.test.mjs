import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JOBS_VERSION, applyPaused, buildCatalog, humanCalendar, humanCron, humanInterval, keyForPlist, makeCtx, nextPaused, normCron, parsePlist, parseWorkflow, parseWrangler, planCommands, publicRow, tailText, validateAction } from './jobs.mjs';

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
