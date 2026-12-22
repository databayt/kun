#!/usr/bin/env node
// Writes the funnel's next version from the funnel suggestions the owner accepted in the Machine app (kun: Sales > Messages).
//
//   echo '[{...accepted suggestions...}]' | node scripts/sales/funnel-apply.mjs [--dry] [--dir departments/sales/funnel]
//
// --pull reads the accepted suggestions from GET /api/machine/sales/suggestions instead of stdin (token: KUN_MACHINE_TOKEN, else the
// keychain org.databayt.kun.machine / <login>/KUN_MACHINE_TOKEN as sales-sync.mjs; --login, --api, KUN_LOGIN, KUN_API).
// stdin: a JSON array of suggestions (or {suggestions: [...]}); only those with target.kind "funnel" and state "accepted" count.
// Opener suggestions whose id is a message of departments/sales/openers/<brand>/<lane>.json (messages or followUps) edit that file IN PLACE:
// the folder has no versioning rule (its files are drafts, nothing is sent from them, and sales-lanes.test.ts pins every id to "@1"), so the
// id stays. An opener id not found there is a hogwarts variant the app applies itself: it is listed under `skipped`, never `refused`.
// Safe to run twice: a text that already equals the suggestion's body is skipped ("already_applied"); a brand with nothing left to change gets no new version.
// For each brand with funnel changes: copy the newest <brand>/v<n>.json, replace the text at each path, bump `version` to n+1 and write
// <brand>/v<n+1>.json. A body that was sent is never edited in place: a changed body is a new version.
// All or nothing: when a path does not exist, a `before` no longer matches the text now in the file, or a blank is not one the file
// allows, nothing is written and the answer says which. --dry prints what would happen and writes nothing.
// stdout: one JSON object {ok, dry, written: [{brand, from, to, file, paths}], openers: [{file, ids}], skipped: [{id, reason}], refused: [{id, brand, path, reason}], nextSteps: [...]}; exit 1 when refused.
// A new funnel version also needs its import in src/lib/machine/sales-words-data.ts: `nextSteps` says which line.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BRANDS = ["hogwarts", "mkan", "kun", "databayt"];
const PATH = /^([a-z][a-z0-9_-]{0,39})(?:\.(silence|branch)\.(\d{1,2}))?\.(ar|en)$/;

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const textOf = (v) => (typeof v === "string" ? v : Array.isArray(v) && v.every((l) => typeof l === "string") ? v.join("\n") : null);
const blanksIn = (s) => [...new Set([...s.matchAll(/\{([^{}\n]*)\}/g)].map((m) => m[1]))];

/** The holder object of a path and its language key: `{holder, lang}` or null. Same grammar as src/lib/machine/sales-words.ts. */
export function resolvePath(doc, path) {
  const m = PATH.exec(path);
  if (!m) return null;
  const [, stageId, kind, index, lang] = m;
  const stage = (Array.isArray(doc?.stages) ? doc.stages : []).find((s) => isObj(s) && s.id === stageId);
  if (!stage) return null;
  let holder = stage;
  if (kind === "silence") holder = isObj(stage.silence) && Array.isArray(stage.silence.steps) ? stage.silence.steps[Number(index)] : null;
  if (kind === "branch") holder = Array.isArray(stage.branches) ? stage.branches[Number(index)] : null;
  if (!isObj(holder) || textOf(holder[lang]) === null) return null;
  return { holder, lang };
}

/** The newest `v<n>.json` of a brand folder: {n, file} or null. */
export function newestVersion(dir) {
  const ns = existsSync(dir) ? readdirSync(dir).map((f) => /^v(\d+)\.json$/.exec(f)).filter(Boolean).map((m) => Number(m[1])) : [];
  return ns.length ? { n: Math.max(...ns), file: join(dir, `v${Math.max(...ns)}.json`) } : null;
}

/**
 * Applies the changes `[{id, path, before, body}]` to a funnel document, in order, to a copy. Returns {doc} or {refused: [...]}.
 * Two changes to one path: the second must have the first's body as its `before`.
 */
