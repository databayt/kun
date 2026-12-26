#!/usr/bin/env node

/**
 * gemini-web — run a Nano Banana pack in the Gemini app, in the session-vault Chrome, on Abdout's own plan, at $0.
 *
 * Why this exists: the Gemini API key gets `limit: 0` on every image model until billing is on, and generation is
 * never paid for (Abdout, 2026-10-07). Antigravity's image tool (agy-image.mjs) waits on an account check. The
 * Gemini app itself works: the session-vault Chrome (~/.claude/bin/chrome-debug.sh, CDP on :9222) is signed in to
 * the Google plan that has Nano Banana. This drives that app the way he does by hand: attach the files in order,
 * choose Create image and the shape, paste the prompt, send, and save the full-size result (2K, 2752 x 1536 at
 * 16:9). Claude then checks each result by eye (/higgs pack mode).
 *
 * Usage:
 *   node scripts/gemini-web.mjs <pack-dir> [--only 06,07] [--force] [--dry-run]
 *   node scripts/gemini-web.mjs <pack-dir> --fix 02 --note "<what to change>"
 *     (--fix sends the note as a follow-up in that job's last chat and saves the new image over its result)
 *   node scripts/gemini-web.mjs <pack-dir> --fetch 06 [--chat <url>]
 *     (--fetch saves the newest image already in that job's chat, without making a new one)
 *
 * <pack-dir>/pack.json is the contract in lib/media-pack.mjs. One JSON line per job, appended to runs.jsonl with
 * the chat's address. Exit 0 = every job ok or skipped · 1 = a job failed · 2 = stopped: the plan's image limit
 * (the line says when it resets) or no signed-in vault Chrome.
 *
 * Local only: it drives a personal seat at a person's pace, one picture at a time; never behind a server.
 */

import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright-core';
import { quietPage } from './lib/vault-page.mjs';
import { guardRenderer } from './lib/brand-guard.mjs';
import { home, loadPack, log, lastChat, plan, print } from './lib/media-pack.mjs';
import gemini from './media-seats/gemini.mjs';
import { CDP } from './media-seats/common.mjs';

// The per-job logic lives in media-seats/gemini.mjs (the seat adapter); this is its single-seat CLI.
// The supervisor that fails over between seats and resumes after a limit is scripts/media-run.mjs.
class Stop extends Error {} // the account or the plan says no: end the whole run
const ctxOf = (dir) => ({ dir });
// An adapter result that says 'limited' ends the whole run, exactly as the old inline Stop did.
const settle = (r) => {
  if (r.status === 'limited') throw new Stop(r.error);
  return r;
};

function parseArgs(argv) {
  const a = { only: null, note: '', fix: null, fetch: null, chat: null, force: false, dry: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${k} needs a value`);
      return v;
    };
    if (k === '--only') a.only = value().split(',').map((s) => s.trim());
    else if (k === '--fix') a.fix = value();
    else if (k === '--fetch') a.fetch = value();
    else if (k === '--chat') a.chat = value();
    else if (k === '--note') a.note = value();
    else if (k === '--force') a.force = true;
    else if (k === '--dry-run') a.dry = true;
    else if (!k.startsWith('--') && !a.dir) a.dir = k;
    else throw new Error(`unknown argument ${k}`);
  }
  return a;
}

// ------------------------------------------------------------------------------------------------
let a;
try {
  a = parseArgs(process.argv.slice(2));
  if (!a.dir) throw new Error('usage: node scripts/gemini-web.mjs <pack-dir> [--only 01,02] [--fix 02 --note "..."] [--fetch 06 [--chat <url>]] [--force] [--dry-run]');
  if (a.fix && !a.note) throw new Error('--fix needs --note "<what to change>"');
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const dir = path.resolve(home(a.dir));
try {
  guardRenderer('gemini', [dir, process.cwd()]);
} catch (e) {
  print({ status: 'refused', error: e.message });
  process.exit(1);
}
const pack = loadPack(dir);

if (a.dry) {
  const { rows, missing } = plan(dir, pack, a.only);
  rows.forEach(print);
  process.exit(missing ? 1 : 0);
}

let browser;
try {
  browser = await chromium.connectOverCDP(CDP, { timeout: 10000 });
} catch {
  print({ status: 'stopped', error: `no vault Chrome on ${CDP}: run bash ~/.claude/bin/chrome-debug.sh` });
  process.exit(2);
}
// A hidden page in the vault: it has the vault's Google login, never shows in the tab strip and
// takes no focus (KUN_BROWSER_SHOW=1 opens an ordinary tab to watch it work). The fixed size
// matters: a page over CDP can open at phone width, and Gemini then serves its phone layout.
const page = await quietPage(browser, { width: 1440, height: 900 });
let code = 0;
try {
  if (a.fix || a.fetch) {
    const id = a.fix || a.fetch;
    const job = pack.jobs.find((j) => j.id === id);
    if (!job) throw new Error(`no job ${id}`);
    const chat = a.chat || lastChat(dir, id, 'gemini');
    const r = settle(a.fix ? await gemini.fix(page, chat, a.note, job, ctxOf(dir)) : await gemini.fetch(page, chat, job, ctxOf(dir)));
    print(r);
    log(dir, r);
    if (r.status === 'failed') code = 1;
  } else {
    for (const job of pack.jobs.filter((j) => !a.only || a.only.includes(j.id))) {
      const dest = path.resolve(dir, home(job.save));
      if (fs.existsSync(dest) && !a.force && !a.only) {
        print({ id: job.id, status: 'skipped', file: dest });
        continue;
      }
      const r = settle(await gemini.run(page, job, ctxOf(dir)));
      print(r);
      log(dir, r);
      if (r.status === 'failed') code = 1;
    }
  }
} catch (e) {
  const r = { status: 'stopped', error: e.message.split('\n')[0] };
  print(r);
  log(dir, r);
  code = e instanceof Stop ? 2 : 1;
} finally {
  await page.close().catch(() => {});
}
process.exit(code); // leaves the vault Chrome and its other tabs as they were
