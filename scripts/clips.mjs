#!/usr/bin/env node
/**
 * clips — every AI shot of one film, from its shot list, in one command.
 *
 *   node ~/kun/scripts/clips.mjs <film ID> [--model seedance-flash]                 what it would make and what it costs; sends nothing
 *   node ~/kun/scripts/clips.mjs <film ID> [--model seedance-flash] --yes true      make them, three at a time
 *   … --only s01-hook,s04-desk     just these scenes     … --fine true     1080p, for the final
 *
 * The model is the one the film's locked plan names (00-plan/07-visual.spec.json: model, quality), else seedance; --model wins. Its flash tier is under half the price: try there, then make the final.
 * A scene of 04-storyboard/shot-list.json is made when its source is `ai`; its prompt is `source.ref`. The clip becomes
 * 05-assets/generated-video/<scene>.mp4, the name the line expects, and clips.json there says of each one that it is illustrative,
 * which model made it and what it cost; the cost also goes to the ledger (`produce cost`). The scene's approved still,
 * 05-assets/images/<scene>.png (or .jpg, .webp), is the frame the clip opens on.
 * Run it again at any time: a scene that has a clip is left alone, one still being made is resumed, one that failed is made anew.
 * To make a scene again, move its .mp4 out of the folder first.
 * Nothing is ordered while any reference or still in the shot list is missing. The script and look gates, the brand's kit and the team's $25 a month are clip.mjs's and the Hub's; the first no stops the rest.
 * The last line is one JSON. Exit 0 all there (or the price) · 1 something failed · 75 a no, or some are still being made.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { pathToFileURL } from 'url';
import { missing } from './lib/film-ready.mjs';
import { CLIPS, priceUsd, run as clip } from './clip.mjs';

const AT_ONCE = 3;

/** The shortest clip that covers the scene (the edit trims it), or null when the scene is too long for the model. */
export function secondsFor(model, wanted) {
  return CLIPS[model].seconds.find((s) => s >= Math.ceil(wanted)) ?? null;
}

/** One row per AI scene: what is there already, and what a new clip would cost. */
export function plan(scenes, files, { model, fine, only, stills = [] }) {
  const rows = scenes.filter((s) => s.source?.type === 'ai' && (!only || only.includes(s.id)));
  return rows.map((s) => {
    const mine = files.filter((f) => f.name.startsWith(`${s.id}-`) && /^\d+\.json$/.test(f.name.slice(s.id.length + 1)));
    if (files.some((f) => f.name === `${s.id}.mp4`)) return { id: s.id, state: 'made', file: `${s.id}.mp4`, usd: 0 };
    const open = mine.filter((f) => f.job?.ticket && !f.job.failed).map((f) => f.name).sort().at(-1);
    if (open) return { id: s.id, state: 'started', file: open, usd: 0 };
    if (s.productClaim) return { id: s.id, state: 'refused', why: 'it says what the product does: record the real screen', usd: 0 };
    if (!/^[\w-]{1,60}$/.test(s.id)) return { id: s.id, state: 'refused', why: 'its id is not letters, digits, - and _', usd: 0 };
    const prompt = String(s.source.ref ?? '').trim();
    if (prompt.length < 40) return { id: s.id, state: 'refused', why: 'source.ref is not a prompt yet', usd: 0 };
    const seconds = secondsFor(model, s.durationS);
    if (seconds === null) return { id: s.id, state: 'refused', why: `${s.durationS} s is too long for ${model}: split the scene`, usd: 0 };
    const first = CLIPS[model].first && ['png', 'jpg', 'jpeg', 'webp'].map((e) => `${s.id}.${e}`).find((n) => stills.includes(n)) || undefined;
    return { id: s.id, state: 'new', seconds, prompt, first, usd: priceUsd({ model, seconds, fine }) };
  });
}

/** The ledger's own record of what a film cost. The clip is kept whatever this says. */
function logCost(id, item, usd) {
  const ledger = new URL('../.claude/skills/produce/scripts/produce.mjs', import.meta.url).pathname;
  execFileSync(process.execPath, [ledger, 'cost', id, '--item', item, '--usd', String(usd)], { stdio: 'ignore' });
}

/** The clip under the line's name, with its record. The dated job file goes with it, so a scene taken out is ordered anew. */
function file(out, scene, said) {
  const kept = path.join(out, `${scene}.mp4`);
  fs.renameSync(said.file, kept);
  fs.rmSync(said.file.replace(/\.mp4$/, '.json'), { force: true });
  const record = path.join(out, 'clips.json');
  const all = fs.existsSync(record) ? JSON.parse(fs.readFileSync(record, 'utf8')) : {};
  all[scene] = { file: `${scene}.mp4`, illustrative: true, model: said.model, costUsd: said.costUsd ?? null, at: new Date().toISOString() };
  fs.writeFileSync(record, `${JSON.stringify(all, null, 2)}\n`);
  return kept;
}

