/**
 * brand-guard — a project may say which tools draw for it, and kun's picture tools obey.
 *
 * The rule is the project's, in <repo>/brand/kit.json:
 *   "renderers": { "allow": ["chatgpt"], "why": "one sentence, shown when a tool refuses" }
 * A kit with no `renderers`, or a project with no kit, changes nothing: every tool works as before.
 *
 * Which project a job is for, first match wins:
 *   1. a folder of the job (the pack, the output): the repo it sits in, or ~/media/<repo>/… which belongs to ~/<repo>,
 *      or ~/media/_projects/<film>/… which belongs to the film's brand
 *   2. the folder the command was started in
 * The Kun app starts packs with kun as the working folder, so the job's own folder is read first.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Every tool that can draw or film. A kit that names another word is refused, so a typing mistake never opens a door.
 * `chatgpt` is the signed-in web seat; `openrouter` is the Hub's paid lane (scripts/picture.mjs), an API and another set of terms.
 * `openrouter` alone is GPT Image there; its other pictures are `openrouter-<maker>` and the clip lane's (scripts/clip.mjs) are
 * `clip-<maker>`, from media-models.json. Every maker has its own terms, so a yes to one is not a yes to the next.
 * `openrouter-nano` and `clip-veo` are Google's API.
 */
export const MEDIA = JSON.parse(fs.readFileSync(new URL('../../src/lib/machine/media-models.json', import.meta.url), 'utf8'));
export const RENDERERS = [...new Set(['chatgpt', 'gemini', 'antigravity', 'gemini-api', 'higgsfield', ...[...Object.values(MEDIA.images), ...Object.values(MEDIA.clips)].map((m) => m.kit)])];

const real = (p) => {
  // the folder may not exist yet: resolve the part that does
  let at = path.resolve(p);
  const rest = [];
  while (!fs.existsSync(at) && path.dirname(at) !== at) {
    rest.unshift(path.basename(at));
    at = path.dirname(at);
  }
  return path.join(fs.realpathSync(at), ...rest);
};

/** The film `folder` sits in, or null: { dir, project }. A film that cannot be read stops the job: its brand is not known. */
export function filmOf(folder, home = os.homedir()) {
  const films = path.join(real(home), 'media', '_projects') + path.sep;
  const at = real(folder);
  if (!at.startsWith(films)) return null;
  const dir = path.join(films, at.slice(films.length).split(path.sep)[0]);
  const file = path.join(dir, 'project.json');
  try {
    return { dir, project: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (e) {
    throw new Error(`${file} cannot be read, so the film's brand is not known: ${e.message}`);
  }
}

/** The kit of the project that owns `folder`, or null. */
export function kitOf(folder, home = os.homedir()) {
  if (!folder) return null;
  const at = real(folder);
  const root = real(home);
  const media = path.join(root, 'media') + path.sep;
  if (at.startsWith(media)) {
    const owner = filmOf(at, home)?.project.brand ?? at.slice(media.length).split(path.sep)[0];
    const file = path.join(real(path.join(root, owner)), 'brand', 'kit.json');
    return fs.existsSync(file) ? file : null;
  }
  for (let dir = at; ; dir = path.dirname(dir)) {
    const file = path.join(dir, 'brand', 'kit.json');
    if (fs.existsSync(file)) return file;
    // a repo is the edge of a project: never read a kit from above it
    if (fs.existsSync(path.join(dir, '.git')) || dir === root || path.dirname(dir) === dir) return null;
  }
}

/** What the project allows: { allow, why, file }, or null when it has no rule. */
export function ruleFor(folders, home) {
  for (const folder of folders.filter(Boolean)) {
    const file = kitOf(folder, home);
    if (!file) continue;
    const said = JSON.parse(fs.readFileSync(file, 'utf8')).renderers;
    if (said === undefined) return null;
    const bad = Array.isArray(said?.allow) ? said.allow.filter((r) => !RENDERERS.includes(r)) : ['(no allow list)'];
    if (bad.length) throw new Error(`${file}: renderers.allow has ${bad.join(', ')}; the names are ${RENDERERS.join(', ')}`);
    return { allow: said.allow, why: said.why ?? '', file };
  }
  return null;
}

export const refusal = (renderer, rule) =>
  `brand: ${renderer} may not draw for this project. ${rule.file} allows ${rule.allow.join(', ') || 'none'}.${rule.why ? ` ${rule.why}` : ''}`;

/** The seats the project allows, in their order. Throws when it allows none of them. */
export function allowedSeats(seats, folders, home) {
  const rule = ruleFor(folders, home);
  if (!rule) return seats;
  const kept = seats.filter((s) => rule.allow.includes(s));
  if (!kept.length) throw new Error(refusal(seats.join(', '), rule));
  return kept;
}

/** Throws when the project's kit does not allow `renderer`. */
export function guardRenderer(renderer, folders, home) {
  const rule = ruleFor(folders, home);
  if (rule && !rule.allow.includes(renderer)) throw new Error(refusal(renderer, rule));
}
