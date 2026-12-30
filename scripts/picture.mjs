#!/usr/bin/env node
/**
 * picture — one picture through the Hub's paid lane (POST /api/machine/image, OpenRouter), for a person or an agent.
 *
 *   echo "<prompt>" | node ~/kun/scripts/picture.mjs [--model gpt] [--ratio 16:9] [--large true] [--background transparent] [--ref <picture>]… --out <dir>
 *
 * The Hub holds the key and meters the money: $25 a month for the team, 200 pictures a day per person
 * (D-20261226-openrouter-image-cap). This computer only sends its Kun token.
 * The last line is one JSON: {"ok":true,"file":"/abs/picture.png","model":"…","costUsd":0.056}
 * or {"ok":false,"error":"…"}. Exit 0 a picture · 1 failed · 75 the lane said no (cap, daily, unavailable, sign-in).
 * The free seats are scripts/bus/image.mjs --seat chatgpt|gemini. Env: KUN_HUB_URL, KUN_MACHINE_TOKEN.
 * A project whose brand/kit.json does not allow `openrouter` is refused (exit 75) before anything is sent:
 * the project is the one --out sits in, then the folder the command began in (scripts/lib/brand-guard.mjs).
 *
 * In a film's folder nothing is paid for before a person signed its script: draw drafts on a free seat.
 *
 * --model: gpt (GPT Image 2.6, the default), nano (Nano Banana 3), seedream, muse, flux, mai, qwen, grok, recraft, krea, minimax
 * or riverflow: src/lib/machine/media-models.json. Each maker is a separate yes in a project's kit (`openrouter-nano`, …), and
 * --large and --background are gpt's alone.
 * --large true: twice the edge (3:2 is 3072 x 2048), for a sheet that is cut up. It costs more.
 * --background transparent: a PNG with no ground behind the figure.
 * --ref <picture>, up to 3: a picture the new one should follow, such as a character's sheet. Its bytes go to the
 * provider, so it is a drawing and never a photograph of a person. It must already sit in the --out folder: something
 * this lane drew there, or that a person put there on purpose.
 * A Hub older than these two drops them without a word. Its answer does not say them back, so the JSON carries a
 * "warning" and the picture is kept: it was paid for.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { pathToFileURL } from 'url';
import { guardRenderer, MEDIA } from './lib/brand-guard.mjs';
import { scriptSigned } from './lib/film-ready.mjs';
import { guardPrompt, Refused } from './web/ask-lib.mjs';

const RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'];
const MODELS = MEDIA.images;
const FLAGS = ['--model', '--ratio', '--large', '--out', '--background', '--ref'];
// The contract's IMAGE_REF_B64_MAX as bytes of file (three quarters of the base64 length).
const REF_BYTES_MAX = 2_250_000;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const WHY = {
  cap: "the team's $25 for this month is spent",
  daily: 'your 200 pictures for today are used',
  unavailable: 'the paid picture lane is not available (no key on the Hub, or no team profile for this login)',
  refused: 'the provider refused the prompt',
  failed: 'no picture came back',
  bad_request: 'the prompt is empty or too long',
};
const SAID_NO = new Set(['cap', 'daily', 'unavailable']);

/** One reference as base64. It must be a picture, small enough, and already in the folder the new one goes to. */
export function reference(file, dir) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`reference ${file} is not a file`);
  const rel = fs.existsSync(dir) ? path.relative(fs.realpathSync(dir), fs.realpathSync(file)) : '..';
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`reference ${file} is not in ${dir}: a reference is a picture already in the folder you draw into`);
  const bytes = fs.readFileSync(file);
  if (bytes.length > REF_BYTES_MAX) throw new Error(`reference ${file} is over ${REF_BYTES_MAX / 1e6} MB: make it smaller first`);
  const b64 = bytes.toString('base64');
  if (!/^(iVBOR|\/9j\/|UklGR)/.test(b64)) throw new Error(`reference ${file} is not a PNG, a JPEG or a WebP`);
  return b64;
}

// The same token the `kun` MCP server and the Kun app use.
export function machineToken(env) {
  if (env.KUN_MACHINE_TOKEN) return env.KUN_MACHINE_TOKEN;
  try {
    const out = execFileSync('bash', [path.join(os.homedir(), '.claude/bin/kun-mcp-headers.sh')], { encoding: 'utf8' });
    return JSON.parse(out).Authorization?.replace(/^Bearer /, '') ?? '';
  } catch {
    return '';
  }
}