export function applyChanges(doc, changes) {
  const next = structuredClone(doc);
  const refused = [];
  const skipped = [];
  for (const c of changes) {
    const at = resolvePath(next, c.path);
    if (!at) {
      refused.push({ id: c.id, path: c.path, reason: "no_such_path" });
      continue;
    }
    const now = textOf(at.holder[at.lang]);
    if (now === c.body) {
      skipped.push({ id: c.id, path: c.path, reason: "already_applied" });
      continue;
    }
    if (now !== c.before) {
      refused.push({ id: c.id, path: c.path, reason: "before_changed" });
      continue;
    }
    const allowed = new Set([...Object.keys(isObj(doc.placeholders) ? doc.placeholders : {}), ...blanksIn(now)]);
    const bad = blanksIn(c.body).find((b) => !allowed.has(b));
    if (bad !== undefined) {
      refused.push({ id: c.id, path: c.path, reason: `blank_not_allowed:${bad}` });
      continue;
    }
    // A list of lines stays a list of lines; a string stays a string.
    at.holder[at.lang] = Array.isArray(at.holder[at.lang]) ? c.body.split("\n") : c.body;
  }
  if (refused.length) return { refused };
  if (skipped.length === changes.length) return { skipped };
  next.version = (typeof doc.version === "number" ? doc.version : 1) + 1;
  return { doc: next, skipped };
}

const OPENER_BLANKS = ["school", "video", "deck", "price", "line"];

/** The accepted suggestions of a stdin document, oldest first. */
function acceptedOf(input, kind) {
  const list = Array.isArray(input) ? input : Array.isArray(input?.suggestions) ? input.suggestions : [];
  return [...list].filter((x) => isObj(x) && x.state === "accepted" && x.target?.kind === kind).sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/** The accepted funnel suggestions as changes grouped by brand, oldest first. */
export function changesByBrand(input) {
  const by = new Map();
  for (const s of acceptedOf(input, "funnel")) {
    const brand = s.target.brand;
    if (!by.has(brand)) by.set(brand, []);
    by.get(brand).push({ id: String(s.id), path: String(s.target.path), before: String(s.before), body: String(s.body) });
  }
  return by;
}

/** Every opener file under `dir` (<brand>/<lane>.json) as {file, doc}. */
function openerFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) => readdirSync(join(dir, d.name)).filter((f) => f.endsWith(".json")).map((f) => join(dir, d.name, f)))
    .map((file) => ({ file, doc: JSON.parse(readFileSync(file, "utf8")) }));
}

/** Opener suggestions against the lane files, in place. Returns {files: [{file, doc, ids}], skipped, refused}. Pure besides reading. */
export function applyOpeners(input, openersDir) {
  const files = openerFiles(openersDir);
  const touched = new Map();
  const skipped = [];
  const refused = [];
  for (const s of acceptedOf(input, "opener")) {
    const id = String(s.target.id);
    let found = null;
    for (const f of files) for (const key of ["messages", "followUps"]) for (const m of Array.isArray(f.doc[key]) ? f.doc[key] : []) if (isObj(m) && m.id === id) found = { f, m };
    if (!found) {
      skipped.push({ id, reason: "hogwarts_variant_applied_by_the_app" });
      continue;
    }
    const now = textOf(found.m.body);
    const body = String(s.body);
    if (now === body) {
      skipped.push({ id, reason: "already_applied" });
      continue;
    }
    if (now !== String(s.before)) {
      refused.push({ id, path: id, reason: "before_changed" });
      continue;
    }
    const allowed = new Set([...OPENER_BLANKS, ...blanksIn(now ?? "")]);
    const bad = blanksIn(body).find((b) => !allowed.has(b));
    if (bad !== undefined) {
      refused.push({ id, path: id, reason: `blank_not_allowed:${bad}` });
      continue;
    }
    found.m.body = Array.isArray(found.m.body) ? body.split("\n") : body;
    if (!touched.has(found.f.file)) touched.set(found.f.file, { file: found.f.file, doc: found.f.doc, ids: [] });
    touched.get(found.f.file).ids.push(id);
  }
  return { files: [...touched.values()], skipped, refused };
}

