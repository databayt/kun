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
