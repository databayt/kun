#!/usr/bin/env node
/**
 * clip — one moving shot through the Hub's paid lane (/api/machine/clip, OpenRouter), for a person or an agent.
 *
 *   echo "<prompt>" | node ~/kun/scripts/clip.mjs --model seedance --seconds 5 --ratio 9:16 --out <dir> [--first <picture>] [--last <picture>]
 *                                                 [--sound true] [--fine true] [--name s03]
 *   node ~/kun/scripts/clip.mjs --price true --model seedance --seconds 5 [--sound true] [--fine true]     what it costs; sends nothing
 *   node ~/kun/scripts/clip.mjs --resume <clip-….json>                               a clip that was still being made
 *
 * The Hub holds the key and meters the money: $25 a month for the team, 40 clips a day per person (D-20261230-clip-lane-cap).
 *
 *   model    seconds   shapes          a second, 720p   own sound   --fine (1080p)
 *   seedance 4 to 30   16:9 9:16 1:1   $0.25            yes         $0.62     the best picture here: finals
 *   seedance-flash     the same shapes $0.10            yes         $0.20     its cheaper tier: tries
 *   wan      2 to 30   16:9 9:16 1:1   $0.10            yes         $0.20
 *   hailuo   5 to 15   16:9 9:16 1:1   $0.08 (768p)     no          no
 *   veo      4, 6, 8   16:9 9:16       $0.03            $0.05       no
 *
 * --first and --last are the pictures the shot opens and ends on: a drawing or a picture of a place, never a photograph of a
 * person, and it must already sit in the --out folder. Silent unless --sound true.
 * Two rules are checked before anything is sent, and a no is final (exit 75):
 *   - the project's brand/kit.json must allow `clip-<model>` (both Seedances are `clip-seedance`) when it has a list (scripts/lib/brand-guard.mjs);
 *   - a film (~/media/_projects/<ID>/) makes no clip before a person has signed its script and then its look, which is judged
 *     on cheap stills: `produce approve <ID> --gate script`, `--gate look`.
 *
 * As soon as the clip is started a small file, <name>-….json, keeps its ticket. If this stops or the computer sleeps, the clip
 * goes on being made and is already paid for: --resume that file, do not order it again.
 * The last line is one JSON: {"ok":true,"file":"/abs/s03-….mp4","model":"…","costUsd":0.53}
 * or {"ok":false,"error":"…","resume":"/abs/….json"}. Exit 0 a clip · 1 failed · 75 a no, or not ready yet (`resume` is there).
 * Env: KUN_HUB_URL, KUN_MACHINE_TOKEN.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { pathToFileURL } from 'url';
import { filmOf, guardRenderer } from './lib/brand-guard.mjs';
import { machineToken, reference } from './picture.mjs';
import { guardPrompt, Refused } from './web/ask-lib.mjs';

/** The Hub's own table (src/lib/machine/clip.ts → CLIPS) decides; this copy only says the price before anything is sent. */
export const PRICES = {
  seedance: { silent: 0.25272, sound: 0.25272, fine: 0.62208 },
  'seedance-flash': { silent: 0.10152, sound: 0.10152, fine: 0.20412 },
  wan: { silent: 0.1, sound: 0.1, fine: 0.2 },
  hailuo: { silent: 0.08, sound: null, fine: null },
  veo: { silent: 0.03, sound: 0.05, fine: null },
};
/** The name a brand's kit knows: both Seedance tiers are one maker on one set of terms. */
const rendererOf = (model) => `clip-${model.replace(/-flash$/, '')}`;
const FEE = 1.055;
const VALUES = ['--model', '--seconds', '--ratio', '--out', '--first', '--last', '--name', '--resume'];
const SWITCHES = ['--sound', '--fine', '--price'];
const WHY = {
  cap: "the team's $25 for clips is spent this month",
  daily: 'your 40 clips for today are used',
  unavailable: 'the paid clip lane is not available: no key on the Hub, no team profile for this login, or no provider of this model accepts our no-training rule',
  refused: 'the provider refused the prompt or the picture',
  bad_request: 'this model does not make this clip (seconds, shape, sound or 1080p), or the prompt is over 4,000 characters',
  gone: 'the provider has deleted the file',
  failed: 'the provider did not make the clip',
};
const SAID_NO = new Set(['cap', 'daily', 'unavailable']);
const EVERY_MS = 10_000;
const WAIT_MS = 15 * 60_000;

