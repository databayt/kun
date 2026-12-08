#!/usr/bin/env node

/**
 * bus/image — one picture through a web image seat, for Kun Machine's bus (contract.image_script).
 *
 *   node scripts/bus/image.mjs --seat gemini --ratio 16:9 --out <dir>     (the prompt on stdin)
 *
 * Writes a one-job pack (<dir>/pack.json) and runs media-run.mjs on it with --once --seats <seat>: one pass, never
 * waits for a limit or a locked screen, and it draws in the vault Chrome's hidden page (no window comes to the front).
 * Prints media-run's event lines, then ONE JSON last line:
 *   {"ok":true,"file":"/abs/picture.jpg","seat":"gemini"}   or   {"ok":false,"error":"login: ...","seat":"gemini"}
 * Exit: 0 a picture · 1 failed · 75 the seat said no (the error starts login: or limit:).
 * Env KUN_MEDIA_RUN replaces the media-run.mjs path (tests).
 */

import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';
import { SEATS as IMAGE_SEATS } from '../lib/media-pack.mjs';
import { guardPrompt, Refused } from '../web/ask-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'];
export const PICTURE = 'picture.jpg';

function parse(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!['--seat', '--ratio', '--out'].includes(k)) throw new Error(`unknown argument ${k}`);
    a[k.slice(2)] = argv[++i];
    if (a[k.slice(2)] === undefined) throw new Error(`${k} needs a value`);
  }
  if (!a.seat) throw new Error('--seat is required');
  if (!IMAGE_SEATS.includes(a.seat)) throw new Error(`seat "${a.seat}" is not one of ${IMAGE_SEATS.join(', ')}`);
  if (a.ratio && !RATIOS.includes(a.ratio)) throw new Error(`ratio "${a.ratio}" is not one of ${RATIOS.join(' ')}`);
  if (!a.out) throw new Error('--out is required');
  return a;
}

// media-run's event lines (one JSON per line) -> the one answer
export function outcome(events, seat, file) {
  const ok = events.find((e) => e.status === 'ok' && (e.file || file));
  if (ok) return { ok: true, file: path.resolve(ok.file || file), seat };
  const said = (pred) => events.filter(pred).at(-1);
  const limited = said((e) => e.status === 'limited');
  if (limited) return { ok: false, seat, error: `limit: ${seat} reached its limit${limited.resetsAt ? ` (resets ${limited.resetsAt})` : ''}${limited.error ? `: ${String(limited.error).slice(0, 160)}` : ''}` };
  const login = said((e) => e.error === 'needs login' || /needs login/.test(e.error || ''));
  if (login) return { ok: false, seat, error: `login: ${seat} needs a sign-in in the vault Chrome` };
  const failed = said((e) => e.error);
  if (failed) return { ok: false, seat, error: String(failed.error).split('\n')[0].slice(0, 300) };
  return { ok: false, seat, error: 'the picture was not made: no vault Chrome on :9222, the screen is locked, or the Mac is low on disk or memory' };
}

export async function run(argv, { stdin = () => fs.readFileSync(0, 'utf8'), print = (s) => console.log(s), env = process.env } = {}) {
  let a;
  try { a = parse(argv); } catch (e) { print(JSON.stringify({ ok: false, error: e.message })); return 1; }
  const prompt = String(stdin()).trim();
  if (!prompt) { print(JSON.stringify({ ok: false, seat: a.seat, error: 'empty prompt' })); return 1; }
  try { guardPrompt(prompt); } catch (e) {
    if (e instanceof Refused) { print(JSON.stringify({ ok: false, seat: a.seat, error: e.message })); return 1; }
    throw e;
  }
  const dir = path.resolve(a.out);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pack.json'), JSON.stringify({ title: 'bus image', jobs: [{ id: '01', title: 'bus image', prompt, ...(a.ratio ? { ratio: a.ratio } : {}), save: PICTURE, kind: 'image', prefer: a.seat }] }, null, 2));
  const mediaRun = env.KUN_MEDIA_RUN || path.join(HERE, '../media-run.mjs');
  const code = await new Promise((resolve) => {
    // --only 01 runs the job even if a picture is already there; --once never waits for a reset or a locked screen
    const p = spawn(process.execPath, [mediaRun, dir, '--once', '--seats', a.seat, '--only', '01'], { stdio: ['ignore', 'pipe', 'inherit'], env });
    const events = [];
    let buf = '';
    const line = (l) => { l = l.trim(); if (!l) return; print(l); try { events.push(JSON.parse(l)); } catch {} };
    p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); } });
    const stop = () => p.kill('SIGTERM');
    process.once('SIGTERM', stop); process.once('SIGINT', stop);
    p.on('error', (e) => { events.push({ error: `could not start media-run: ${e.message}` }); resolve({ events, code: 1 }); });
    p.on('close', (c) => { if (buf.trim()) line(buf); process.removeListener('SIGTERM', stop); process.removeListener('SIGINT', stop); resolve({ events, code: c }); });
  });
  const res = outcome(code.events, a.seat, path.join(dir, PICTURE));
  if (res.ok && !fs.existsSync(res.file)) { res.ok = false; res.error = 'the picture file is missing'; delete res.file; }
  print(JSON.stringify(res));
  return res.ok ? 0 : /^(login|limit):/.test(res.error) ? 75 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.log(JSON.stringify({ ok: false, error: e.message })); process.exit(1); });
}
