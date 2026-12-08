#!/usr/bin/env node

/**
 * bus/live — the live test of the chat bus. It runs INSIDE a run that Kun Machine started (it needs KUN_BUS_RUN):
 * ask the app's agent for it in the chat ("run node ~/kun/scripts/bus/live.mjs"), or from a Claude run in the app.
 *
 *   node scripts/bus/live.mjs [--only codex,claude,seat,image,post] [--image] [--post] [--wait <s>]
 *
 * Lane by lane, one at a time (never parallel: seats have limits and this Mac has little memory). Each agent target
 * and one web seat get "Reply with exactly this word: <random>" and pass when the answer holds the word.
 *   --only   run just these lanes: agent ids (claude codex agy opencode hermes), `seat`, `image`, `post`
 *   --image  add one picture through the first image seat (a seat ask: off by default)
 *   --post   add one bus_post to the chat; look for the word in the chat (the app does not answer a post)
 * Prints one line per lane: pass / fail / skipped, with the reason. Exit 0 when nothing failed, 1 otherwise.
 * A lane that is signed out, at its limit or busy is `skipped` (not tested), not `fail`.
 */

import crypto from 'crypto';
import fs from 'fs';
import { pathToFileURL } from 'url';
import { busAsk, busResult, busPost, busReady, targets } from './lib.mjs';
import { busRun, ask } from '../web/ask-lib.mjs';

const word = () => `kun${crypto.randomBytes(4).toString('hex')}`;
const PROMPT = (w) => `Reply with exactly this word: ${w}`;
const said = (text, w) => String(text ?? '').includes(w);

// A pending answer is collected here: the call returned an id after its wait, so poll until it lands or the budget ends.
async function collect(r, { budgetMs, pollMs = 1000 }) {
  const t0 = Date.now();
  while (r.pending && Date.now() - t0 < budgetMs) {
    await new Promise((s) => setTimeout(s, pollMs));
    r = busResult(r.id);
  }
  return r;
}
const why = (r) => (r.pending ? `no answer in time (id ${r.id}${r.note ? `; ${r.note}` : ''})` : r.error);
const notTested = (r) => !!r && (r.parked || /^(login|limit|busy):/.test(r.error || ''));

export async function main(argv, { out = console.log, askSeat = ask, pollMs = 1000 } = {}) {
  const a = { only: null, image: false, post: false, wait: 100 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--image') a.image = true;
    else if (k === '--post') a.post = true;
    else if (k === '--only') a.only = String(argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (k === '--wait') a.wait = Number(argv[++i]);
    else throw new Error(`unknown argument ${k} (--only <lanes> --image --post --wait <s>)`);
  }
  const rows = [];
  const row = (lane, status, detail) => { rows.push({ lane, status }); out(`${status.padEnd(7)} ${lane.padEnd(16)} ${detail}`); };

  const bad = busReady();
  if (bad) { out(`skipped: the whole bus: ${bad}`); return 1; }
  if (!busRun()) { out('skipped: the whole bus: KUN_BUS_RUN is not set, so this is not a run Kun Machine started. Start it from an agent chat in the app.'); return 1; }
  const t = targets();
  if (!t.ok) { out(`skipped: the whole bus: ${t.error}`); return 1; }

  const want = (lane) => !a.only || a.only.includes(lane);
  const waitMs = a.wait * 1000;
  for (const ag of t.agents) {
    const lane = `agent:${ag.id}`;
    if (!want(ag.id) && !want(lane)) continue;
    const w = word();
    const mode = ag.modes?.includes('review') ? 'review' : 'work';
    let r = await busAsk({ target: lane, prompt: PROMPT(w), mode, waitMs });
    r = await collect(r, { budgetMs: waitMs * 2, pollMs });
    if (r.ok) row(lane, said(r.text, w) ? 'pass' : 'fail', said(r.text, w) ? `answered ${w}` : `answer did not hold ${w}: ${String(r.text).slice(0, 80)}`);
    else row(lane, notTested(r) ? 'skipped' : 'fail', why(r));
  }

  if (want('seat')) {
    const w = word();
    const r = await askSeat({ seat: 'auto', prompt: PROMPT(w), waitMs });
    if (r.ok) row('seat', said(r.text, w) ? 'pass' : 'fail', said(r.text, w) ? `${r.seat} answered ${w}` : `${r.seat}: answer did not hold ${w}`);
    else if (r.pending) row('seat', 'fail', `no answer in time (id ${r.id})`);
    else row('seat', r.parked || /^(login|limit):/.test(r.error || '') ? 'skipped' : 'fail', r.error);
  } else if (!a.only) row('seat', 'skipped', 'not asked');

  if (a.image && want('image')) {
    const seat = t.images[0]?.id;
    if (!seat) row('image', 'skipped', 'the app lists no image seat');
    else {
      let r = await busAsk({ target: `image:${seat}`, prompt: 'A plain white cube on a grey desk, soft window light', ratio: '1:1', waitMs });
      r = await collect(r, { budgetMs: waitMs * 3, pollMs });
      if (r.ok) { const f = r.files?.[0]; row(`image:${seat}`, f && fs.existsSync(f) ? 'pass' : 'fail', f && fs.existsSync(f) ? f : `the reply names no file on disk (${JSON.stringify(r.files)})`); }
      else row(`image:${seat}`, notTested(r) ? 'skipped' : 'fail', why(r));
    }
  } else if (!a.only) row('image', 'skipped', 'add --image to make one picture');

  if (a.post && want('post')) {
    const w = word();
    const r = await busPost({ title: 'bus live test', body: `Live test of bus_post: ${w}` });
    row('post', r.ok ? 'pass' : 'fail', r.ok ? `sent; look for ${w} in the chat (the app does not answer a post)` : r.error);
  } else if (!a.only) row('post', 'skipped', 'add --post to put one line in the chat');

  const f = rows.filter((x) => x.status === 'fail').length;
  out(`${rows.filter((x) => x.status === 'pass').length} pass · ${f} fail · ${rows.filter((x) => x.status === 'skipped').length} skipped`);
  return f ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`live: ${e.message}`); process.exit(1); });
}