/** List price with the card fee, or null when the model does not offer it. */
export function priceUsd({ model, seconds, sound, fine }) {
  const p = PRICES[model];
  const rate = fine ? p.fine : sound ? p.sound : p.silent;
  return rate === null || (fine && sound && p.sound === null) ? null : Math.round(rate * seconds * FEE * 1000) / 1000;
}

/** A film's clips wait for two signatures: throws with the command that opens the gate. */
export function guardGates(folder, home) {
  const film = filmOf(folder, home);
  if (!film) return;
  const { id = path.basename(film.dir), version, approvals = [] } = film.project;
  for (const gate of ['script', 'look']) {
    if (approvals.some((a) => a.gate === gate && a.version === version)) continue;
    // A daily series is signed once per card template, outside the film: only the ledger can read that.
    if (film.project.series && seriesSigned(id, gate)) continue;
    throw new Error(`${gate}: the ${gate} of ${id} ${version ?? ''} is not signed, and no clip is made before it is. A person signs it: produce approve ${id} --gate ${gate} --version ${version} --by <login>`);
  }
}
function seriesSigned(id, gate) {
  try {
    const ledger = new URL('../.claude/skills/produce/scripts/produce.mjs', import.meta.url).pathname;
    return JSON.parse(execFileSync(process.execPath, [ledger, 'status', id, '--json'], { encoding: 'utf8' })).gates?.[gate] != null;
  } catch {
    return false;
  }
}

