// node --test scripts/clip.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { priceUsd, run } from './clip.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'clip-'));
const MP4 = Buffer.from('\0\0\0\x18ftypmp42');
const started = () => Response.json({ ok: true, ticket: 'T.S', model: 'alibaba/wan-3.0', holdMicroUsd: 1 }, { status: 202 });
const running = () => Response.json({ ok: true, state: 'running' });
const finished = () => Response.json({ ok: true, state: 'done', costMicroUsd: 527_500 });
const file = () => new Response(MP4, { headers: { 'content-length': String(MP4.length) } });

async function go(answers, { home, out = (home = film({ approvals: SIGNED }).home, path.join(home, 'media', '_projects', 'saj-story-one-v001', '05-assets', 'generated-video')), args = [], argv, prompt = 'a paper boat', ...more } = {}) {
  const said = [];
  const calls = [];
  const code = await run(argv ?? ['--model', 'wan', '--seconds', '5', '--ratio', '9:16', '--out', out, ...args], {
    env: { KUN_MACHINE_TOKEN: 't', KUN_HUB_URL: 'http://hub' },
    fetch: async (url, init) => (calls.push({ url, init }), answers[Math.min(calls.length, answers.length) - 1]()),
    stdin: () => prompt,
    print: (s) => said.push(JSON.parse(s)),
    sleep: async () => {},
    cwd: os.tmpdir(),
    home,
    ...more,
  });
  return { code, calls, last: said.at(-1), out };
}
/** A home with one film of `brand`, and that brand's kit when `allow` is given. */
function film({ brand = 'saj', allow, approvals = [], raw, still = true } = {}) {
  const home = tmp();
  const dir = path.join(home, 'media', '_projects', 'saj-story-one-v001');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), raw ?? JSON.stringify({ id: 'saj-story-one-v001', brand, version: 'V001', approvals }));
  fs.mkdirSync(path.join(dir, '04-storyboard'));
  fs.mkdirSync(path.join(dir, '05-assets', 'images'), { recursive: true });
  fs.writeFileSync(path.join(dir, '04-storyboard', 'shot-list.json'), JSON.stringify({ scenes: [{ id: 's1', source: { type: 'ai', ref: 'A paper boat crosses a quiet river at dawn, slow push-in.' } }] }));
  if (still) fs.writeFileSync(path.join(dir, '05-assets', 'images', 's1.png'), 'x');
  if (allow) {
    fs.mkdirSync(path.join(home, brand, 'brand'), { recursive: true });
    fs.writeFileSync(path.join(home, brand, 'brand', 'kit.json'), JSON.stringify({ renderers: { allow, why: 'Its own rule.' } }));
  }
  return { home, out: path.join(dir, '06-production') };
}
const SIGNED = ['script', 'look'].map((gate) => ({ gate, version: 'V001', by: 'abdout' }));

test('starts, waits, and writes the clip with its real cost', async () => {
  const r = await go([started, running, finished, file], { args: ['--name', 's03'] });
  assert.equal(r.code, 0);
  assert.deepEqual(fs.readFileSync(r.last.file), MP4);
  assert.match(path.basename(r.last.file), /^s03-\d+\.mp4$/);
  assert.equal(r.last.costUsd, 0.5275);
  assert.equal(r.calls[1].url, 'http://hub/api/machine/clip?ticket=T.S');
  assert.match(r.calls[3].url, /&file=1$/);
});

test('the price is said without sending anything', async () => {
  const r = await go([started], { argv: ['--price', 'true', '--model', 'veo', '--seconds', '8', '--sound', 'true'] });
  assert.deepEqual([r.code, r.last.listUsd, r.calls.length], [0, 0.422, 0]);
  assert.equal(priceUsd({ model: 'hailuo', seconds: 5, sound: true }), null);
});

test('no clip before the script is signed, and the version counts', async () => {
  for (const approvals of [[], [{ gate: 'look', version: 'V001' }], [{ gate: 'script', version: 'V000' }]]) {
    const r = await go([started], film({ approvals }));
    assert.equal(r.code, 75);
    assert.match(r.last.error, /^the script of .*not signed.*produce approve saj-story-one-v001 --gate script/);
    assert.equal(r.calls.length, 0);
  }
  // the look is judged on stills first: the script alone does not open the paid lane
  const look = await go([started], film({ approvals: SIGNED.slice(0, 1) }));
  assert.deepEqual([look.code, look.calls.length], [75, 0]);
  assert.match(look.last.error, /^the look of .*--gate look/);
  assert.equal((await go([started, finished, file], film({ approvals: SIGNED }))).code, 0);
});