/** The whole run; returns the answer and (unless dry or refused) writes the files. */
export function run(input, { dir, openersDir = join(dir, "../openers"), dry = false }) {
  const written = [];
  const refused = [];
  const skipped = [];
  const plans = [];
  for (const [brand, changes] of changesByBrand(input)) {
    if (!BRANDS.includes(brand)) {
      refused.push(...changes.map((c) => ({ id: c.id, brand, path: c.path, reason: "unknown_brand" })));
      continue;
    }
    const newest = newestVersion(join(dir, brand));
    if (!newest) {
      refused.push(...changes.map((c) => ({ id: c.id, brand, path: c.path, reason: "no_funnel_file" })));
      continue;
    }
    const r = applyChanges(JSON.parse(readFileSync(newest.file, "utf8")), changes);
    if (r.refused) {
      refused.push(...r.refused.map((x) => ({ ...x, brand })));
      continue;
    }
    skipped.push(...(r.skipped ?? []).map((x) => ({ ...x, brand })));
    if (!r.doc) continue; // nothing left to change: no new version
    const file = join(dir, brand, `v${newest.n + 1}.json`);
    if (existsSync(file)) {
      refused.push(...changes.map((c) => ({ id: c.id, brand, path: c.path, reason: "next_version_exists" })));
      continue;
    }
    plans.push({ brand, from: newest.n, to: newest.n + 1, file, doc: r.doc, paths: changes.map((c) => c.path) });
  }
  const op = applyOpeners(input, openersDir);
  refused.push(...op.refused);
  skipped.push(...op.skipped);
  const ok = refused.length === 0;
  if (ok && !dry) {
    for (const p of plans) writeFileSync(p.file, `${JSON.stringify(p.doc, null, 2)}\n`);
    for (const f of op.files) writeFileSync(f.file, `${JSON.stringify(f.doc, null, 2)}\n`);
  }
  if (ok) for (const p of plans) written.push({ brand: p.brand, from: p.from, to: p.to, file: p.file, paths: p.paths });
  const nextSteps = ok
    ? written.map((w) => `src/lib/machine/sales-words-data.ts: import funnel_${w.brand} from "../../../departments/sales/funnel/${w.brand}/v${w.to}.json" (replace the v${w.from} import), then run the sales-words tests`)
    : [];
  return { ok, dry, written, openers: ok ? op.files.map((f) => ({ file: f.file, ids: f.ids })) : [], skipped, refused, nextSteps };
}

/** The accepted suggestions from the server. `fetchFn` is injectable; the token never reaches the output. */
export async function pull({ api, token, fetchFn = fetch }) {
  const res = await fetchFn(`${api.replace(/\/+$/, "")}/api/machine/sales/suggestions`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`GET /api/machine/sales/suggestions -> ${res.status}`);
  const j = await res.json();
  return { suggestions: Array.isArray(j?.suggestions) ? j.suggestions : [] };
}

function keychainToken(login) {
  const env = (process.env.KUN_MACHINE_TOKEN || "").trim();
  if (env) return env;
  try {
    return execFileSync("/usr/bin/security", ["find-generic-password", "-s", "org.databayt.kun.machine", "-a", `${login}/KUN_MACHINE_TOKEN`, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const opt = (n) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : undefined);
  const dir = opt("dir") ?? join(import.meta.dirname, "../../departments/sales/funnel");
  const openersDir = opt("openers") ?? join(dir, "../openers");
  let input;
  try {
    if (argv.includes("--pull")) {
      const login = opt("login") || process.env.KUN_LOGIN || "abdout";
      const token = keychainToken(login);
      if (!token) throw new Error("no machine token");
      input = await pull({ api: opt("api") || process.env.KUN_API || "https://kun.databayt.org", token });
    } else input = JSON.parse(readFileSync(0, "utf8"));
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: argv.includes("--pull") ? `pull_failed: ${e instanceof Error ? e.message : e}` : "bad_json" }));
    process.exit(2);
  }
  const out = run(input, { dir, openersDir, dry: argv.includes("--dry") });
  console.log(JSON.stringify(out, null, 2));
  if (!out.ok) process.exit(1);
}

// Imported by a test, this file must do nothing.
if (process.argv[1] && import.meta.filename === realpathSync(process.argv[1])) await main();
