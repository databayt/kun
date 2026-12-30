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
  fs.mkdirSync(path.join(dir, '05-assets', 'images'));
  // every AI scene has its still, unless a test says which one has none
  for (const x of scenes) if (x.source?.type === 'ai' && x.still !== false) fs.writeFileSync(path.join(dir, '05-assets', 'images', `${x.id}.png`), 'x');
  for (const [n, v] of Object.entries(files)) fs.writeFileSync(path.join(n.endsWith('.png') ? path.join(dir, '05-assets', 'images') : out, n), v);
  return { home, out };
}
/** What clip.mjs leaves behind: the dated clip and its job file. */
const made = (f) => (args) => {
  const base = args[0] === '--resume' ? args[1].replace(/\.json$/, '') : path.join(f.out, `${args[args.indexOf('--name') + 1]}-900`);
  fs.writeFileSync(`${base}.mp4`, 'clip');
  fs.writeFileSync(`${base}.json`, '{"ticket":"t"}');
  return [0, { ok: true, file: `${base}.mp4`, model: 'alibaba/wan-3.0', costUsd: 0.5 }];
};
async function go(f, argv = [], answer = made(f)) {
  const costs = [];
  const orders = [];
  const said = [];
  const code = await run(['f1', ...argv], { home: f.home, print: (s) => said.push(s), log: (...c) => costs.push(c), one: async (args, { stdin, print }) => {
    const [c, body] = answer(args);
    orders.push({ args, prompt: args.includes('--resume') ? null : stdin() });
    print(JSON.stringify(body));
    return c;
  } });
  return { code, orders, costs, last: JSON.parse(said.at(-1)) };
}

test('without a yes it only says the price', async () => {
  const r = await go(film([scene('s1'), scene('s2', { source: { type: 'capture', ref: 'x' } })]));
  assert.deepEqual([r.code, r.orders.length, r.last.new, r.last.listUsd], [0, 0, 1, 1.333]);
});

test('makes what is missing, resumes what was started, leaves what is made', async () => {
  const f = film([scene('s1'), scene('s2'), scene('s3'), scene('s4')], {
    's1.mp4': 'x', 's2-100.json': '{"ticket":"b"}', 's3-100.json': '{"ticket":"c","failed":true}', 's4.png': 'x',
  });
  const r = await go(f, ['--yes', 'true']);
  assert.equal(r.code, 0);
  const text = r.orders.map((o) => o.args.join(' '));
  assert.equal(text.length, 3);
  assert.ok(text.some((t) => t === `--resume ${path.join(f.out, 's2-100.json')}`));
  assert.ok(text.some((t) => /--seconds 5 --ratio 16:9 .*--name s3 --first .*\/s3\.png$/.test(t)));
  assert.ok(text.some((t) => t.endsWith(`--name s4 --first ${path.join(f.out, 's4.png')}`)));
  assert.equal(r.last.costUsd, 1.5);
  // the line's names, a record that says illustrative, the cost in the ledger, and nothing left that looks unfinished
  assert.deepEqual(fs.readdirSync(f.out).filter((n) => n.endsWith('.mp4')).sort(), ['s1.mp4', 's2.mp4', 's3.mp4', 's4.mp4']);
  assert.deepEqual(Object.values(JSON.parse(fs.readFileSync(path.join(f.out, 'clips.json'), 'utf8'))).map((c) => [c.illustrative, c.costUsd]), Array(3).fill([true, 0.5]));
  assert.equal(r.costs.length, 3);
  assert.equal((await go(f, ['--yes', 'true'])).orders.length, 0);
  // taken out on purpose, it is ordered anew and not fetched again
  fs.rmSync(path.join(f.out, 's2.mp4'));
  const again = await go(f, ['--yes', 'true']);
  assert.deepEqual([again.orders.length, again.orders[0].args[0]], [1, '--model']);
});

test('a scene whose name begins like another is not taken for it', async () => {
  const r = await go(film([scene('s1'), scene('s1-b')], { 's1-b.mp4': 'x', 's1-b-100.json': '{"ticket":"a"}' }));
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

test('one missing still or capture stops the whole order', async () => {
  const f = film([scene('s1'), scene('s2', { still: false }), scene('s3', { source: { type: 'capture', ref: '/nowhere/screen.png' } })]);
  const r = await go(f, ['--yes', 'true']);
  assert.deepEqual([r.code, r.orders.length], [75, 0]);
  assert.deepEqual(r.last.missing, ['s2: its still (05-assets/images/s2.png)', 's3: /nowhere/screen.png']);
});

test("the film's locked plan names the model and the quality; --model on the command wins, at 720p", async () => {
  const f = film([scene('s1')]);
  fs.mkdirSync(path.join(f.home, 'media', '_projects', 'f1', '00-plan'));
  fs.writeFileSync(path.join(f.home, 'media', '_projects', 'f1', '00-plan', '07-visual.spec.json'), JSON.stringify({ decisions: { model: 'seedance-flash', quality: '1080p' } }));
  const planned = await go(f, ['--yes', 'true']);
  assert.match(planned.orders[0].args.join(' '), /--model seedance-flash .*--fine true/);
  const other = await go(film([scene('s1')]), ['--model', 'happywan']);
  assert.equal(other.last.model, 'happywan');
  fs.rmSync(path.join(f.out, 's1.mp4'));
  const tried = await go(f, ['--model', 'seedance', '--yes', 'true']);
  assert.doesNotMatch(tried.orders[0].args.join(' '), /--fine/);
});