test("a film follows its brand's kit, and a yes to pictures or to one model is not a yes to another", async () => {
  const no = await go([started], film({ allow: ['openrouter', 'clip-hailuo'], approvals: SIGNED }));
  assert.equal(no.code, 75);
  assert.match(no.last.error, /clip-wan may not draw for this project.*Its own rule/);
  assert.equal(no.calls.length, 0);
  assert.equal((await go([started, finished, file], film({ allow: ['clip-wan'], approvals: SIGNED }))).code, 0);
});

test('a film whose record cannot be read makes nothing', async () => {
  const r = await go([started], film({ raw: '{' }));
  assert.deepEqual([r.code, r.calls.length], [75, 0]);
});

test('what is not ready is resumed, never ordered twice', async () => {
  const slow = await go([started, running]);
  assert.equal(slow.code, 75);
  const kept = JSON.parse(fs.readFileSync(slow.last.resume, 'utf8'));
  assert.equal(kept.ticket, 'T.S');
  const back = await go([finished, file], { argv: ['--resume', slow.last.resume] });
  assert.equal(back.code, 0);
  assert.equal(back.calls.some((c) => c.init?.method === 'POST'), false);
  // asked again, the file on the disk is the answer
  const again = await go([finished], { argv: ['--resume', slow.last.resume] });
  assert.deepEqual([again.code, again.calls.length, again.last.costUsd], [0, 0, 0.5275]);
});

test('half a file is not kept', async () => {
  const half = () => new Response(MP4, { headers: { 'content-length': '999' } });
  const r = await go([started, finished, half]);
  assert.equal(r.code, 75);
  assert.ok(r.last.resume);
  assert.equal(fs.readdirSync(r.out).some((f) => f.includes('.mp4')), false);
});

test('a short outage while waiting is not an end', async () => {
  const down = () => Response.json({ error: 'failed' }, { status: 502 });
  assert.equal((await go([started, down, finished, file])).code, 0);
});

test('a spent month is a no; a failed clip is a failure', async () => {
  const cap = await go([() => Response.json({ error: 'cap' }, { status: 429 })]);
  assert.deepEqual([cap.code, cap.last.error.split(':')[0]], [75, 'cap']);
  assert.equal((await go([started, () => Response.json({ ok: true, state: 'failed' })])).code, 1);
  assert.equal((await go([() => new Response('', { status: 404 })])).code, 75);
});

test('a frame comes only from the folder the clip goes to, and a secret never leaves', async () => {
  const { home, out } = film({ approvals: SIGNED });
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, 'a.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUg==', 'base64'));
  const yes = await go([started, finished, file], { home, out, args: ['--first', path.join(out, 'a.png')] });
  assert.equal(yes.code, 0);
  assert.match(JSON.parse(yes.calls[0].init.body).first, /^iVBOR/);
  const no = await go([started], { args: ['--first', path.join(out, 'a.png')] });
  assert.deepEqual([no.code, no.calls.length], [1, 0]);
  const secret = await go([started], { prompt: `draw sk-or-v1-${'a'.repeat(64)}` });
  assert.deepEqual([secret.code, secret.calls.length], [1, 0]);
});

test("both Seedances are one maker's yes, and the price is the frame's", async () => {
  const ask = ['--model', 'seedance-flash', '--seconds', '5', '--ratio', '9:16'];
  const yes = film({ allow: ['clip-seedance'], approvals: SIGNED });
  assert.equal((await go([started, finished, file], { ...yes, argv: [...ask, '--out', yes.out] })).code, 0);
  const no = film({ allow: ['openrouter', 'clip-wan'], approvals: SIGNED });
  const r = await go([started], { ...no, argv: [...ask, '--out', no.out] });
  assert.deepEqual([r.code, r.calls.length], [75, 0]);
  assert.match(r.last.error, /clip-seedance may not draw/);
  assert.equal(priceUsd({ model: 'seedance', seconds: 5 }), 1.333);
});

test('nothing is paid for outside a film, or while a still is missing', async () => {
  const loose = await go([started], { out: tmp(), home: tmp() });
  assert.deepEqual([loose.code, loose.calls.length], [75, 0]);
  assert.match(loose.last.error, /not in a film/);
  const bare = await go([started], film({ approvals: SIGNED, still: false }));
  assert.deepEqual([bare.code, bare.calls.length], [75, 0]);
  assert.match(bare.last.error, /Missing: s1: its still/);
});
