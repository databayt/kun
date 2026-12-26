#!/usr/bin/env node
/**
 * picture — one picture through the Hub's paid lane (POST /api/machine/image, OpenRouter), for a person or an agent.
 *
 *   echo "<prompt>" | node ~/kun/scripts/picture.mjs [--ratio 16:9] --out <dir>
 *
 * The Hub holds the key and meters the money: $20 a month for the team, 10 pictures a day per person
 * (D-20261226-openrouter-image-cap). This computer only sends its Kun token.
 * The last line is one JSON: {"ok":true,"file":"/abs/picture.png","model":"…","costUsd":0.056}
 * or {"ok":false,"error":"…"}. Exit 0 a picture · 1 failed · 75 the lane said no (cap, daily, unavailable, sign-in).
 * The free seats are scripts/bus/image.mjs --seat chatgpt|gemini. Env: KUN_HUB_URL, KUN_MACHINE_TOKEN.
 * A project whose brand/kit.json does not allow `openrouter` is refused (exit 75) before anything is sent:
 * the project is the one --out sits in, then the folder the command began in (scripts/lib/brand-guard.mjs).
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { pathToFileURL } from 'url';
import { guardRenderer } from './lib/brand-guard.mjs';
import { guardPrompt, Refused } from './web/ask-lib.mjs';

const RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'];
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const WHY = {
  cap: "the team's $20 for this month is spent",
  daily: 'your 10 pictures for today are used',
  unavailable: 'the paid picture lane is not available (no key on the Hub, or no team profile for this login)',
  refused: 'the provider refused the prompt',
  failed: 'no picture came back',
  bad_request: 'the prompt is empty or too long',
};
const SAID_NO = new Set(['cap', 'daily', 'unavailable']);

// The same token the `kun` MCP server and the Kun app use.
function machineToken(env) {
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
  const a = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!['--ratio', '--out'].includes(argv[i]) || argv[i + 1] === undefined) return done(1, { ok: false, error: `bad argument ${argv[i]}` });
    a[argv[i].slice(2)] = argv[i + 1];
  }
  if (!a.out) return done(1, { ok: false, error: '--out is required' });
  if (a.ratio && !RATIOS.includes(a.ratio)) return done(1, { ok: false, error: `ratio "${a.ratio}" is not one of ${RATIOS.join(' ')}` });
  // The project's own rule comes first: a no here is final, and nothing has been read or sent yet.
  try {
    guardRenderer('openrouter', [path.resolve(a.out), cwd], home);
  } catch (e) {
    return done(75, { ok: false, error: e.message });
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
      body: JSON.stringify({ prompt, ...(a.ratio ? { ratio: a.ratio } : {}) }),
      signal: AbortSignal.timeout(180_000),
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
  return done(0, { ok: true, file, model: body.model, costUsd: body.costMicroUsd / 1e6 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then((c) => (process.exitCode = c));
}
