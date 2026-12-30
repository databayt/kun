// node --test scripts/clips.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { run, secondsFor } from './clips.mjs';

const PROMPT = 'A paper boat crosses a quiet river at dawn, slow push-in, soft light, no writing.';
const scene = (id, more = {}) => ({ id, durationS: 4.2, source: { type: 'ai', ref: PROMPT }, ...more });
function film(scenes, files = {}, project = { laneDefaults: { ratio: '16:9' } }, list = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clips-'));
  const dir = path.join(home, 'media', '_projects', 'f1');
  const out = path.join(dir, '05-assets', 'generated-video');
  fs.mkdirSync(path.join(dir, '04-storyboard'), { recursive: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ id: 'f1', ...project }));
  fs.writeFileSync(path.join(dir, '04-storyboard', 'shot-list.json'), JSON.stringify({ ...list, scenes }));
  for (const [n, v] of Object.entries(files)) fs.writeFileSync(path.join(out, n), v);
  return { home, out };
}
async function go(f, argv = [], answer = () => [0, { ok: true, costUsd: 0.5 }]) {
  const orders = [];
  const said = [];
  const code = await run(['f1', ...argv], { home: f.home, print: (s) => said.push(s), one: async (args, { stdin, print }) => {
    const [c, body] = answer(args);
    orders.push({ args, prompt: args.includes('--resume') ? null : stdin() });
    print(JSON.stringify(body));
    return c;
  } });
  return { code, orders, last: JSON.parse(said.at(-1)) };
}

test('without a yes it only says the price', async () => {
  const r = await go(film([scene('s1'), scene('s2', { source: { type: 'capture', ref: 'x' } })]));
  assert.deepEqual([r.code, r.orders.length, r.last.new, r.last.listUsd], [0, 0, 1, 0.528]);
});

test('makes what is missing, resumes what was started, leaves what is made', async () => {
  const f = film([scene('s1'), scene('s2'), scene('s3'), scene('s4')], {
    's1-100.mp4': 'x', 's1-100.json': '{"ticket":"a"}', 's2-100.json': '{"ticket":"b"}', 's3-100.json': '{"ticket":"c","failed":true}', 's4.png': 'x',
  });
  const r = await go(f, ['--yes', 'true']);
  assert.equal(r.code, 0);
  const text = r.orders.map((o) => o.args.join(' '));
  assert.equal(text.length, 3);
  assert.ok(text.some((t) => t === `--resume ${path.join(f.out, 's2-100.json')}`));
  assert.ok(text.some((t) => /--seconds 5 --ratio 16:9 .*--name s3$/.test(t)));
  assert.ok(text.some((t) => t.endsWith(`--name s4 --first ${path.join(f.out, 's4.png')}`)));
  assert.equal(r.last.costUsd, 1.5);
});

test('a scene whose name begins like another is not taken for it', async () => {
  const r = await go(film([scene('s1'), scene('s1-b')], { 's1-b-100.mp4': 'x' }));
  assert.equal(r.last.new, 1);
});

test('a no stops the orders that have not gone out', async () => {
  const r = await go(film(['a', 'b', 'c', 'd', 'e'].map((x) => scene(x))), ['--yes', 'true'], () => [75, { ok: false, error: 'cap: spent' }]);
  assert.equal(r.code, 75);
  assert.equal(r.orders.length, 3);
  assert.equal(r.last.clips.filter((c) => /not ordered: cap/.test(c.error)).length, 2);
});

test('a product claim, an empty prompt and a scene that is too long are named, not made', async () => {
  const r = await go(film([scene('a', { productClaim: true }), scene('b', { source: { type: 'ai', ref: 'TODO' } }), scene('c', { durationS: 31 })]), ['--yes', 'true']);
  assert.deepEqual([r.code, r.orders.length, r.last.refused.map((x) => x.id)], [1, 0, ['a', 'b', 'c']]);
});

test('a clip covers its scene', () => {
  assert.deepEqual([secondsFor('veo', 4.2), secondsFor('veo', 9), secondsFor('hailuo', 2), secondsFor('wan', 6)], [6, null, 5, 6]);
});

test("the film's shape is read, never guessed", async () => {
  assert.equal((await go(film([scene('a')], {}, {}, { format: '9:16 1080x1920' }))).last.ratio, '9:16');
  const none = await go(film([scene('a')], {}, {}), ['--yes', 'true']);
  assert.deepEqual([none.code, none.orders.length], [1, 0]);
  assert.match(none.last.error, /produce set f1 ratio/);
});
