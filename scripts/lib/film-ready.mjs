/**
 * No money goes to a film before a person has reviewed it and everything it is made from is there (Abdout, 2026-12-30).
 * Every paid clip asks filmReady(); a paid picture or narration asks scriptSigned(). Free drafts on a seat ask neither.
 *
 *   node scripts/lib/film-ready.mjs <folder>    0 when a clip may be paid for there, 75 and the reason when not
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { pathToFileURL } from 'url';
import { filmOf } from './brand-guard.mjs';

/** A daily series is signed once per card template, outside the film: only the ledger can read that. */
function seriesSigned(id, gate) {
  try {
    const ledger = new URL('../../.claude/skills/produce/scripts/produce.mjs', import.meta.url).pathname;
    return JSON.parse(execFileSync(process.execPath, [ledger, 'status', id, '--json'], { encoding: 'utf8' })).gates?.[gate] != null;
  } catch {
    return false;
  }
}
function unsigned({ dir, project }, gate) {
  const { id = path.basename(dir), version, approvals = [] } = project;
  if (approvals.some((a) => a.gate === gate && a.version === version)) return null;
  if (project.series && seriesSigned(id, gate)) return null;
  return `the ${gate} of ${id} ${version ?? ''} is not signed. A person signs it: produce approve ${id} --gate ${gate} --version ${version} --by <login>`;
}

/** What the shot list names and the film does not have, in words. */
export function missing(dir) {
  let scenes;
  try {
    scenes = JSON.parse(fs.readFileSync(path.join(dir, '04-storyboard', 'shot-list.json'), 'utf8')).scenes ?? [];
  } catch {
    return ['the shot list (04-storyboard/shot-list.json)'];
  }
  if (!scenes.length) return ['the scenes of the shot list'];
  const images = path.join(dir, '05-assets', 'images');
  const stills = fs.existsSync(images) ? fs.readdirSync(images) : [];
  const out = [];
  for (const { id, source } of scenes) {
    const ref = String(source?.ref ?? '').trim();
    if (!ref) out.push(`${id}: its source`);
    if (source?.type === 'capture' && path.isAbsolute(ref) && !fs.existsSync(ref)) out.push(`${id}: ${ref}`);
    if (source?.type !== 'ai') continue;
    if (ref && ref.length < 40) out.push(`${id}: its prompt`);
    if (!['png', 'jpg', 'jpeg', 'webp'].some((e) => stills.includes(`${id}.${e}`))) out.push(`${id}: its still (05-assets/images/${id}.png)`);
  }
  return out;
}

/** Throws unless `folder` is in a film whose script and look are signed and whose references and stills are all there. */
export function filmReady(folder, home) {
  const film = filmOf(folder, home);
  if (!film) throw new Error('not in a film: a paid clip is made only inside ~/media/_projects/<ID>, after its script and look are signed and its assets are ready');
  const no = unsigned(film, 'script') ?? unsigned(film, 'look');
  if (no) throw new Error(`${no}. No clip is paid for before that`);
  const gaps = missing(film.dir);
  if (gaps.length) throw new Error(`not ready, so nothing is paid for. Missing: ${gaps.join(' · ')}`);
}

/** Throws when `folder` is in a film whose script nobody has signed. Outside a film it says nothing. */
export function scriptSigned(folder, home) {
  const film = filmOf(folder, home);
  const no = film && unsigned(film, 'script');
  if (no) throw new Error(`${no}. Until then draw on a free seat (scripts/bus/image.mjs)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    filmReady(path.resolve(process.argv[2] ?? '.'));
  } catch (e) {
    console.error(e.message);
    process.exit(75);
  }
}
