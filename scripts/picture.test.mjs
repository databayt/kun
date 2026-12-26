// node --test scripts/picture.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { run } from './picture.mjs';

const out = () => fs.mkdtempSync(path.join(os.tmpdir(), 'picture-'));
async function go(answer, argv = ['--out', out()], prompt = 'a lighthouse') {
  const said = [];
  const calls = [];
  const code = await run(argv, {
    env: { KUN_MACHINE_TOKEN: 't', KUN_HUB_URL: 'http://hub' },
    fetch: async (url, init) => (calls.push({ url, init }), answer()),
    stdin: () => prompt,
    print: (s) => said.push(JSON.parse(s)),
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
