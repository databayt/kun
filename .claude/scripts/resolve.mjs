#!/usr/bin/env node
// resolve.mjs — kun's deterministic router: names in a prompt → repos and blocks.
//
//   node ~/kun/.claude/scripts/resolve.mjs "fix the admission form"   JSON: repos, blocks, hints
//   node ~/kun/.claude/scripts/resolve.mjs --route "<task>"           one repo id (Hermes `auto`)
//   node ~/kun/.claude/scripts/resolve.mjs --json "<text>" [--dept d] [--repo r] [--project dir]
//                                                                     the route as one object (the Machine app)
//   node ~/kun/.claude/scripts/resolve.mjs --hook                     UserPromptSubmit (stdin JSON)
//   node ~/kun/.claude/scripts/resolve.mjs --build                    (re)build the index
//   node ~/kun/.claude/scripts/resolve.mjs --page                     write content/docs/places.mdx
//   node ~/kun/.claude/scripts/resolve.mjs --test                     the routing test suite
//
// Abdout speaks plainly; a word should land in the right place without a model guessing.
// The index (~/.claude/kun-index.json, written atomically) joins three sources:
//   1. .claude/memory/repositories.json — ids, aliases, bareMatch (curated)
//   2. every databayt git repo under ~ and ~/oss (discovered; explicit forms only)
//   3. every <repo>/.claude/blocks.json — the feature blocks
// plus engine.json → resolver (always_bare, never_bare) and each skill's trigger words.
//
// Matching rules (built so false positives stay cheap):
//   - a repo matches bare only when the registry marks it bareMatch (hogwarts, mkan…);
//     anything else needs an explicit form: "in X", "X repo", "~/X", "databayt/X", "X's",
//     one of its aliases (a domain alias never matches inside a longer host name), or —
//     unless the repo is in never_bare — its name right before one of its own blocks
//     ("food kitchen", "space cafe")
//   - blocks of the CURRENT project: a repo on the full protocol (hogwarts) matches exactly
//     as the old block-context.sh did — same keys, same order, same protocol text, byte for
//     byte; a repo on the light protocol (blocks.json → protocol: "light") gets a one-line
//     pointer, and only for a block that already has records
//   - blocks of ANOTHER repo match when the prompt names that repo, or when the key's class
//     is `unique`; both give a one-line pointer, never the full protocol, and name any
//     skill whose triggers share the word ("also: seek")
// Every block key gets a class when the index is built (see classify): `unique` — bare from
// any session; `shared` — several repos own it, or the engine already uses the word (a repo,
// skill, agent or spell); `common` — a plain single word. Shared and common keys work bare
// inside their own repo and need the repo named anywhere else. engine.json → resolver.
// always_bare promotes a key to unique (the old global_blocks list is read as a fallback).
//   - a short prompt that opens with the name of a skill on a FORK lane (dev, health, watch…)
//     gets `skill X → lane …`: the harness forks the skill onto its lane's model only when
//     the skill is actually invoked, so the hint is what keeps the main loop from doing the
//     work itself at its own price
//   - a trigger phrase of one of kun's own skills, two words or more or in Arabic ("cut the
//     silences", "راجع الطابور"), anywhere in the prompt gets `skill X ← "phrase"`. The phrases
//     are each skill's own "Triggers on:" list, so the documented wording routes without a
//     model reading 85 descriptions to find it. Single plain words are left to the listing.
//   - a department word (departments/<word>/pack.json: its name, title_ar and optional
//     keywords {en, ar}; video, image, marketing, sales, business, support, tech, rnd) said as a
//     keyword — first in the prompt, among the first three after only repo/department words, or in
//     an explicit form ("<word> department", "قسم <name>"); rnd and r&d anywhere — gets `dept X → skill X · lead X`. `marketing` bare is the department; the
//     databayt.org site repo is `landing` (door position or "landing repo/site", never "landing page"). A department other than sales also drops a `crm`
//     lane hit ("the video pipeline page" is not CRM work).
// The hook never builds or scans; without an index it stays silent. Every hit is logged
// to ~/.claude/logs/resolve.jsonl so improve.mjs can review false positives and latency.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { classOf } from "./lib/data-policy.mjs";

const T0 = process.hrtime.bigint();
const HOME = os.homedir();
const KUN = process.env.KUN_DIR || path.join(HOME, "kun");
const INDEX = process.env.KUN_INDEX || path.join(HOME, ".claude", "kun-index.json");
const LOG = path.join(HOME, ".claude", "logs", "resolve.jsonl");