export async function run(argv, { env = process.env, fetch: send = fetch, stdin = () => fs.readFileSync(0, 'utf8'), print = (s) => console.log(s), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), cwd = process.cwd(), home = os.homedir() } = {}) {
  const done = (code, body) => (print(JSON.stringify(body)), code);
  const no = (error, more) => done(75, { ok: false, error, ...more });
  const bad = (error, more) => done(1, { ok: false, error, ...more });
  const a = {};
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (![...VALUES, ...SWITCHES].includes(flag) || value === undefined || (SWITCHES.includes(flag) && value !== 'true')) return bad(`bad argument ${flag}`);
    a[flag.slice(2)] = value;
  }

  const hub = `${env.KUN_HUB_URL || 'https://kun.databayt.org'}/api/machine/clip`;
  const ask = async (url, init = {}) => {
    const res = await send(url, { signal: AbortSignal.timeout(150_000), ...init, headers: { authorization: `Bearer ${machineToken(env)}`, ...init.headers } });
    if (res.status === 401) throw Object.assign(new Error('login: the Hub does not accept this computer; sign in to the Kun app again'), { no: true });
    if (res.status === 404) throw Object.assign(new Error('unavailable: the Hub has not been deployed with the clip route yet'), { no: true });
    if (res.ok) return res;
    const code = (await res.json().catch(() => null))?.error;
    const word = WHY[code] ? code : 'failed';
    throw Object.assign(new Error(`${word}: ${WHY[word]}`), { no: SAID_NO.has(word), code: word });
  };

  let note; // the file that keeps the ticket
  if (a.resume) {
    note = path.resolve(cwd, a.resume);
    try {
      if (!JSON.parse(fs.readFileSync(note, 'utf8')).ticket) throw new Error('it holds no ticket');
    } catch (e) {
      return bad(`${note} is not a started clip: ${e.message}`);
    }
  } else {
    if (!PRICES[a.model]) return bad(`--model is one of ${Object.keys(PRICES).join(', ')}`);
    const seconds = Number(a.seconds);
    if (!Number.isInteger(seconds) || seconds < 1) return bad('--seconds is a whole number');
    const listUsd = priceUsd({ model: a.model, seconds, sound: a.sound, fine: a.fine });
    if (listUsd === null) return bad(`${a.model} does not offer ${a.fine ? '1080p' : 'sound'}`);
    if (a.price) return done(0, { ok: true, model: a.model, seconds, listUsd });
    if (!a.out || !a.ratio) return bad('--out and --ratio are required');
    if (a.name && !/^[\w-]{1,60}$/.test(a.name)) return bad('--name is letters, digits, - and _');
    const out = path.resolve(cwd, a.out);
    // The project's own rules come first: nothing has been read or sent yet.
    try {
      guardRenderer(rendererOf(a.model), [out, cwd], home);
      guardGates(out, home);
    } catch (e) {
      return no(e.message);
    }
    const body = { model: a.model, seconds, ratio: a.ratio, ...(a.sound ? { sound: true } : {}), ...(a.fine ? { fine: true } : {}) };
    try {
      for (const k of ['first', 'last']) if (a[k]) body[k] = reference(path.resolve(cwd, a[k]), out);
      body.prompt = String(stdin()).trim();
      if (!body.prompt) return bad('empty prompt');
      guardPrompt(body.prompt);
    } catch (e) {
      if (e instanceof Refused || /^reference /.test(e.message)) return bad(e.message);
      throw e;
    }
    if (!machineToken(env)) return no('login: this computer has no Kun token; sign in to the Kun app');
    let started;
    try {
      started = await (await ask(hub, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
    } catch (e) {
      return (e.no ? no : bad)(e.message);
    }
    fs.mkdirSync(out, { recursive: true });
    note = path.join(out, `${a.name ?? 'clip'}-${Date.now()}.json`);
    fs.writeFileSync(note, `${JSON.stringify({ ticket: started.ticket, model: started.model, seconds, ratio: a.ratio, listUsd, prompt: body.prompt, first: a.first && path.basename(a.first), last: a.last && path.basename(a.last) }, null, 2)}\n`);
  }

  const job = JSON.parse(fs.readFileSync(note, 'utf8'));
  const file = note.replace(/\.json$/, '.mp4');
  if (fs.existsSync(file)) return done(0, { ok: true, file, model: job.model, costUsd: job.costUsd });
  const at = `${hub}?ticket=${encodeURIComponent(job.ticket)}`;
  const later = (why) => no(`${why}; it is paid for, so resume it and do not order it again`, { resume: note });
  let state;
  for (let waited = 0; ; waited += EVERY_MS) {
    try {
      state = await (await ask(at)).json();
    } catch (e) {
      if (e.no) return no(e.message, { resume: note });
      if (e.code === 'bad_request') return bad('the Hub does not know this ticket: another person started this clip, or the key was changed');
      state = { state: 'running' }; // the network, or the provider, for a moment
    }
    if (state.state !== 'running') break;
    if (waited >= WAIT_MS) return later('the clip is still being made');
    await sleep(EVERY_MS);
  }
  const cost = state.costMicroUsd === undefined ? {} : { costUsd: state.costMicroUsd / 1e6 };
  if (state.state === 'failed') {
    // Marked, so a film's run orders this shot anew and does not wait on it again.
    fs.writeFileSync(note, `${JSON.stringify({ ...job, ...cost, failed: true }, null, 2)}\n`);
    return bad(`failed: ${WHY.failed}`, cost);
  }
  try {
    const res = await ask(`${at}&file=1`, { signal: AbortSignal.timeout(280_000) });
    const bytes = Buffer.from(await res.arrayBuffer());
    // An mp4 says `ftyp` at byte 4. Half a file or an error page is not kept under the clip's name.
    if (bytes.toString('latin1', 4, 8) !== 'ftyp' || (Number(res.headers.get('content-length')) || bytes.length) !== bytes.length) return later('the file did not arrive whole');
    fs.writeFileSync(`${file}.part`, bytes);
    fs.renameSync(`${file}.part`, file);
  } catch (e) {
    return e.code === 'gone' ? bad(e.message, cost) : later(`the file could not be fetched (${e.message})`);
  }
  fs.writeFileSync(note, `${JSON.stringify({ ...job, ...cost }, null, 2)}\n`);
  return done(0, { ok: true, file, model: job.model, ...cost });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then((c) => (process.exitCode = c));
}