export async function run(argv, { env = process.env, fetch: send = fetch, stdin = () => fs.readFileSync(0, 'utf8'), print = (s) => console.log(s), cwd = process.cwd(), home } = {}) {
  const done = (code, body) => (print(JSON.stringify(body)), code);
  const a = { ref: [], model: 'gpt' };
  for (let i = 0; i < argv.length; i += 2) {
    if (!FLAGS.includes(argv[i]) || argv[i + 1] === undefined) return done(1, { ok: false, error: `bad argument ${argv[i]}` });
    if (argv[i] === '--ref') a.ref.push(argv[i + 1]);
    else a[argv[i].slice(2)] = argv[i + 1];
  }
  if (!a.out) return done(1, { ok: false, error: '--out is required' });
  if (a.ratio && !RATIOS.includes(a.ratio)) return done(1, { ok: false, error: `ratio "${a.ratio}" is not one of ${RATIOS.join(' ')}` });
  if (!MODELS[a.model]) return done(1, { ok: false, error: `--model is one of ${Object.keys(MODELS).join(', ')}` });
  if (a.model !== 'gpt' && (a.large || a.background)) return done(1, { ok: false, error: `${a.model} takes no --large and no --background: use gpt for those` });
  if (a.ratio && !MODELS[a.model].ratios.includes(a.ratio)) return done(1, { ok: false, error: `${a.model} does not draw ${a.ratio}` });
  if (a.large && a.large !== 'true') return done(1, { ok: false, error: `large "${a.large}" is not true` });
  if (a.background && a.background !== 'transparent') return done(1, { ok: false, error: `background "${a.background}" is not transparent, the one ground to ask for` });
  if (a.ref.length > MODELS[a.model].refs) return done(1, { ok: false, error: `${a.ref.length} reference pictures; ${a.model} takes at most ${MODELS[a.model].refs}` });
  // The project's own rule comes first: a no here is final, and nothing has been read or sent yet.
  try {
    guardRenderer(MODELS[a.model].kit, [path.resolve(a.out), cwd], home);
    scriptSigned(path.resolve(a.out), home);
  } catch (e) {
    return done(75, { ok: false, error: e.message });
  }
  // Only now, after the project's yes: a reference is read from the disk and will leave this computer.
  let refs;
  try {
    refs = a.ref.map((file) => reference(path.resolve(cwd, file), path.resolve(a.out)));
  } catch (e) {
    return done(1, { ok: false, error: e.message });
  }
  const prompt = String(stdin()).trim();
  if (!prompt) return done(1, { ok: false, error: 'empty prompt' });
  try {
    guardPrompt(prompt);
  } catch (e) {
    if (e instanceof Refused) return done(1, { ok: false, error: e.message });
    throw e;
  }
  const token = machineToken(env);
  if (!token) return done(75, { ok: false, error: 'login: this computer has no Kun token; sign in to the Kun app' });

  let res;
  try {
    res = await send(`${env.KUN_HUB_URL || 'https://kun.databayt.org'}/api/machine/image`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ prompt, ...(a.model === 'gpt' ? {} : { model: a.model }), ...(a.ratio ? { ratio: a.ratio } : {}), ...(a.large ? { large: true } : {}), ...(a.background ? { background: a.background } : {}), ...(refs.length ? { refs } : {}) }),
      signal: AbortSignal.timeout(a.large ? 300_000 : 180_000),
    });
  } catch (e) {
    return done(1, { ok: false, error: `the Hub did not answer: ${e.message}` });
  }
  const body = await res.json().catch(() => null);
  if (res.status === 401) return done(75, { ok: false, error: 'login: the Hub does not accept this computer; sign in to the Kun app again' });
  if (res.status === 404) return done(75, { ok: false, error: 'unavailable: the Hub has not been deployed with the picture route yet' });
  if (!res.ok || !body?.b64) {
    const code = WHY[body?.error] ? body.error : 'failed';
    return done(SAID_NO.has(code) ? 75 : 1, { ok: false, error: `${code}: ${WHY[code]}` });
  }
  const dir = path.resolve(a.out);
  fs.mkdirSync(dir, { recursive: true });
  // never over an earlier paid picture
  const file = path.join(dir, `picture-${Date.now()}.${EXT[body.mediaType] ?? 'png'}`);
  fs.writeFileSync(file, Buffer.from(body.b64, 'base64'));
  // What the Hub says it sent on. An older Hub says neither, and drew from the words alone.
  const dropped = [refs.length && body.refs !== refs.length && 'the reference pictures', a.background && !body.transparent && 'the transparent ground', a.large && !body.large && 'the large size', a.model !== 'gpt' && body.model !== MODELS[a.model].id && a.model].filter(Boolean);
  const warning = dropped.length ? { warning: `the Hub drew without ${dropped.join(' and ')}: it has not been deployed with them yet` } : {};
  return done(0, { ok: true, file, model: body.model, costUsd: body.costMicroUsd / 1e6, ...(refs.length ? { refs: body.refs ?? 0 } : {}), ...(a.background ? { transparent: body.transparent === true } : {}), ...warning });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then((c) => (process.exitCode = c));
}
