// node --test scripts/picture.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { run } from './picture.mjs';

const out = () => fs.mkdtempSync(path.join(os.tmpdir(), 'picture-'));
async function go(answer, argv = ['--out', out()], prompt = 'a lighthouse', more = {}) {
  const said = [];
  const calls = [];
  const code = await run(argv, {
    env: { KUN_MACHINE_TOKEN: 't', KUN_HUB_URL: 'http://hub' },
    fetch: async (url, init) => (calls.push({ url, init }), answer()),
    stdin: () => prompt,
    print: (s) => said.push(JSON.parse(s)),
    // a scratch folder has no brand kit, so the tests do not depend on where they are started
    cwd: os.tmpdir(),
    ...more,
  });
  return { code, calls, last: said.at(-1) };
}
const ok = () => Response.json({ ok: true, b64: Buffer.from('png').toString('base64'), mediaType: 'image/png', model: 'm', costMicroUsd: 56_000 });

test('writes the picture and says where', async () => {
  const r = await go(ok);
  assert.equal(r.code, 0);
  assert.equal(fs.readFileSync(r.last.file, 'utf8'), 'png');
  assert.equal(r.last.costUsd, 0.056);
  assert.equal(r.calls[0].url, 'http://hub/api/machine/image');
});

test('a spent month is a no, not a failure', async () => {
  const r = await go(() => Response.json({ error: 'cap' }, { status: 429 }));
  assert.equal(r.code, 75);
  assert.match(r.last.error, /^cap:/);
});

test('a Hub without the route says so', async () => {
  const r = await go(() => new Response('not found', { status: 404 }));
  assert.equal(r.code, 75);
  assert.match(r.last.error, /not been deployed/);
});

test('a secret never leaves the computer', async () => {
  const r = await go(ok, ['--out', out()], `draw sk-or-v1-${'a'.repeat(64)}`);
  assert.equal(r.code, 1);
  assert.equal(r.calls.length, 0);
});

test("a project's brand kit decides, before anything is read or sent", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'picture-home-'));
  const repo = (name, allow) => {
    fs.mkdirSync(path.join(home, name, '.git'), { recursive: true });
    fs.mkdirSync(path.join(home, name, 'brand'), { recursive: true });
    fs.writeFileSync(path.join(home, name, 'brand', 'kit.json'), JSON.stringify({ renderers: { allow, why: 'Its own rule.' } }));
  };
  repo('closed', ['chatgpt']);
  repo('open', ['chatgpt', 'openrouter']);
  // the web seat's yes is not the paid lane's: another door, other terms
  const no = await go(ok, ['--out', path.join(home, 'media', 'closed', 'x')], 'a lighthouse', { home });
  assert.equal(no.code, 75);
  assert.match(no.last.error, /openrouter may not draw for this project.*Its own rule/);
  assert.equal(no.calls.length, 0);
  assert.equal(fs.existsSync(path.join(home, 'media', 'closed', 'x')), false);
  // started inside the project, with a scratch folder to write to
  const inside = await go(ok, ['--out', out()], 'a lighthouse', { home, cwd: path.join(home, 'closed') });
  assert.equal(inside.code, 75);
  assert.equal(inside.calls.length, 0);
  const yes = await go(ok, ['--out', path.join(home, 'media', 'open', 'x')], 'a lighthouse', { home });
  assert.equal(yes.code, 0);
  assert.equal(yes.calls.length, 1);
});

const PNG_BYTES = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==', 'base64');

test('a transparent ground and references go to the Hub as asked', async () => {
  const dir = out();
  fs.writeFileSync(path.join(dir, 'hero.png'), PNG_BYTES);
  fs.mkdirSync(path.join(dir, 'pages'));
  fs.writeFileSync(path.join(dir, 'pages', 'one.png'), PNG_BYTES);
  const answer = () => Response.json({ ok: true, b64: PNG_BYTES.toString('base64'), mediaType: 'image/png', model: 'm', costMicroUsd: 60_000, refs: 2, transparent: true });
  const r = await go(answer, ['--out', dir, '--background', 'transparent', '--ref', path.join(dir, 'hero.png'), '--ref', path.join(dir, 'pages', 'one.png')]);
  assert.equal(r.code, 0);
  const sent = JSON.parse(r.calls[0].init.body);
  assert.equal(sent.background, 'transparent');
  assert.deepEqual(sent.refs, [PNG_BYTES.toString('base64'), PNG_BYTES.toString('base64')]);
  assert.equal(r.last.refs, 2);
  assert.equal(r.last.transparent, true);
  assert.equal(r.last.warning, undefined);
  // a plain request carries neither word
  const plain = await go(ok);
  assert.deepEqual(Object.keys(JSON.parse(plain.calls[0].init.body)), ['prompt']);
  assert.deepEqual(Object.keys(plain.last), ['ok', 'file', 'model', 'costUsd']);
});

