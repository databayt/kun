// node --test scripts/lib/brand-guard.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { allowedSeats, guardRenderer, kitOf } from './brand-guard.mjs';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = mkdtempSync(path.join(tmpdir(), 'brand-guard-'));
after(() => rmSync(home, { recursive: true, force: true }));
const repo = (name, kit) => {
  mkdirSync(path.join(home, name, '.git'), { recursive: true });
  mkdirSync(path.join(home, name, 'src'), { recursive: true });
  if (kit) {
    mkdirSync(path.join(home, name, 'brand'), { recursive: true });
    writeFileSync(path.join(home, name, 'brand', 'kit.json'), JSON.stringify(kit));
  }
};
repo('bookhouse', { renderers: { allow: ['chatgpt'], why: 'Its own rule.' } });
repo('hogwarts');
repo('mkan', { palette: [] });
repo('typo', { renderers: { allow: ['chatgtp'] } });
repo('closed', { renderers: { allow: [] } });
symlinkSync(path.join(home, 'bookhouse'), path.join(home, 'oldname'));
const at = (...p) => path.join(home, ...p);

test('a project with a rule refuses the others and says why', () => {
  for (const r of ['gemini', 'gemini-api', 'antigravity', 'higgsfield', 'openrouter']) assert.throws(() => guardRenderer(r, [at('bookhouse', 'src')], home), /may not draw.*allows chatgpt.*Its own rule/);
  guardRenderer('chatgpt', [at('bookhouse', 'src')], home);
});

test('no kit, or a kit with no rule, changes nothing', () => {
  for (const r of ['gemini', 'gemini-api', 'chatgpt']) for (const p of ['hogwarts', 'mkan']) guardRenderer(r, [at(p, 'src')], home);
  assert.deepEqual(allowedSeats(['gemini', 'chatgpt'], [at('mkan')], home), ['gemini', 'chatgpt']);
});

test('the media folder belongs to the repo it is named after, even before it is made', () => {
  assert.equal(kitOf(at('media', 'bookhouse', 'loop', 'not-yet'), home), kitOf(at('bookhouse'), home));
  assert.throws(() => guardRenderer('gemini', [at('media', 'bookhouse', 'x')], home), /may not draw/);
  guardRenderer('gemini', [at('media', 'hogwarts', 'x')], home);
});

test('the job folder is read before the working folder, and a link is followed', () => {
  assert.throws(() => guardRenderer('gemini', [at('media', 'bookhouse', 'x'), at('hogwarts')], home), /may not draw/);
  assert.throws(() => guardRenderer('gemini', [at('media', 'oldname', 'x')], home), /may not draw/);
  // a scratch folder says nothing, so the folder the command began in decides
  assert.throws(() => guardRenderer('gemini', [tmpdir(), at('bookhouse')], home), /may not draw/);
});

test('seats: a closed one is dropped, none left is a refusal', () => {
  assert.deepEqual(allowedSeats(['gemini', 'chatgpt'], [at('bookhouse')], home), ['chatgpt']);
  assert.throws(() => allowedSeats(['gemini'], [at('bookhouse')], home), /may not draw/);
  assert.throws(() => allowedSeats(['gemini', 'chatgpt'], [at('closed')], home), /allows none/);
});

test('a misspelt name is an error, never an open door', () => {
  assert.throws(() => guardRenderer('gemini', [at('typo')], home), /chatgtp/);
});

test('each tool refuses before it opens a browser or spends anything', () => {
  const pack = at('media', 'bookhouse', 'pack');
  mkdirSync(pack, { recursive: true });
  writeFileSync(path.join(pack, 'pack.json'), JSON.stringify({ jobs: [{ id: '01', prompt: 'a lamp', save: 'a.jpg' }] }));
  const env = { ...process.env, HOME: home, GEMINI_API_KEY: '' };
  const runs = [
    ['gemini-web.mjs', pack, '--dry-run'],
    ['media-run.mjs', pack, '--seats', 'gemini', '--dry-run'],
    ['agy-image.mjs', pack, '--dry-run'],
    ['gemini-media.mjs', 'image', '--prompt', 'a lamp', '--out', path.join(pack, 'a.png')],
  ];
  for (const [script, ...args] of runs) {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { env, encoding: 'utf8', cwd: tmpdir() });
    assert.equal(r.status, 1, script);
    assert.match(r.stdout + r.stderr, /may not draw for this project/, script);
  }
  const ok = spawnSync(process.execPath, [path.join(SCRIPTS, 'media-run.mjs'), pack, '--dry-run'], { env, encoding: 'utf8', cwd: tmpdir() });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /"seats":\["chatgpt"\]/);
});