const readJSON = (p, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return d;
  }
};
const writeAtomic = (p, data) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, p);
};
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// word boundaries that also hold for Arabic: no letter/number/underscore on either side
const word = (alt, plural = false) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alt})${plural ? "s?" : ""}(?![\\p{L}\\p{N}_])`, "iu");
// a host name: nothing that could be a longer host or an email on the left, no label on the right
const domain = (alt) => new RegExp(`(?<![\\p{L}\\p{N}_.@-])(?:${alt})(?![\\p{L}\\p{N}_-])`, "iu");

// ── build ──────────────────────────────────────────────────────────────────
function gitRemote(dir) {
  try {
    return execFileSync("git", ["-C", dir, "remote", "get-url", "origin"], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}
function skillTriggers() {
  // word → [skill] from each skill's when_to_use "Triggers on: a, b, c" list
  const map = {};
  for (const root of [path.join(KUN, ".claude/skills"), path.join(HOME, ".claude/skills")]) {
    let dirs = [];
    try {
      dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch {}
    for (const d of dirs) {
      let head = "";
      try {
        head = fs.readFileSync(path.join(root, d.name, "SKILL.md"), "utf8").slice(0, 3000);
      } catch {
        continue;
      }
      const m = /Triggers on:([^"\n]*)/i.exec(head);
      if (!m) continue;
      for (const t of m[1].split(/[,.;]/).map((x) => x.trim().toLowerCase()).filter(Boolean)) {
        for (const w of t.split(/\s+/)) if (w.length >= 4) (map[w] ||= new Set()).add(d.name);
      }
    }
  }
  return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, [...v].sort()]));
}
// Words the engine already gives a meaning: a skill, an agent or a spell of that name.
function engineWords() {
  const words = new Map();
  const put = (w, kind) => {
    const k = String(w || "").toLowerCase().trim();
    if (k && !words.has(k)) words.set(k, kind);
  };
  for (const root of [path.join(KUN, ".claude/skills"), path.join(HOME, ".claude/skills")]) {
    try {
      for (const d of fs.readdirSync(root, { withFileTypes: true })) if (d.isDirectory()) put(d.name, "skill");
    } catch {}
  }
  for (const root of [path.join(KUN, ".claude/agents"), path.join(HOME, ".claude/agents")]) {
    try {
      for (const f of fs.readdirSync(root)) if (f.endsWith(".md") && !f.startsWith("_")) put(f.slice(0, -3), "agent");
    } catch {}
  }
  const vocab = readJSON(path.join(KUN, ".claude/vocabulary.json"), {});
  for (const s of vocab.schools || []) for (const sp of s.spells || []) put(sp.name, "spell");
  return words;
}
// kun's own skills and the lane each declares (frontmatter `lane:`, stamped by
// lanes.mjs), joined with engine.json → lanes.
function skillLanes(lanes) {
  const out = {};
  const root = path.join(KUN, ".claude/skills");
  let dirs = [];
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {}
  for (const d of dirs) {
    let head = "";
    try {
      head = fs.readFileSync(path.join(root, d.name, "SKILL.md"), "utf8").slice(0, 3000);
    } catch {
      continue;
    }
    const lane = /^lane:\s*([a-z_]+)\s*$/m.exec(head)?.[1];
    const row = lane && lanes[lane];
    if (row?.model) out[d.name] = { lane, model: row.model, effort: row.effort, fork: row.skill === "fork" };
  }
  return out;
}
// phrase → [skill], from each kun skill's "Triggers on:" list. Placeholders (<repo>, <url>)
// are dropped; a phrase is kept when it has two words or more, or any non-ASCII letter.
function skillPhrases() {
  const map = {};
  const root = path.join(KUN, ".claude/skills");
  let dirs = [];
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {}
  for (const d of dirs) {
    let head = "";
    try {
      head = fs.readFileSync(path.join(root, d.name, "SKILL.md"), "utf8").slice(0, 4000);
    } catch {
      continue;
    }
    const m = /Triggers on:?\s*([^\n]*)/i.exec(head);
    if (!m) continue;
    // the list ends at its first full stop; what follows ("NOT /scrape …") is not a trigger
    const list = m[1].split(/\.(?:\s+(?=[A-Z"'])|\s*"?\s*$)/)[0];
    for (const raw of list.split(/[,;،]/)) {
      const phrase = raw.toLowerCase().replace(/<[^>]*>/g, " ").replace(/[`"“”()]/g, "").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
      if (!phrase || phrase.length > 60) continue;
      if (phrase.split(" ").length < 2 && !/[^\x00-\x7f]/.test(phrase)) continue;
      (map[phrase] ||= []).push(d.name);
    }
  }
  return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, [...new Set(v)].sort()]));
}
// One class per block key, across every repo that has a blocks.json.
export function classify(blocks, repos, always, words) {
  const owners = {};
  for (const [id, bs] of Object.entries(blocks)) for (const k of Object.keys(bs)) (owners[k] ||= []).push(id);
  const repoNames = new Set(Object.values(repos).flatMap((r) => [r.id, ...r.aliases]));
  const taken = (w) => (repoNames.has(w) ? "repo" : words.get(w) || null);
  const out = {};
  for (const key of Object.keys(owners).sort()) {
    const own = owners[key].sort();
    const parts = key.split("-");
    const hit = taken(key) || taken(key.replace(/-/g, " "));
    let cls, why;
    if (always.has(key)) [cls, why] = ["unique", "always_bare"];
    else if (own.length > 1) [cls, why] = ["shared", `a block in ${own.length} repos`];
    else if (hit) [cls, why] = ["shared", `also a ${hit}`];
    else if (parts.length === 1) [cls, why] = ["common", "a plain word"];
    else if (parts.every((p) => taken(p))) [cls, why] = ["shared", "made of words the engine already uses"];
    else [cls, why] = ["unique", "distinctive"];
    out[key] = { class: cls, owners: own, why };
  }
  return out;
}
export function build() {
  const reg = readJSON(path.join(KUN, ".claude/memory/repositories.json"), {});
  const engine = readJSON(path.join(KUN, ".claude/engine.json"), {});
  const rcfg = engine.resolver || {};
  const neverBare = new Set(rcfg.never_bare || ["kun", "codebase"]);
  const repos = {};
  for (const group of Object.values(reg.repositories || {})) {
    for (const r of group || []) {
      if (!r?.id) continue;
      const candidates = [path.join(HOME, r.id), r.local].filter(Boolean);
      const dir = candidates.find((p) => fs.existsSync(path.join(p, ".git")));
      repos[r.id] = {
        id: r.id,
        path: dir ? fs.realpathSync(dir) : null,
        aliases: (r.aliases || []).map((a) => a.toLowerCase()),
        word: r.word && r.word !== r.id ? String(r.word).toLowerCase() : null,
        bare: !!r.bareMatch && !neverBare.has(r.id),
        never: neverBare.has(r.id),
        private: r.visibility === "private",
        source: "registry",
      };
    }
  }
  for (const root of [HOME, path.join(HOME, "oss")]) {
    let ents = [];
    try {
      ents = fs.readdirSync(root, { withFileTypes: true });
    } catch {}
    for (const e of ents) {
      if (e.name.startsWith(".") || repos[e.name]) continue;
      const dir = path.join(root, e.name);
      let isDir = e.isDirectory();
      if (e.isSymbolicLink()) {
        try {
          isDir = fs.statSync(dir).isDirectory();
        } catch {}
      }
      if (!isDir || !fs.existsSync(path.join(dir, ".git"))) continue;
      if (!/databayt\//i.test(gitRemote(dir))) continue;
      repos[e.name] = { id: e.name, path: fs.realpathSync(dir), aliases: [], bare: false, never: neverBare.has(e.name), private: null, source: "discovered" };
    }
  }
  const blocks = {};
  const light = [];
  for (const r of Object.values(repos)) {
    if (!r.path) continue;
    const bj = readJSON(path.join(r.path, ".claude/blocks.json"));
    if (!bj?.blocks) continue;
    blocks[r.id] = bj.blocks;
    if (bj.protocol === "light") light.push(r.id);
  }
  const depts = [];
  try {
    for (const d of fs.readdirSync(path.join(KUN, "departments")).sort()) {
      const pack = readJSON(path.join(KUN, "departments", d, "pack.json"));
      if (!pack?.name) continue;
      // a sub-department's words route to its parent department (departments/<parent>/pack.json → subs)
      const subWords = (pack.subs || []).flatMap((s) => [s.name, s.title_ar, ...(s.keywords?.en || []), ...(s.keywords?.ar || [])]);
      const words = [pack.name, pack.title_ar, ...(pack.keywords?.en || []), ...(pack.keywords?.ar || []), ...subWords].filter(Boolean).map((w) => String(w).toLowerCase().trim());
      // each sub has a sub-agent named by the sub's word (pack.subs[].agent overrides it)
      const subs = (pack.subs || []).map((s) => ({ name: s.name, agent: s.agent || s.name, words: [...new Set([s.name, s.title_ar, ...(s.keywords?.en || []), ...(s.keywords?.ar || [])].filter(Boolean).map((w) => String(w).toLowerCase().trim()))] }));
      depts.push({ word: pack.name, title: pack.title || pack.name, title_ar: pack.title_ar || "", words: [...new Set(words)], subs });
    }
  } catch {}
  const keywords = classify(blocks, repos, new Set(rcfg.always_bare || rcfg.global_blocks || []), engineWords());
  const idx = {
    schema: 2,
    built: new Date().toISOString(),
    repos,
    depts,
    blocks,
    light,
    keywords,
    global_blocks: Object.keys(keywords).filter((k) => keywords[k].class === "unique"),
    skills: skillLanes(engine.lanes || {}),
    phrases: skillPhrases(),
    triggers: skillTriggers(),
  };
  writeAtomic(INDEX, JSON.stringify(idx));
  return idx;
}

// ── resolve ────────────────────────────────────────────────────────────────
function projectRepo(idx, dir) {
  if (!dir) return null;
  let real = dir;
  try {
    real = fs.realpathSync(dir);
  } catch {}
  let best = null;
  for (const r of Object.values(idx.repos)) {
    if (!r.path) continue;
    if ((real === r.path || real.startsWith(r.path + path.sep)) && (!best || r.path.length > best.path.length)) best = r;
  }
  return best;
}
// The old block-context.sh order: keys sorted by length, longest first; ties as `sort -rn`
// leaves them (reverse byte order of the "len key" line); first 3 that match.
function blockKeysInOrder(blocks) {
  return Object.keys(blocks).sort((a, b) => b.length - a.length || (b > a ? 1 : b < a ? -1 : 0));
}
function matchBlocks(blocks, prompt, cap = 3) {
  const out = [];
  for (const key of blockKeysInOrder(blocks)) {
    if (out.length >= cap) break;
    const spaced = key.replace(/-/g, " ");
    if (word(`${esc(key)}|${esc(spaced)}`, true).test(prompt)) out.push(key);
  }
  return out;
}
// ── door position ──────────────────────────────────────────────────────────
// A department word (and a repo's own `word`, like `landing`) is a keyword only where a person
// says it as a keyword: first in the prompt, or among the first three when every word before it
// is itself a repo or department word ("hogwarts video intro film"); or in an explicit form
// ("marketing department", "قسم التسويق"). In the middle of a sentence it is an ordinary word.
const COMPOUNDS = new Set(["tech debt", "tech stack", "business logic", "business rules", "image upload", "image optimization"]);
const ANYWHERE = new Set(["rnd", "r&d"]); // not ordinary English words — they match anywhere
const norm = (w) => w.toLowerCase().replace(/^(?:~\/|\/)+/, "").replace(/[:,.;!?،؛]+$/, "");
function doorTokens(prompt) {
  return prompt.trim().split(/\s+/).filter(Boolean).map(norm);
}
function doorStarts(tokens, chain) {
  const out = [];
  for (let i = 0; i < 3 && i < tokens.length; i++) {
    out.push(i);
    if (!chain.has(tokens[i])) break;
  }
  return out;
}
function chainWords(idx) {
  const c = new Set();
  for (const r of Object.values(idx.repos)) for (const w of [r.id, r.word, ...(r.aliases || []).filter((a) => !a.includes("."))]) if (w) c.add(w.toLowerCase());
  for (const d of idx.depts || []) for (const w of d.words) if (!/\s/.test(w)) c.add(w);
  return c;
}
function atDoor(tokens, chain, phrases) {
  const set = new Set(phrases);
  for (const i of doorStarts(tokens, chain)) for (let n = 1; n <= 4 && i + n <= tokens.length; n++) if (set.has(tokens.slice(i, i + n).join(" "))) return i;
  return -1;
}
function deptHit(d, prompt, tokens, chain) {
  if (d.words.some((w) => ANYWHERE.has(w)) && word(d.words.filter((w) => ANYWHERE.has(w)).map(esc).join("|")).test(prompt)) return true;
  const at = atDoor(tokens, chain, d.words);
  if (at >= 0) {
    // a department word that opens a stock compound is the ordinary compound: "tech debt", "business logic"
    const pair = tokens.slice(at, at + 2).join(" ");
    if (!COMPOUNDS.has(pair)) return true;
  }
  const en = d.words.filter((w) => !/[^\x00-\x7f]/.test(w)).map((w) => esc(w).replace(/\s+/g, "\\s+"));
  const ar = d.words.filter((w) => /[\u0600-\u06ff]/.test(w)).map((w) => esc(w.replace(/^ال/, "")).replace(/\s+/g, "\\s+"));
  if (en.length) {
    const a = en.join("|");
    if (word(`(?:${a})\\s+(?:department|dept|team|desk)|department\\s+of\\s+(?:${a})|dept:\\s*(?:${a})`).test(prompt)) return true;
  }
  if (ar.length && word(`(?:قسم|فريق)\\s+(?:ال)?(?:${ar.join("|")})`).test(prompt)) return true;
  return false;
}
export function resolve(idx, text, projectDir) {
  const prompt = (text || "").toLowerCase();
  const here = projectRepo(idx, projectDir);
  const lightRepos = new Set(idx.light || []);
  const repos = [];
  const rtokens = doorTokens(prompt);
  const chain = chainWords(idx);
  for (const r of Object.values(idx.repos)) {
    if (!r.path) continue;
    const rword = r.word || null; // a repo's own word (landing): door position or explicit form only
    const names = [r.id, ...r.aliases.filter((a) => a !== rword)];
    const domains = r.aliases.filter((a) => a.includes("."));
    const plain = r.aliases.filter((a) => !a.includes(".") && a !== rword);
    const explicit = names.flatMap((n) => [`in ${esc(n)}`, `${esc(n)} repo`, `~/${esc(n)}`, `databayt/${esc(n)}`, `${esc(n)}'s`]);
    const bare = r.bare ? [r.id, ...plain].map(esc) : plain.map(esc); // aliases are curated — always bare
    const alts = [...explicit, ...bare].filter(Boolean).join("|");
    let hit = !!alts && word(alts).test(prompt);
    if (!hit && rword) {
      const w = esc(rword);
      if (word(`in ${w}(?!\\s+pages?\\b)|${w}\\s+(?:repo|site)|~/${w}|databayt/${w}`).test(prompt)) hit = true;
      else {
        const i = atDoor(rtokens, chain, [rword]);
        hit = i >= 0 && !/^pages?$/.test(rtokens[i + 1] || "");
      }
    }
    // a domain alias must not match inside a longer host name (databayt.org ≠ kun.databayt.org)
    if (!hit && domains.length) hit = domain(domains.map(esc).join("|")).test(prompt);
    // the repo's name right before one of its own blocks: "food kitchen", "space cafe"
    if (!hit && !r.bare && !r.never && idx.blocks[r.id]) {
      const keys = Object.keys(idx.blocks[r.id]).flatMap((k) => (k.includes("-") ? [esc(k), esc(k.replace(/-/g, " "))] : [esc(k)]));
      hit = word(`${esc(r.id)}\\s+(?:${keys.join("|")})`, true).test(prompt);
    }
    if (hit) repos.push(r.id);
  }
  // blocks of the current project — the unchanged block protocol; a light repo keeps only
  // the blocks that already have records (render() gives those one line each)
  let local = here && idx.blocks[here.id] ? matchBlocks(idx.blocks[here.id], prompt).map((key) => ({ repo: here.id, key, ...idx.blocks[here.id][key] })) : [];
  if (here && lightRepos.has(here.id)) local = local.filter((b) => (b.context || []).length).map((b) => ({ ...b, light: true }));
  // blocks of a repo the prompt names (not the current one): pointers
  const named = [];
  for (const id of repos) {
    if (here && id === here.id) continue;
    if (idx.blocks[id]) for (const key of matchBlocks(idx.blocks[id], prompt)) named.push({ repo: id, key, ...idx.blocks[id][key] });
  }
  // unique blocks from anywhere else: one-line hints naming skills that share the word.
  // Longest key first, three keys at most — the same cap the local protocol has.
  const global = [];
  const bareKeys = [...(idx.global_blocks || [])].sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
  let hits = 0;
  for (const key of bareKeys) {
    if (hits >= 3) break;
    const spaced = key.replace(/-/g, " ");
    if (!word(`${esc(key)}|${esc(spaced)}`, true).test(prompt)) continue;
    let landed = false;
    for (const [id, blocks] of Object.entries(idx.blocks)) {
      if ((here && id === here.id) || repos.includes(id) || !blocks[key]) continue;
      global.push({ repo: id, key, ...blocks[key], also: (idx.triggers[key] || []).slice(0, 3) });
      landed = true;
    }
    if (landed) hits++;
  }
  // a short prompt that opens with a fork-lane skill's name: "dev", "health", "watch kun"
  const said = prompt.trim().split(/\s+/).filter(Boolean);
  const first = (said[0] || "").replace(/^\/|[.,:;!?]+$/g, "");
  const sk = said.length <= 6 ? idx.skills?.[first] : null;
  // trigger phrases of kun's skills: longest first, two skills at most
  const skills = [];
  const phrases = Object.keys(idx.phrases || {}).filter((p) => prompt.includes(p)).sort((a, b) => b.length - a.length);
  for (const p of phrases) {
    if (skills.length >= 2) break;
    if (!word(esc(p)).test(prompt)) continue;
    const names = idx.phrases[p].filter((n) => !skills.some((x) => x.names.includes(n)));
    if (names.length) skills.push({ names, phrase: p, ...(idx.skills?.[names[0]] || {}) });
  }
  // departments: any of a pack's words, whole-word, Unicode-aware
  const depts = [];
  const subs = [];
  for (const d of idx.depts || []) {
    if (deptHit(d, prompt, rtokens, chain)) {
      depts.push(d.word);
      // a sub word said where a department word counts (door position or an explicit form) names the sub
      const sub = (d.subs || []).find((x) => deptHit({ words: x.words }, prompt, rtokens, chain));
      if (sub) subs.push({ dept: d.word, sub: sub.name, agent: sub.agent });
    }
  }
  return {
    project: here?.id || null,
    depts,
    subs,
    repos: repos.filter((id) => !(here && id === here.id)).map((id) => ({ id, path: idx.repos[id].path })),
    local,
    named,
    global,
    skill: sk?.fork ? { name: first, ...sk } : null,
    skills,
    vocabDept: vocabDept(prompt), // learned phrases only; never rendered, only read by routeFor
  };
}

// ── render (hook output) ───────────────────────────────────────────────────
function protocol(b, root) {
  // byte-identical to the old block-context.sh, including the trailing space on line 1
  const L = [];
  L.push(`<block-protocol block="${b.key}" path="${b.path}">`);
  L.push(`This prompt touches the registered block '${b.key}'. Unless this is a quick small task (typo-level, single-line, pure question):`);
  L.push("BEFORE starting:");
  if ((b.context || []).length) L.push(`1. Read the block records: ${b.context.map((f) => `${b.path}/${f} `).join("")}`);
  else L.push(`1. Block has no records yet (no README.md/ISSUE.md/CLAUDE.md in ${b.path}) — plan to create README.md when finishing substantial work.`);
  L.push(`2. Check related GitHub issues: gh issue list --search "${b.key}" --state open`);
  L.push("AFTER the work is done:");
  L.push(`1. Update the block records (${b.path}/{README.md,ISSUE.md,CLAUDE.md}) to reflect what changed — status, decisions, known issues.`);
  if ((b.docs || []).length) L.push(`2. Update the block docs: ${b.docs.join(" + ")}`);
  else L.push(`2. No <block>.mdx docs page exists — create one under the repo's docs content dir if the change is user-facing.`);
  L.push("3. Comment the outcome on the related GitHub issue (close it if resolved).");
  L.push("</block-protocol>");
  return L.join("\n");
}

// ── learned vocabulary (learn-prompts.mjs → ~/.kun/gate-vocab.json) ─────────
// Read once, synchronously, and never fail: a missing or invalid file means no learned rules.
// Multi-word phrases score their department, and a lane word that sits inside a phrase (or a
// misroute rule) belonging to ANOTHER department is not a lane signal on its own — "prompt
// pipeline" is tech talk, not CRM. KUN_GATE_VOCAB overrides the path (tests).
const VOCAB_PATH = () => process.env.KUN_GATE_VOCAB || path.join(HOME, ".kun", "gate-vocab.json");
const DIACRITICS = /[\u064B-\u0670\u065F\u0640\u0610-\u061A]/g;
const foldWord = (w) => {
  let x = String(w).normalize("NFC").toLowerCase().replace(DIACRITICS, "").replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627").replace(/\u0629/g, "\u0647").replace(/\u0649/g, "\u064A");
  if (x.length > 4 && x.startsWith("\u0627\u0644")) x = x.slice(2);
  return x;
};
const foldTokens = (t) => (String(t || "").match(/[\p{L}\p{N}\p{M}]+/gu) || []).map(foldWord).filter(Boolean);
let VOCAB; // undefined = not read yet; null = none
const LANE_DEPT = { crm: "sales" }; // the lanes that belong to a department; the rest never yield
export function gateVocab(force = false) {
  if (VOCAB !== undefined && !force) return VOCAB;
  VOCAB = null;
  try {
    const j = JSON.parse(fs.readFileSync(VOCAB_PATH(), "utf8"));
    if (j && j.version === 1 && Array.isArray(j.phrases)) {
      const multi = new Map();
      for (const p of j.phrases) {
        const t = foldTokens(p?.phrase);
        if (t.length >= 2 && typeof p.dept === "string") multi.set(t.join(" "), { dept: p.dept, weight: Number(p.weight) || 0 });
      }
      const mis = [];
      for (const m of Array.isArray(j.misroutes) ? j.misroutes : []) {
        const t = foldTokens(m?.phrase);
        if (t.length && m.to) mis.push({ phrase: t.join(" "), from: String(m.from || ""), to: String(m.to) });
      }
      VOCAB = { multi, mis, maxN: 3 };
    }
  } catch {}
  return VOCAB;
}
// spans [i, j) of the prompt's tokens covered by a learned phrase of another department
function vocabSpans(v, tokens) {
  const spans = [];
  for (let i = 0; i < tokens.length; i++) {
    for (let n = 2; n <= v.maxN && i + n <= tokens.length; n++) {
      const e = v.multi.get(tokens.slice(i, i + n).join(" "));
      if (e) spans.push({ i, j: i + n, dept: e.dept, from: null });
    }
    for (const m of v.mis) {
      const mt = m.phrase.split(" ");
      if (mt.every((w, k) => tokens[i + k] === w)) spans.push({ i, j: i + mt.length, dept: m.to, from: m.from });
    }
  }
  return spans;
}
function occurrences(tokens, sub) {
  const out = [];
  for (let i = 0; i + sub.length <= tokens.length; i++) if (sub.every((w, k) => tokens[i + k] === w)) out.push([i, i + sub.length]);
  return out;
}
// true when every place the lane phrase occurs lies inside a longer learned phrase of another department
function laneYields(lane, phrase, tokens, spans) {
  const dept = LANE_DEPT[lane];
  if (!dept || !spans.length) return false;
  const occ = occurrences(tokens, foldTokens(phrase));
  if (!occ.length) return false;
  return occ.every(([a, b]) => spans.some((s) => s.dept !== dept && s.i <= a && s.j >= b && s.j - s.i > b - a && (s.from === null || s.from === lane || s.from === dept)));
}
// the department the learned multi-word phrases of a prompt agree on, or null
export function vocabDept(prompt) {
  const v = gateVocab();
  if (!v || !prompt) return null;
  const tokens = foldTokens(stripLinks(prompt));
  const score = {};
  for (let i = 0; i < tokens.length; i++) {
    for (let n = 2; n <= v.maxN && i + n <= tokens.length; n++) {
      const e = v.multi.get(tokens.slice(i, i + n).join(" "));
      if (e) score[e.dept] = (score[e.dept] || 0) + e.weight;
    }
  }
  const top = Object.entries(score).sort((a, b) => b[1] - a[1]);
  return top.length && top[0][1] >= 3 && top[0][1] >= 1.5 * (top[1]?.[1] || 0) ? top[0][0] : null;
}

// ── lane route (engine.json → lanes.$routes) ──────────────────────────────
// Keyword/MCP phrases → lane. Whole words, case-insensitive, Unicode-aware; the longest
// matched phrase wins, ties go to the higher lane (captain > judge > crm > build > lookup).
const ROUTE_ORDER = ["captain", "judge", "crm", "build", "lookup"];
// URLs and file paths carry words ("…/docs/pipeline") that are not the person's own: strip them first.
const stripLinks = (t) => t.replace(/https?:\/\/\S+/gi, " ").split(/\s+/).filter((w) => !/[\/\\]/.test(w)).join(" ");
export function routeLane(prompt, lanes) {
  const routes = lanes && lanes["$routes"];
  if (!routes || !prompt) return null;
  prompt = stripLinks(prompt);
  const v = gateVocab();
  const vt = v ? foldTokens(prompt) : null;
  const spans = v ? vocabSpans(v, vt) : [];
  let best = null;
  for (const [rank, lane] of ROUTE_ORDER.entries()) {
    for (const phrase of Array.isArray(routes[lane]) ? routes[lane] : []) {
      const body = esc(String(phrase).trim()).replace(/\s+/g, "\\s+");
      if (!body || !new RegExp(`(^|[^\\p{L}\\p{N}])${body}($|[^\\p{L}\\p{N}])`, "iu").test(prompt)) continue;
      if (spans.length && laneYields(lane, phrase, vt, spans)) continue; // the word belongs to a learned phrase of another department
      const len = phrase.length;
      if (!best || len > best.len || (len === best.len && rank < best.rank)) best = { lane, phrase, len, rank };
    }
  }
  return best ? { lane: best.lane, phrase: best.phrase } : null;
}
// A department other than sales means the words of the work are the department's, not the CRM's.
export function routeFor(res, prompt, lanes) {
  const r = routeLane(prompt, lanes);
  if (r && r.lane === "crm" && (res?.depts || []).some((d) => d !== "sales")) return null;
  if (r && r.lane === "crm") {
    const vd = res?.vocabDept ?? vocabDept(prompt);
    if (vd && vd !== "sales") return null;
  }
  return r;
}
const ROUTE_DIRECTIVE = {
  lookup: "hand the reads/MCP lookups to the Explore agent (haiku), not the main loop",
  build: "plan here, implement through a sonnet build agent with a written brief, then review the diff",
  crm: "delegate to the lead (or funnel) agent",
  judge: "keep it in the main loop",
  captain: "keep it in the main loop",
};
// the lane --lane may answer: captain and escalate cap at judge, default build
export function laneFor(prompt, lanes) {
  const r = routeLane(prompt, lanes);
  const l = r ? r.lane : "build";
  return l === "captain" || l === "escalate" ? "judge" : l;
}
const tilde = (p) => (p && p.startsWith(HOME) ? "~" + p.slice(HOME.length) : p);
export function render(idx, res, route = null, lanes = null) {
  const out = res.local.filter((b) => !b.light).map((b) => protocol(b));
  const lines = [];
  const lightRepos = new Set(idx.light || []);
  const sib = (b) => ((b.siblings || []).length ? ` (also ${b.siblings.join(", ")})` : "");
  const records = (b) => ((b.context || []).length ? ` — read its records first (${b.context.join(", ")}); update them after the work` : "");
  // a light repo's own block: one line, and only when it has records (resolve() filtered)
  for (const b of res.local.filter((b) => b.light)) lines.push(`block ${b.key} → ${b.path}${sib(b)}${records(b)}`);
  if (res.skill) lines.push(`skill ${res.skill.name} → lane ${res.skill.lane} (a ${res.skill.model} fork, ${res.skill.effort} effort): if this is that skill, invoke it — do not do its work in the main loop`);
  for (const s of res.skills || []) {
    if (res.skill && s.names.includes(res.skill.name)) continue;
    const how = s.names.length > 1 ? "pick by context" : s.fork ? `lane ${s.lane}: a ${s.model} fork — invoke it, do not do its work in the main loop` : `lane ${s.lane}`;
    lines.push(`skill ${s.names.join(" or ")} ← "${s.phrase}" (${how})`);
  }
  for (const d of res.depts || []) {
    const sub = (res.subs || []).find((x) => x.dept === d);
    lines.push(sub ? `dept ${d} · sub ${sub.sub} → skill ${d} · agent ${sub.agent}` : `dept ${d} → skill ${d} · lead ${d}`);
  }
  for (const r of res.repos) lines.push(`repo ${r.id} → ${tilde(r.path)} (another repo: its own CLAUDE.md applies there; use absolute paths)`);
  for (const b of res.named) {
    const at = tilde(path.join(idx.repos[b.repo].path, b.path));
    if (lightRepos.has(b.repo)) lines.push(`block ${b.repo}/${b.key} → ${at}${sib(b)}${records(b)}`);
    else lines.push(`block ${b.repo}/${b.key} → ${at} — block protocol applies: read its records first; after the work update them + its docs + the issue`);
  }
  for (const b of res.global) {
    const also = b.also.length ? ` (also a ${b.also.join("/")} skill trigger — pick by context)` : "";
    const tail = lightRepos.has(b.repo) ? "" : "; if so, its block protocol applies";
    lines.push(`'${b.key}' may mean the ${b.repo} block ${tilde(path.join(idx.repos[b.repo].path, b.path))}${also}${tail}`);
  }
  // one lane line — unless a fork-lane skill line already routes this prompt
  const forkSkill = (res.skill && res.skill.fork !== false) || (res.skills || []).some((s) => s.fork);
  if (route && !forkSkill) {
    const row = (lanes || {})[route.lane] || {};
    lines.push(`lane ${route.lane} ← "${route.phrase}" (${row.model || "?"} · ${row.effort || "?"}: ${row.runs || ""}) — ${ROUTE_DIRECTIVE[route.lane] || "route accordingly"}`);
  }
  if (lines.length) out.push(`<kun-route>\n${lines.join("\n")}\n</kun-route>`);
  return out.join("\n");
}

// ── the route as JSON (the Machine app) ────────────────────────────────────
// The same answer the hook gives Claude, as fields: the app shows it on the composer's chip and hands
// `preface` to the agents that have no hook (Codex, opencode, Antigravity). It reuses resolve(), routeFor()
// and render(): no second matcher. `agent` and `mcp` come from the `order` chain of the spell the text
// names (.claude/vocabulary.json: familiar = agent, portal = MCP server); `data` is the department pack's
// class. It runs on every pause in typing, so it never builds the index: without one, the lane and the
// data class still answer and the rest is empty.
const EMPTY_RES = { project: null, depts: [], subs: [], repos: [], local: [], named: [], global: [], skill: null, skills: [] };
const DEPT_ID = /^[a-z][a-z0-9-]{0,31}$/;
function spellOrders() {
  const v = readJSON(path.join(KUN, ".claude/vocabulary.json"), {}) || {};
  const out = new Map();
  for (const s of v.schools || []) for (const sp of s.spells || []) if (sp?.name && !out.has(sp.name.toLowerCase())) out.set(sp.name.toLowerCase(), sp.order || []);
  return out;
}
const packOf = (dept) => (dept && DEPT_ID.test(dept) ? readJSON(path.join(KUN, "departments", dept, "pack.json")) : null);
export function routeJson(idx, text, { dept = null, repo = null, project = null, lanes = null, orders = null } = {}) {
  const said = String(text || "");
  lanes ||= readJSON(path.join(KUN, ".claude/engine.json"), {})?.lanes || {};
  const res = idx ? resolve(idx, said, project) : EMPTY_RES;
  const pack = packOf(dept);
  const here = pack ? dept : null;
  // the department the person is working in counts like one they named: its words are not the CRM's
  const route = said.trim() ? routeFor({ depts: [...res.depts, ...(here ? [here] : [])] }, said, lanes) : null;
  const named = res.skill?.name || (res.skills[0]?.names.length === 1 ? res.skills[0].names[0] : null);
  // the spell the text names: the skill's own name, its trigger phrase, then the lane phrase
  const words = [...new Set([res.skill?.name, ...res.skills.map((s) => s.phrase), ...res.skills.flatMap((s) => s.names), route?.phrase].filter(Boolean))];
  orders ||= words.length ? spellOrders() : new Map();
  const chain = words.map((w) => orders.get(String(w).toLowerCase())).find((o) => o && o.length) || [];
  const of = (type) => [...new Set(chain.filter((o) => o.type === type).map((o) => String(o.name).replace(/^\//, "")))];
  const forkSkill = (res.skill && res.skill.fork !== false) || res.skills.some((s) => s.fork);
  return {
    skill: named,
    agent: of("familiar")[0] || res.subs[0]?.agent || (res.depts[0] ? packOf(res.depts[0])?.lead || null : null),
    mcp: of("portal"),
    lane: (forkSkill ? null : route?.lane) || res.skill?.lane || res.skills[0]?.lane || route?.lane || null,
    repo: repo || res.repos[0]?.id || null,
    blocks: [...res.local, ...res.named, ...res.global].map((b) => `${b.repo}/${b.key}`),
    dept: here || res.depts[0] || null,
    sub: res.subs[0]?.sub || null,
    data: classOf((pack || packOf(res.depts[0]))?.data, path.join(KUN, "departments")),
    words: words.filter((w) => said.toLowerCase().includes(String(w).toLowerCase())),
    preface: idx ? render(idx, res, route, lanes) : "",
    index: !!idx,
  };
}

// ── page (content/docs/places.mdx) ─────────────────────────────────────────
// The public list of repo and block keywords. Only registry repos that are not marked
// private are listed; the index on this machine routes the rest without publishing them.
// The page is written from the clones on this machine, so a run that would drop a repo the
// last run listed stops instead (a teammate without that clone) unless --force is passed.
const PAGE = path.join(KUN, "content/docs/places.mdx");
function sayRepo(r) {
  const forms = r.bare ? [r.id] : [`in ${r.id}`, `${r.id} repo`];
  return [...forms, ...r.aliases];
}
export function page(idx, force = false) {
  const listed = Object.values(idx.repos)
    .filter((r) => r.source === "registry" && r.path && !r.private)
    .sort((a, b) => (idx.blocks[b.id] ? Object.keys(idx.blocks[b.id]).length : 0) - (idx.blocks[a.id] ? Object.keys(idx.blocks[a.id]).length : 0) || a.id.localeCompare(b.id));
  const hidden = Object.values(idx.repos).filter((r) => r.path && !listed.includes(r)).length;
  const stamp = listed.map((r) => `${r.id}:${idx.blocks[r.id] ? Object.keys(idx.blocks[r.id]).length : 0}`).join(" ");
  let prior = "";
  try {
    prior = /repos: ([^*]*?) \*\//.exec(fs.readFileSync(PAGE, "utf8"))?.[1] || "";
  } catch {}
  const lost = prior.split(" ").filter(Boolean).map((x) => x.split(":")).filter(([id, n]) => Number(n) > 0 && !listed.some((r) => r.id === id && idx.blocks[r.id])).map(([id]) => id);
  if (lost.length && !force) {
    console.error(`resolve --page: this machine cannot read the blocks of ${lost.join(", ")} (listed on the current page). Clone them, or pass --force to drop them.`);
    return false;
  }
  const light = new Set(idx.light || []);
  const code = (x) => "`" + x + "`";
  const L = [];
  L.push("---", "title: Places", "description: Every repository and every feature block is a keyword — what to say, and where it lands", "---", "");
  L.push(`{/* Generated by node .claude/scripts/resolve.mjs --page — edit the script or the sources, not this file. repos: ${stamp} */}`, "");
  L.push("Say a name and the work lands in the right place. Nothing here is typed as a command: the router reads each prompt, finds the repository and block names in it, and hands Claude a one-line pointer to the folder (and, where a block keeps records, to the records to read first).", "");
  L.push("## How to say it", "");
  L.push("| You are in | You say | What happens |", "| --- | --- | --- |");
  L.push("| the block's own repo | the block's name — `admission` | hogwarts: the full block protocol. Other repos: one line pointing at the block's records, if it has any |");
  L.push("| any other repo | the repo and the block — `mkan booking`, `food kitchen`, `in kun, the seek console` | a pointer to that repo and to the block's folder |");
  L.push("| any other repo | a **unique** block's name alone — `timetable`, `parent portal` | a hint that the word may mean that block |");
  L.push("", "## Classes", "");
  L.push("Every block key gets one class when the index is built. Nobody keeps this list by hand.", "");
  L.push("- **unique** — one repo owns the word and nothing else in the engine uses it. It works alone from any session.");
  L.push("- **shared** — several repos have a block of that name, or the word is already a repo, a skill, an agent or a spell. It works alone inside its own repo; anywhere else, say the repo with it.");
  L.push("- **common** — a plain single word (`form`, `file`, `settings`). Same rule as shared.");
  L.push("", "To make a plain word work alone from anywhere, add it to `resolver.always_bare` in `.claude/engine.json` and rebuild the index (`node .claude/scripts/resolve.mjs --build`). To give a repo its block list, run `node .claude/scripts/blocks.mjs <repo>`.", "");
  L.push("## Departments", "");
  L.push("A department is one word: the keyword, the slash command (its door), the lead agent and the spell. Say the department first, then the repository, then the request — `video hogwarts intro film`, `sales: quote a school`, `/marketing this week's calendar`.", "");
  L.push("| Department | Say | Skill | Lead |", "| --- | --- | --- | --- |");
  for (const d of idx.depts || []) L.push(`| ${d.title}${d.title_ar ? ` · ${d.title_ar}` : ""} | ${d.words.map(code).join(" · ")} | ${code("/" + d.word)} | ${code(d.word)} |`);
  L.push("", "The words come from each `departments/<word>/pack.json` (`name`, `title_ar`, `keywords`). A department word counts only where it is said as a keyword: first in the prompt (an optional `/` before it, a `:` after it), or among the first three words when every word before it is a repository or a department word (`hogwarts video intro film`). Anywhere else it is an ordinary word — `add support for dark mode` is not the support department. Explicit forms work anywhere: `<word> department`, `<word> dept`, `<word> team`, `<word> desk`, `department of <word>`, `dept:<word>`, and in Arabic `قسم <name>` or `فريق <name>`. `rnd` and `r&d` are not ordinary words and match anywhere. `marketing` alone is the department; the databayt.org site repository is `landing`, said first (`landing fix the hero`) or as `landing repo` / `landing site` / `in landing` — never `landing page`.", "");
  L.push("## Repositories", "");
  L.push("| Repository | Say | Blocks | Protocol |", "| --- | --- | --- | --- |");
  for (const r of listed) {
    const n = idx.blocks[r.id] ? Object.keys(idx.blocks[r.id]).length : 0;
    L.push(`| ${r.id} | ${sayRepo(r).map(code).join(" · ")} | ${n || "—"} | ${n ? (light.has(r.id) ? "light" : "full") : "—"} |`);
  }
  if (hidden) L.push("", `${hidden} more repositories on the build machine are routed the same way and not listed here (private, or not in the registry).`);
  L.push("", "A name in the Say column works from any session. A repository whose row starts with `in …` has a plain English word for a name, so it needs one of those forms, its domain, or its name right before one of its own blocks (`food kitchen`).", "");
  L.push("## Blocks", "");
  for (const r of listed) {
    const blocks = idx.blocks[r.id];
    if (!blocks) continue;
    const keys = Object.keys(blocks).sort();
    const uniq = keys.filter((k) => idx.keywords[k]?.class === "unique");
    L.push(`### ${r.id}`, "");
    L.push(`${keys.length} blocks, ${light.has(r.id) ? "light" : "full"} protocol${uniq.length ? `. Unique: ${uniq.map(code).join(", ")}` : ""}.`, "");
    L.push("| Keyword | Class | Folder | From another repo, say |", "| --- | --- | --- | --- |");
    const prefix = r.bare ? r.id : r.never ? `in ${r.id},` : r.id;
    for (const k of keys) {
      const kw = idx.keywords[k] || { class: "common", why: "" };
      const spaced = k.replace(/-/g, " ");
      const say = kw.class === "unique" ? code(spaced) : code(`${prefix} ${spaced}`);
      const note = kw.class === "unique" ? "unique" : `${kw.class} — ${kw.why}`;
      L.push(`| ${code(k)} | ${note} | ${code(blocks[k].path)}${(blocks[k].siblings || []).length ? " + " + blocks[k].siblings.map(code).join(", ") : ""} | ${say} |`);
    }
    L.push("");
  }
  writeAtomic(PAGE, L.join("\n"));
  return true;
}

// ── test suite ─────────────────────────────────────────────────────────────
const CASES = [
  // [prompt, projectDir(~-relative or null), expect: {repos?, local?, global?, named?, none?}]
  ["fix the admission form", "~/hogwarts", { local: ["admission", "form"], repos: [], global: [] }], // hogwarts has a `form` block; the old hook matched it too
  ["fix the admission form", "~/kun", { global: ["admission"], local: [] }],
  ["admission deadlines for masters programs in Germany", "~/kun", { global: ["admission"], alsoIncludes: "seek" }],
  ["mkan listing is broken", "~/kun", { repos: ["mkan"] }],
  ["mkan listing is broken", "~/mkan", { repos: [] }],
  ["deploy balqalam", "~/kun", { repos: ["hogwarts"] }],
  ["افتح بالقلم", "~/kun", { repos: ["hogwarts"] }],
  ["check hogwarts attendance", "~/kun", { repos: ["hogwarts"], named: ["attendance"], global: [] }],
  ["the timetable for grade 4 is wrong", "~/kun", { global: ["timetable"] }],
  ["parent portal shows the wrong child", "~/kun", { global: ["parent-portal"] }],
  ["my fees page totals are off", "~/kun", { global: ["my-fees"] }],
  ["fix the docs table", "~/kun", { none: true }], // kun has a `docs` block now, but it is on the light protocol and has no records
  ["update the dashboard settings", "~/kun", { none: true }],
  ["finance report is late", "~/kun", { none: true }],
  ["grades for the textbook loop", "~/kun", { none: true }],
  ["listings in kigali", "~/kun", { none: true }],
  ["like mkan, build a booking flow", "~/souq", { repos: ["mkan"] }],
  ["make souq look like shifa", "~/kun", { repos: ["souq", "shifa"] }],
  ["run the kun health check", "~/hogwarts", { repos: [] }],
  ["refactor the codebase registry", "~/kun", { repos: [] }],
  ["in codebase, add the blur atom", "~/kun", { repos: ["codebase"] }],
  ["open ~/marketing and fix the hero", "~/kun", { repos: ["marketing"] }],
  ["our marketing plan for Q1", "~/kun", { repos: [] }],
  ["the catalog of books", "~/kun", { repos: [] }],
  ["sync the catalog repo", "~/kun", { repos: ["catalog"] }],
  ["databayt/space careers page", "~/kun", { repos: ["space"] }],
  ["سجية اكتب قصة عن الخوف", "~/kun", { repos: ["sajiyah"] }],
  ["Sajia, a tip about fear", "~/kun", { repos: ["sajiyah"] }],
  ["sajiyah write a story about fear", "~/kun", { repos: ["sajiyah"] }],
  ["what's new in claude code", "~/kun", { skills: ["sync"], repos: [] }], // a trigger phrase of the sync skill
  ["admissions are open", "~/kun", { global: ["admission"] }],
  ["transportation routes for the buses", "~/kun", { global: ["transportation"] }],
  ["school dashboard is slow", "~/kun", { global: ["school-dashboard"] }],
  ["teaching scope for science", "~/kun", { global: ["teaching-scope"] }],
  ["school switcher dropdown", "~/kun", { global: ["school-switcher"] }],
  ["qbank automation job failed", "~/kun", { global: ["qbank-automation"] }],
  ["attendance in hogwarts", "~/hogwarts", { local: ["attendance"], repos: [] }],
  ["fix docs and table in hogwarts", "~/hogwarts", { local: ["table", "docs"] }],
  ["mkan's whatsapp agent", "~/kun", { repos: ["mkan"] }],
  ["hogwartsx is not a repo", "~/kun", { repos: [] }],
  ["remake the mkan.sd homepage", "~/kun", { repos: ["mkan"] }],
  ["shifa appointments", "~/kun", { repos: ["shifa"] }],
  ["ثبت القبول في المدرسة", "~/kun", { none: true }],
  ["good morning", "~/kun", { none: true }],
  // every repo and block is a keyword (2026-11-14): classes, light repos, domains, repo-before-block
  ["rich text editor toolbar is broken", "~/kun", { global: ["rich-text-editor"] }], // hyphenated, one owner → unique
  ["the booking flow double charges", "~/kun", { none: true }], // booking is a block in mkan and space → shared
  ["mkan booking double charges", "~/kun", { repos: ["mkan"], named: ["booking"], global: [] }],
  ["the cashier cannot print", "~/kun", { none: true }], // a plain single word → common
  ["the cashier cannot print", "~/food", { local: ["cashier"], repos: [] }], // food is light; cashier has records
  ["the menu modifiers are wrong", "~/food", { local: [] }], // light repo, no records → silent
  ["the food kitchen screen flickers", "~/kun", { repos: ["food"], named: ["kitchen"] }], // repo name right before its block
  ["space cafe prices", "~/kun", { repos: ["space"], named: ["cafe", "space"] }], // space also has a block called space
  ["a marketing video for the school", "~/kun", { none: true }], // mid-sentence words are ordinary words: no department, not the marketing repo
  ["a saas dashboard for a client", "~/kun", { none: true }], // both parts are engine words → shared
  ["the seek console is empty", "~/hogwarts", { none: true }], // kun's seek block is also a skill → shared
  ["in kun, the seek console is empty", "~/hogwarts", { repos: ["kun"], named: ["seek"] }],
  ["social drafts are stuck", "~/kun", { none: true }], // kun is light and its blocks have no records
  ["open spacehub.sd", "~/kun", { repos: ["space"] }],
  ["kun.databayt.org is down", "~/hogwarts", { repos: ["kun"] }],
  ["the databayt.org pricing page", "~/kun", { repos: ["marketing"] }],
  ["kun.databayt.org/seek shows nothing", "~/kun", { repos: [] }], // a domain alias never matches inside a longer host
  ["mail from support@databayt.org", "~/kun", { repos: [] }],
  ["report issue dialog", "~/hogwarts", { local: ["report-issue"], global: [] }],
  ["report issue dialog", "~/catalog", { none: true }], // six repos own it → shared
  // lane hint: a short prompt that opens with a fork-lane skill
  ["dev", "~/kun", { skill: "dev", lane: "mechanical" }],
  ["dev", "~/hogwarts", { skill: "dev", lane: "mechanical" }],
  ["health", "~/kun", { skill: "health", lane: "mechanical" }],
  ["watch kun.databayt.org", "~/hogwarts", { skill: "watch", lane: "research", repos: ["kun"] }],
  ["quick", "~/kun", { none: true }], // an inline lane: the skill's own frontmatter is enough
  ["plan the week with the team", "~/kun", { skills: ["weekly"], skill: null }], // weekly's trigger phrase, not the plan skill
  ["the dev server crashed again after the upgrade to next", "~/kun", { none: true }], // not a keyword prompt
  // trigger phrases: the documented wording routes without a description
  ["can you cut the silences from yesterday's clip", "~/kun", { skills: ["edit"] }],
  ["راجع الطابور", "~/kun", { skills: ["approve"] }],
  ["is it live yet", "~/hogwarts", { skills: ["watch"] }],
  ["we should check the report", "~/kun", { none: true }], // single plain words are left to the listing
  ["", "~/kun", { none: true }],
  // departments (2026-11-22): a word counts at the door (first, or after only repo/department words) or in an explicit form
  ["video for the launch", "~/kun", { depts: ["video"] }],
  ["الفيديو الجديد", "~/kun", { depts: ["video"] }],
  ["image for the hero", "~/kun", { depts: ["image"] }],
  ["الصور الجديدة", "~/kun", { depts: ["image"] }],
  ["marketing", "~/kun", { depts: ["marketing"], repos: [] }],
  ["التسويق لهذا الشهر", "~/kun", { depts: ["marketing"] }],
  ["sales numbers this week", "~/kun", { depts: ["sales"] }],
  ["المبيعات هذا الأسبوع", "~/kun", { depts: ["sales"] }],
  ["business review on friday", "~/kun", { depts: ["business"] }],
  ["الأعمال هذا الشهر", "~/kun", { depts: ["business"] }],
  ["support for the school", "~/kun", { depts: ["support"] }],
  ["الدعم الفني", "~/kun", { depts: ["support"] }],
  ["tech review of the stack", "~/kun", { depts: ["tech"] }],
  ["التقنية الجديدة", "~/kun", { depts: ["tech"] }],
  ["rnd on the new model", "~/kun", { depts: ["rnd"] }],
  ["voiceover for the hogwarts intro", "~/kun", { depts: ["video"], subs: ["video/voiceover>voiceover"] }], // a sub-department routes to its parent and names its sub-agent
  ["content: write a post about the radio", "~/kun", { depts: ["marketing"], subs: ["marketing/content>content"] }],
  ["brand: a new account for mkan", "~/kun", { depts: ["marketing"], subs: ["marketing/brand>brand"], repos: ["mkan"] }],
  ["brand kit for mkan", "~/kun", { depts: ["image", "marketing"], subs: ["image/graphics>graphics", "marketing/brand>brand"], repos: ["mkan"] }], // "brand kit" is said by two subs: both are named
  ["الهوية البصرية لمكان", "~/kun", { depts: ["marketing"], subs: ["marketing/brand>brand"] }],
  ["marketing: a post about the radio", "~/kun", { depts: ["marketing"], subs: [] }], // the department word names no sub
  ["leads for the schools we never messaged", "~/kun", { depts: ["sales"], subs: ["sales/leads>leads"] }],
  ["video for the launch", "~/kun", { depts: ["video"], subs: [] }], // the department word alone names no sub
  ["the voiceover is too quiet", "~/kun", { depts: [], subs: [] }], // a sub word mid-sentence is an ordinary word
  ["قسم التنسيق", "~/kun", { depts: ["business"] }],
  ["the new model needs r&d", "~/kun", { depts: ["rnd"] }], // rnd and r&d are not ordinary words: anywhere
  ["البحث والتطوير", "~/kun", { depts: ["rnd"] }],
  ["video pipeline page", "~/kun", { depts: ["video"], route: null }], // "pipeline" is not the crm lane inside a video prompt
  ["sales pipeline health", "~/kun", { depts: ["sales"], route: "crm" }], // sales keeps its crm lane
  ["the pipeline is stuck", "~/kun", { depts: [], route: "crm" }], // no department: the lane hit stays
  ["video hogwarts intro film", "~/kun", { depts: ["video"], repos: ["hogwarts"] }],
  ["hogwarts video intro film", "~/kun", { depts: ["video"], repos: ["hogwarts"] }],
  ["sales: quote a school", "~/kun", { depts: ["sales"] }],
  ["sales quote a school for 48 students", "~/kun", { depts: ["sales"] }],
  ["/marketing this week's calendar", "~/kun", { depts: ["marketing"] }],
  ["the marketing department needs a post", "~/kun", { depts: ["marketing"] }],
  ["قسم التسويق منشور عن الحضور", "~/kun", { depts: ["marketing"] }],
  ["فريق الدعم يحتاج رداً", "~/kun", { depts: ["support"] }],
  ["ask the tech team about it", "~/kun", { depts: ["tech"] }],
  ["dept:sales needs a quote", "~/kun", { depts: ["sales"] }],
  // false positives from the review: the word in the middle of a sentence is an ordinary word
  ["fix the image upload in the profile form", "~/kun", { depts: [] }],
  ["add support for dark mode", "~/kun", { depts: [] }],
  ["the business logic in the cart is wrong", "~/kun", { depts: [] }],
  ["tech debt in the auth module", "~/kun", { depts: [] }],
  ["record a video of the login flow", "~/kun", { depts: [] }],
  ["build a landing page for mkan", "~/kun", { repos: ["mkan"], depts: [] }],
  ["reference http://localhost:3000/en/docs/pipeline we are focusing on the film", "~/kun", { route: null }], // a word inside a URL is not a lane word
  ["see ~/kun/docs/pipeline.md for the film", "~/kun", { route: null }],
  // the site repo is `landing`: door position or explicit form, never "landing page"
  ["landing", "~/kun", { repos: ["marketing"], depts: [] }],
  ["landing fix the hero", "~/kun", { repos: ["marketing"] }],
  ["the landing repo needs a new footer", "~/kun", { repos: ["marketing"] }],
  ["in landing, fix the footer", "~/kun", { repos: ["marketing"] }],
  ["landing page for the school", "~/kun", { repos: [] }],
  ["the marketing repo needs a new footer", "~/kun", { repos: ["marketing"], depts: [] }], // explicit forms still name the repo
];
function test(idx) {
  let pass = 0;
  const fails = [];
  const times = [];
  for (const [prompt, proj, exp] of CASES) {
    const t = process.hrtime.bigint();
    const res = resolve(idx, prompt, proj ? proj.replace(/^~/, HOME) : null);
    times.push(Number(process.hrtime.bigint() - t) / 1e6);
    const ids = (a) => a.map((x) => x.id || x.key).sort().join(",");
    const errs = [];
    const eq = (name, got, want) => {
      if (want !== undefined && got !== [...want].sort().join(",")) errs.push(`${name}: got [${got}] want [${[...want].sort()}]`);
    };
    if (exp.none) {
      if (res.repos.length || res.local.length || res.named.length || res.global.length || res.skill || res.skills.length || (res.depts || []).length) errs.push(`expected nothing, got ${JSON.stringify({ depts: (res.depts || []).join(","), repos: ids(res.repos), local: ids(res.local), named: ids(res.named), global: ids(res.global) })}`);
    } else {
      eq("repos", ids(res.repos), exp.repos);
      eq("depts", (res.depts || []).join(","), exp.depts);
      eq("subs", (res.subs || []).map((x) => `${x.dept}/${x.sub}>${x.agent}`).join(","), exp.subs);
      if (exp.route !== undefined) {
        const lanesJ = readJSON(path.join(KUN, ".claude/engine.json"), {})?.lanes || {};
        const got = routeFor(res, prompt, lanesJ)?.lane || null;
        if (got !== exp.route) errs.push(`route: got ${got} want ${exp.route}`);
      }
      eq("local", res.local.map((b) => b.key).sort().join(","), exp.local);
      eq("named", res.named.map((b) => b.key).sort().join(","), exp.named);
      eq("global", res.global.map((b) => b.key).sort().join(","), exp.global);
      if (exp.alsoIncludes && !res.global.some((b) => b.also.includes(exp.alsoIncludes))) errs.push(`hint should name skill ${exp.alsoIncludes}`);
      if (exp.skill !== undefined && (res.skill?.name || null) !== exp.skill) errs.push(`skill: got ${res.skill?.name || null} want ${exp.skill}`);
      if (exp.lane && res.skill?.lane !== exp.lane) errs.push(`lane: got ${res.skill?.lane} want ${exp.lane}`);
      if (exp.skills !== undefined) eq("skills", res.skills.flatMap((x) => x.names).sort().join(","), exp.skills);
    }
    if (errs.length) fails.push(`✗ "${prompt}" @ ${proj}: ${errs.join("; ")}`);
    else pass++;
  }
  // lane routes: [task, lane routeLane() finds, lane --lane prints]
  const lanes = readJSON(path.join(KUN, ".claude/engine.json"), {})?.lanes || {};
  const LANE_CASES = [
    ["fix the login bug in hogwarts", "judge", "judge"],
    ["add a table to mkan listings", "build", "build"],
    ["how many leads in the crm", "crm", "crm"],
    ["where is the attendance form defined", "lookup", "lookup"],
    ["what should we charge, pricing", "captain", "judge"],
    ["hello", null, "build"],
    ["متابعة العملاء", "crm", "crm"],
  ];
  for (const [task, want, cli] of LANE_CASES) {
    const got = routeLane(task, lanes)?.lane || null;
    if (got !== want || laneFor(task, lanes) !== cli) fails.push(`✗ lane "${task}": routeLane ${got} want ${want}; --lane ${laneFor(task, lanes)} want ${cli}`);
    else pass++;
  }
  // the route as JSON: [text, options, what must hold]
  const JSON_CASES = [
    ["follow up the school that replied", { dept: "sales" }, (r) => r.lane === "crm" && r.skill === "funnel" && r.agent === "funnel" && r.data === classOf("private", path.join(KUN, "departments")) && r.dept === "sales" && r.preface.includes("<kun-route>") && r.words.includes("follow up")],
    ["add a table to mkan listings", { dept: "tech" }, (r) => r.lane === "build" && r.repo === "mkan" && r.data === "own"],
    ["the pipeline page needs a title", { dept: "video" }, (r) => r.lane !== "crm" && r.dept === "video" && r.data === "own"],
    ["the pipeline page needs a title", { dept: "sales" }, (r) => r.lane === "crm"],
    ["hello", { dept: "support" }, (r) => r.lane === null && r.skill === null && r.agent === null && r.mcp.length === 0 && r.preface === "" && r.data === classOf("private", path.join(KUN, "departments"))],
    ["fix the footer", { dept: "no such dept", repo: "hogwarts" }, (r) => r.dept === null && r.repo === "hogwarts" && r.data === "own"],
  ];
  for (const [text, opts, holds] of JSON_CASES) {
    const r = routeJson(idx, text, { ...opts, lanes });
    if (holds(r)) pass++;
    else fails.push(`✗ json "${text}" ${JSON.stringify(opts)}: ${JSON.stringify({ ...r, preface: r.preface.slice(0, 60) })}`);
  }
  // no index on this computer: the lane and the data class still answer, nothing else, and nothing is built
  const bare = routeJson(null, "how many leads in the crm", { dept: "sales", lanes });
  if (bare.lane === "crm" && bare.data === classOf("private", path.join(KUN, "departments")) && bare.preface === "" && bare.index === false && bare.repo === null) pass++;
  else fails.push(`✗ json without an index: ${JSON.stringify(bare)}`);
  // learned vocabulary: a lane word inside a learned phrase of another department is not a lane signal
  const fx = path.join(os.tmpdir(), `kun-gate-vocab-${process.pid}.json`);
  const prevVocab = process.env.KUN_GATE_VOCAB;
  fs.writeFileSync(fx, JSON.stringify({ version: 1, phrases: [{ phrase: "prompt pipeline", dept: "tech", weight: 2.5, count: 14 }], misroutes: [] }));
  process.env.KUN_GATE_VOCAB = fx;
  gateVocab(true);
  const VOCAB_CASES = [
    ["design the prompt pipeline for the main gate", null],
    ["check the sales pipeline", "crm"],
  ];
  for (const [task, want] of VOCAB_CASES) {
    const got = routeLane(task, lanes)?.lane || null;
    if (got !== want) fails.push(`✗ vocab lane "${task}": got ${got} want ${want}`);
    else pass++;
  }
  if (prevVocab === undefined) delete process.env.KUN_GATE_VOCAB;
  else process.env.KUN_GATE_VOCAB = prevVocab;
  fs.rmSync(fx, { force: true });
  gateVocab(true);
  const total = CASES.length + LANE_CASES.length + JSON_CASES.length + 1 + VOCAB_CASES.length;
  times.sort((a, b) => a - b);
  const p95 = times[Math.floor(times.length * 0.95)];
  console.log(`resolve --test: ${pass}/${total} pass · per-prompt p95 ${p95.toFixed(2)} ms`);
  for (const f of fails) console.log(f);
  return fails.length === 0;
}

// ── main ───────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const ms = () => Number(process.hrtime.bigint() - T0) / 1e6;
try {
  if (args[0] === "--build") {
    const idx = build();
    const cls = (c) => Object.values(idx.keywords).filter((k) => k.class === c).length;
    console.log(`resolve: index built — ${Object.keys(idx.repos).length} repos, ${Object.keys(idx.blocks).length} with blocks, ${Object.keys(idx.keywords).length} block keywords (${cls("unique")} unique, ${cls("shared")} shared, ${cls("common")} common) → ${INDEX}`);
  } else if (args[0] === "--page") {
    const idx = build();
    if (page(idx, args.includes("--force"))) console.log(`resolve: wrote ${PAGE}`);
    else process.exitCode = 1;
  } else if (args[0] === "--hook") {
    if (!process.env.KUN_HEADLESS) {
      const idx = readJSON(INDEX);
      if (idx) {
        const input = readJSON("/dev/stdin", {}) || {};
        // Background-task and system notifications arrive as user turns, so this hook fires
        // on them too — and their paths ("output-file", repo names in commands) routed like
        // a request (2026-11-02: a hogwarts `file` block pointer from a task notification).
        // Only words a person typed route.
        const said = /<task-notification>|\[SYSTEM NOTIFICATION|^\s*<system-reminder>/.test(input.prompt || "") ? "" : input.prompt || "";
        const res = resolve(idx, said, process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
        const lanes = readJSON(path.join(KUN, ".claude/engine.json"), {})?.lanes || {};
        const route = said ? routeFor(res, said, lanes) : null;
        const out = render(idx, res, route, lanes);
        if (out) {
          process.stdout.write(out + "\n");
          const hit = { ts: new Date().toISOString(), project: res.project, ...(res.skill ? { skill: res.skill.name, lane: res.skill.lane } : {}), ...(route ? { route: route.lane } : {}), ...(res.depts.length ? { depts: res.depts } : {}), ...(res.skills.length ? { phrases: res.skills.map((x) => `${x.names.join("|")}:${x.phrase}`) } : {}), repos: res.repos.map((r) => r.id), local: res.local.map((b) => b.key), named: res.named.map((b) => `${b.repo}/${b.key}`), global: res.global.map((b) => `${b.repo}/${b.key}`), ms: Math.round(ms()) };
          try {
            fs.mkdirSync(path.dirname(LOG), { recursive: true });
            fs.appendFileSync(LOG, JSON.stringify(hit) + "\n");
          } catch {}
        }
      }
    }
  } else if (args[0] === "--lane") {
    // the lane for a task, one word on stdout: `resolve.mjs --lane "<task>"` or the task on stdin
    let task = args.slice(1).join(" ");
    if (!task.trim()) {
      try {
        task = fs.readFileSync(0, "utf8");
      } catch {}
    }
    const lanes = readJSON(path.join(KUN, ".claude/engine.json"), {})?.lanes || {};
    console.log(laneFor(task, lanes));
  } else if (args[0] === "--route") {
    const idx = readJSON(INDEX) || build();
    const res = resolve(idx, args.slice(1).join(" "), null);
    const allowed = new Set(Object.values(idx.repos).filter((r) => r.source === "registry" && r.path).map((r) => r.id));
    const pick = res.repos.map((r) => r.id).find((id) => allowed.has(id)) || res.global.map((b) => b.repo).find((id) => allowed.has(id)) || "kun";
    console.log(pick);
  } else if (args[0] === "--json") {
    // the route for the Machine app, one object on one line; reads the index, never builds it
    const flags = new Set(["--dept", "--repo", "--project"]);
    const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] || null : null);
    const text = args.slice(1).filter((a, i, all) => !flags.has(a) && !flags.has(all[i - 1])).join(" ");
    console.log(JSON.stringify(routeJson(readJSON(INDEX), text, { dept: flag("--dept"), repo: flag("--repo"), project: flag("--project") })));
  } else if (args[0] === "--eval") {
    // Deterministic dispatch on the labeled cases (extract-dispatch-cases.mjs --json): how often
    // does the router alone name the right skill, with no model and no description read?
    const idx = readJSON(INDEX) || build();
    const cases = (readJSON(args[1], {}) || {}).cases || [];
    const t = { pos: 0, posHit: 0, phrasePos: 0, phraseHit: 0, none: 0, noneClean: 0, miss: [] };
    for (const c of cases) {
      const res = resolve(idx, c.prompt, path.join(HOME, "kun"));
      const named = [...res.skills.flatMap((x) => x.names), ...(res.skill ? [res.skill.name] : [])];
      const first = c.prompt.toLowerCase().trim().split(/\s+/)[0];
      if (c.label && c.label !== "none" && c.label !== null) {
        t.pos++;
        const phrase = c.prompt.trim().split(/\s+/).length >= 2 || /[^\x00-\x7f]/.test(c.prompt);
        if (phrase) t.phrasePos++;
        const hit = named.includes(c.label) || first === c.label;
        if (hit) t.posHit++;
        if (phrase && named.includes(c.label)) t.phraseHit++;
        if (phrase && !named.includes(c.label) && t.miss.length < 12) t.miss.push(`${c.label} ← "${c.prompt}" (got ${named.join(",") || "nothing"})`);
      } else {
        t.none++;
        if (!named.length) t.noneClean++;
      }
    }
    console.log(`resolve --eval: ${cases.length} labeled cases`);
    console.log(`  a skill is expected: ${t.pos} — the router names it (phrase or the skill's own name first) in ${t.posHit} (${((100 * t.posHit) / Math.max(1, t.pos)).toFixed(1)}%)`);
    console.log(`  of those, multi-word or Arabic phrases: ${t.phrasePos} — hinted ${t.phraseHit} (${((100 * t.phraseHit) / Math.max(1, t.phrasePos)).toFixed(1)}%)`);
    console.log(`  no skill is expected: ${t.none} — the router stays silent in ${t.noneClean} (${((100 * t.noneClean) / Math.max(1, t.none)).toFixed(1)}%)`);
    for (const m of t.miss) console.log(`  miss: ${m}`);
  } else if (args[0] === "--test") {
    const idx = readJSON(INDEX) || build();
    process.exitCode = test(idx) ? 0 : 1;
  } else {
    const idx = readJSON(INDEX) || build();
    const proj = args.includes("--project") ? args[args.indexOf("--project") + 1] : null;
    const text = args.filter((a, i) => a !== "--project" && args[i - 1] !== "--project").join(" ");
    console.log(JSON.stringify(resolve(idx, text, proj), null, 1));
  }
} catch (err) {
  // a router must never block a prompt
  if (args[0] !== "--hook") console.error(`resolve: ${err?.message || err}`);
}