test('an older Hub that dropped them is named, and the paid picture is kept', async () => {
  const dir = out();
  fs.writeFileSync(path.join(dir, 'hero.png'), PNG_BYTES);
  const r = await go(ok, ['--out', dir, '--background', 'transparent', '--ref', path.join(dir, 'hero.png')]);
  assert.equal(r.code, 0);
  assert.equal(fs.existsSync(r.last.file), true);
  assert.equal(r.last.refs, 0);
  assert.equal(r.last.transparent, false);
  assert.match(r.last.warning, /without the reference pictures and the transparent ground/);
});

test('a reference is a picture already in the folder, and nothing is sent otherwise', async () => {
  const dir = out();
  const elsewhere = path.join(out(), 'photo.png');
  fs.writeFileSync(elsewhere, PNG_BYTES);
  fs.writeFileSync(path.join(dir, 'notes.png'), 'not a picture');
  fs.writeFileSync(path.join(dir, 'big.png'), Buffer.concat([PNG_BYTES, Buffer.alloc(2_250_000)]));
  fs.writeFileSync(path.join(dir, 'a.png'), PNG_BYTES);
  const refuse = async (argv, why) => {
    const r = await go(ok, ['--out', dir, ...argv]);
    assert.equal(r.code, 1);
    assert.match(r.last.error, why);
    assert.equal(r.calls.length, 0);
  };
  await refuse(['--ref', elsewhere], /is not in .*already in the folder you draw into/);
  await refuse(['--ref', path.join(dir, 'missing.png')], /is not a file/);
  await refuse(['--ref', path.join(dir, 'notes.png')], /is not a PNG, a JPEG or a WebP/);
  await refuse(['--ref', path.join(dir, 'big.png')], /is over 2.25 MB/);
  await refuse(Array.from({ length: 4 }, () => ['--ref', path.join(dir, 'a.png')]).flat(), /at most 3/);
  await refuse(['--background', 'white'], /is not transparent/);
  // a link in the folder that points out of it is still outside
  fs.symlinkSync(elsewhere, path.join(dir, 'link.png'));
  await refuse(['--ref', path.join(dir, 'link.png')], /is not in /);
});

test("a project's no comes before a reference is read", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'picture-home-'));
  fs.mkdirSync(path.join(home, 'closed', '.git'), { recursive: true });
  fs.mkdirSync(path.join(home, 'closed', 'brand'), { recursive: true });
  fs.writeFileSync(path.join(home, 'closed', 'brand', 'kit.json'), JSON.stringify({ renderers: { allow: ['chatgpt'], why: 'Its own rule.' } }));
  // the reference does not exist: a script that read it first would say so, with exit 1
  const r = await go(ok, ['--out', path.join(home, 'media', 'closed', 'x'), '--ref', path.join(home, 'media', 'closed', 'x', 'none.png')], 'a lighthouse', { home });
  assert.equal(r.code, 75);
  assert.match(r.last.error, /openrouter may not draw for this project/);
});

test("Nano Banana is Google's API: a yes to GPT Image does not open it", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'picture-nano-'));
  const kit = (allow) => {
    fs.mkdirSync(path.join(home, 'b', 'brand'), { recursive: true });
    fs.writeFileSync(path.join(home, 'b', 'brand', 'kit.json'), JSON.stringify({ renderers: { allow } }));
  };
  const ask = (extra = []) => ['--model', 'nano', '--out', path.join(home, 'media', 'b', 'x'), ...extra];
  kit(['openrouter', 'gemini']);
  const no = await go(ok, ask(), 'a boat', { home });
  assert.deepEqual([no.code, no.calls.length], [75, 0]);
  assert.match(no.last.error, /openrouter-nano may not draw/);
  kit(['openrouter-nano']);
  const nano = () => Response.json({ ok: true, b64: 'cG5n', mediaType: 'image/png', model: 'google/gemini-nano-banana-3', costMicroUsd: 1 });
  const yes = await go(nano, ask(), 'a boat', { home });
  assert.deepEqual([yes.code, JSON.parse(yes.calls[0].init.body).model, yes.last.warning], [0, 'nano', undefined]);
  assert.match((await go(ok, ask(), 'a boat', { home })).last.warning, /without nano/);
  assert.equal((await go(ok, ask(['--large', 'true']), 'a boat', { home })).code, 1);
});

test('a film pays for no picture before its script is signed', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'picture-film-'));
  const dir = path.join(home, 'media', '_projects', 'f1');
  fs.mkdirSync(dir, { recursive: true });
  const file = (approvals) => fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ id: 'f1', brand: 'b', version: 'V001', approvals }));
  const ask = ['--out', path.join(dir, '05-assets', 'images')];
  file([]);
  const no = await go(ok, ask, 'a boat', { home });
  assert.deepEqual([no.code, no.calls.length], [75, 0]);
  assert.match(no.last.error, /script of f1 V001 is not signed/);
  file([{ gate: 'script', version: 'V001' }]);
  assert.equal((await go(ok, ask, 'a boat', { home })).code, 0);
});