export async function run(argv, { print = (s) => console.log(s), home = os.homedir(), one = clip, log = logCost } = {}) {
  const [id, ...rest] = argv;
  const a = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!['--model', '--yes', '--only', '--fine'].includes(rest[i]) || rest[i + 1] === undefined) return print(JSON.stringify({ ok: false, error: `bad argument ${rest[i]}` })), 1;
    a[rest[i].slice(2)] = rest[i + 1];
  }
  const stop = (error) => (print(JSON.stringify({ ok: false, error })), 1);
  if (!id || !/^[\w-]+$/.test(id)) return stop('usage: clips.mjs <film ID> [--model seedance-flash] [--only a,b] [--fine true] [--yes true]');
  const film = path.join(home, 'media', '_projects', id);
  const spec = path.join(film, '00-plan', '07-visual.spec.json');
  const planned = (fs.existsSync(spec) && JSON.parse(fs.readFileSync(spec, 'utf8')).decisions) || {};
  // The planned quality belongs to the planned model: --model alone is a try, at 720p.
  if (!a.model && planned.quality === '1080p') a.fine ??= 'true';
  a.model ??= planned.model ?? 'seedance';
  if (!CLIPS[a.model]) return stop(`--model is one of ${Object.keys(CLIPS).join(', ')}`);
  if (a.fine && CLIPS[a.model].fine === null) return stop(`${a.model} does not offer 1080p`);
  const out = path.join(film, '05-assets', 'generated-video');
  let project, shots;
  let request = {};
  try {
    project = JSON.parse(fs.readFileSync(path.join(film, 'project.json'), 'utf8'));
    const asked = path.join(film, '01-brief', 'request.json');
    if (fs.existsSync(asked)) request = JSON.parse(fs.readFileSync(asked, 'utf8'));
    shots = JSON.parse(fs.readFileSync(path.join(film, '04-storyboard', 'shot-list.json'), 'utf8'));
  } catch (e) {
    return stop(e.message);
  }
  // The ledger's order (produce.mjs → formatOf), then the shot list's own line. Never guessed: a wrong shape is paid for.
  const ratio = request.ratio ?? project.laneDefaults?.ratio ?? /\b\d+:\d+\b/.exec(shots.format ?? '')?.[0];
  if (!ratio) return stop(`the shape of ${id} is not set: produce set ${id} ratio 9:16`);
  const files = fs.existsSync(out)
    ? fs.readdirSync(out).map((name) => ({ name, job: name.endsWith('.json') ? JSON.parse(fs.readFileSync(path.join(out, name), 'utf8')) : null }))
    : [];
  const images = path.join(film, '05-assets', 'images');
  const stills = fs.existsSync(images) ? fs.readdirSync(images) : [];
  const rows = plan(shots.scenes ?? [], files, { model: a.model, fine: a.fine, only: a.only?.split(','), stills });
  const listUsd = Math.round(rows.reduce((n, r) => n + r.usd, 0) * 1000) / 1000;
  for (const r of rows) print(`${r.id.padEnd(22)} ${r.state.padEnd(8)} ${r.seconds ? `${r.seconds} s  $${r.usd.toFixed(2)}${r.first ? '  opens on its still' : '  no still: opens on the words alone'}` : (r.why ?? r.file)}`);
  const gaps = missing(film);
  if (gaps.length) print(`Not ready, so nothing can be ordered yet. Missing: ${gaps.join(' · ')}`);
  if (a.yes !== 'true') return print(JSON.stringify({ ok: true, film: id, missing: gaps, model: a.model, ratio, new: rows.filter((r) => r.state === 'new').length, listUsd, made: false })), 0;

  if (gaps.length && rows.some((r) => r.state === 'new')) return print(JSON.stringify({ ok: false, error: 'not ready', missing: gaps })), 75;

  const todo = rows.filter((r) => r.state === 'new' || r.state === 'started');
  const results = [];
  let refused = null;
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let r = todo.shift(); r; r = todo.shift()) {
        if (refused && r.state === 'new') {
          results.push({ id: r.id, ok: false, error: `not ordered: ${refused}` });
          continue;
        }
        let said = null;
        if (r.first) {
          // clip.mjs sends a picture only from the folder it writes to: the approved still is put there on purpose.
          fs.mkdirSync(out, { recursive: true });
          fs.copyFileSync(path.join(images, r.first), path.join(out, r.first));
        }
        const args = r.state === 'started' ? ['--resume', path.join(out, r.file)] : ['--model', a.model, '--seconds', String(r.seconds), '--ratio', ratio, '--out', out, '--name', r.id, ...(a.fine ? ['--fine', 'true'] : []), ...(r.first ? ['--first', path.join(out, r.first)] : [])];
        const code = await one(args, { home, stdin: () => r.prompt, print: (s) => (said = JSON.parse(s)) }).catch((e) => ((said = { ok: false, error: e.message }), 1));
        if (code === 75 && !said.resume) refused = said.error;
        if (said.ok) {
          said.file = file(out, r.id, said);
          try {
            if (said.costUsd) log(id, `clip ${r.id} (${said.model})`, said.costUsd);
          } catch (e) {
            print(`${r.id}: its cost was not written to the ledger (${e.message.split('\n')[0]})`);
          }
        }
        results.push({ id: r.id, ...said });
        print(`${r.id.padEnd(22)} ${said.ok ? `made  $${(said.costUsd ?? 0).toFixed(2)}` : said.error}`);
      }
    }),
  );
  const costUsd = Math.round(results.reduce((n, r) => n + (r.costUsd ?? 0), 0) * 1000) / 1000;
  const bad = results.filter((r) => !r.ok);
  const left = rows.filter((r) => r.state === 'refused');
  print(JSON.stringify({ ok: !bad.length && !left.length, film: id, model: a.model, costUsd, clips: results, refused: left.map(({ id: scene, why }) => ({ id: scene, why })) }));
  return bad.some((r) => refused || r.resume) ? 75 : bad.length || left.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then((c) => (process.exitCode = c));
}
