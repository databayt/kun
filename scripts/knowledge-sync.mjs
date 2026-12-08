#!/usr/bin/env node
// Mac side of the company knowledge: reads the docs, memory, support answers and block READMEs, cuts them into
// chunks and pushes them to kun (POST /api/machine/knowledge), where the MCP server at /api/mcp searches them.
//
//   node scripts/knowledge-sync.mjs [--dry-run | --no-send] [--login <login>] [--api <url>]
//
// Sources (a missing one is skipped):
//   kun/docs          <kun>/content/docs/**/*.mdx                                   scope public   (*.ar.mdx = ar)
//   kun/memory        <kun>/.claude/memory/{facts/*.md, decisions/*.md, learnings.md, captain_journal.md}  scope team
//   hogwarts/support  <hogwarts>/content/docs-{ar,en}/support/**/*.mdx              scope support  (lang from the folder)
//   team/group        ~/.claude/state/team/knowledge/*.md (from the team group; private, never in git)  scope team
//   hogwarts/blocks   <hogwarts>/src/components/**/README.md, depth <= 3            scope team
// Text is Arabic-normalised here, before upload (same rules as src/lib/knowledge/normalize.ts) and cut at `##` headings,
// ~1,500 characters a chunk. hash = sha256(body); the server only rewrites chunks whose hash changed, and a complete
// source also deletes the chunks that are no longer in it.
// Token: KUN_MACHINE_TOKEN, else the keychain (service org.databayt.kun.machine, account <login>/KUN_MACHINE_TOKEN). Needs engine rights.
// --dry-run / --no-send read and print the counts and send nothing (no token needed).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { refusePublic } from "../.claude/scripts/lib/public-guard.mjs";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const NO_SEND = flag("dry-run") || flag("no-send");
const login = opt("login") || process.env.KUN_LOGIN || "abdout";
const api = (opt("api") || process.env.KUN_API || "https://kun.databayt.org").replace(/\/+$/, "");
const kun = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const hogwarts = (process.env.HOGWARTS_DIR || "").trim() || join(homedir(), "hogwarts");

const MAX_CHUNK = 1500; // characters a chunk grows to before it is split at a paragraph
const HARD_CUT = 3000; // a single paragraph longer than this is cut (Arabic = 2 bytes a letter; the server caps a chunk at 8 KB)
const BATCH = 500;

/** Identical to src/lib/knowledge/normalize.ts. */
const normalizeArabic = (t) =>
  t.replace(/[ً-ٰٟـ]/g, "").replace(/[آأإٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const isArabic = (s) => (s.match(/[؀-ۿ]/g) ?? []).length > s.length / 6;

function token() {
  const env = (process.env.KUN_MACHINE_TOKEN || "").trim();
  if (env) return env;
  try {
    return execFileSync("/usr/bin/security", ["find-generic-password", "-s", "org.databayt.kun.machine", "-a", `${login}/KUN_MACHINE_TOKEN`, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/** Every file under dir matching `keep`, up to `depth` directory levels below it. */
function walk(dir, keep, depth = 12, level = 0) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isDirectory()) {
      if (level < depth) out.push(...walk(p, keep, depth, level + 1));
    } else if (keep(name)) out.push(p);
  }
  return out;
}

/** { meta, text }: frontmatter parsed shallowly (title/name), then MDX reduced to plain Markdown. */
function clean(raw) {
  let text = raw.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const meta = {};
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (fm) {
    for (const line of fm[1].split("\n")) {
      const m = /^(title|name|description):\s*(.+)$/.exec(line);
      if (m) meta[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
    }
    text = text.slice(fm[0].length);
  }
  // Outside code fences only: imports/exports, HTML comments, JSX tags (kept: the text inside them).
  const lines = [];
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence) {
      if (/^\s*(import|export)\s.+/.test(line)) continue;
      const l = line.replace(/<!--.*?-->/g, "").replace(/<\/?[A-Z][A-Za-z0-9.]*(\s[^<>]*)?\/?>/g, "").replace(/\{\/\*.*?\*\/\}/g, "");
      if (l.trim() === "" && line.trim() !== "") continue; // the line was only JSX
      lines.push(l.replace(/\s+$/, ""));
    } else lines.push(line);
  }
  return { meta, text: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() };
}

/** Split a section body into pieces of about MAX_CHUNK characters, at paragraph boundaries. */
function pieces(body) {
  const out = [];
  let cur = "";
  const push = () => cur.trim() && out.push(cur.trim());
  for (const para of body.split(/\n{2,}/)) {
    for (let p = para; p.length; p = p.slice(HARD_CUT)) {
      const part = p.length > HARD_CUT ? p.slice(0, HARD_CUT) : p;
      if (cur && cur.length + part.length + 2 > MAX_CHUNK) {
        push();
        cur = "";
      }
      cur += (cur ? "\n\n" : "") + part;
      if (p.length <= HARD_CUT) break;
    }
  }
  push();
  return out;
}

/** The chunks of one Markdown/MDX file: split at `##`, long sections split again ("Heading (2)"). */
function chunksOf(file, { path, url, lang, scope, titleFallback }) {
  // NUL and other C0 controls (bar tab/newline) are invalid in Postgres text: drop them before anything else.
  const { meta, text } = clean(readFileSync(file, "utf8").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ""));
  if (!text) return [];
  const h1 = /^# (.+)$/m.exec(text);
  const title = normalizeArabic(meta.title || meta.name || (h1 && h1[1].trim()) || titleFallback).replace(/[\u0000-\u001f]/g, " ").slice(0, 200);
  const sections = [];
  let heading = "";
  let buf = [];
  let fence = false;
  const flush = () => {
    const body = buf.join("\n").trim();
    if (body) sections.push({ heading, body });
    buf = [];
  };
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = !fence && /^##\s+(.+)$/.exec(line);
    if (m) {
      flush();
      heading = m[1].replace(/[\u0000-\u001f]/g, " ").trim();
    } else buf.push(line);
  }
  flush();
  const seen = new Map();
  const out = [];
  for (const s of sections) {
    const parts = pieces(s.body);
    parts.forEach((part, i) => {
      let h = normalizeArabic(s.heading) + (i ? ` (${i + 1})` : "");
      const n = (seen.get(h) ?? 0) + 1;
      seen.set(h, n);
      if (n > 1) h = `${h} [${n}]`; // a repeated heading in one file
      const body = normalizeArabic(part);
      out.push({ path, url, title, heading: h.slice(0, 200), body, lang: lang ?? (isArabic(body) ? "ar" : "en"), scope, hash: sha256(body), ord: out.length });
    });
  }
  return out;
}

const rel = (repo, root, f) => `${repo}/${relative(root, f)}`;

function kunDocs() {
  const root = join(kun, "content/docs");
  return walk(root, (n) => n.endsWith(".mdx")).flatMap((f) => {
    const r = relative(root, f).replace(/\.mdx$/, "");
    const ar = /\.ar$/.test(r);
    const slug = r.replace(/\.ar$/, "").replace(/(^|\/)index$/, "");
    return chunksOf(f, { path: rel("kun", kun, f), url: `https://kun.databayt.org/${ar ? "ar" : "en"}/docs/${slug}`.replace(/\/$/, ""), lang: ar ? "ar" : "en", scope: "public", titleFallback: basename(slug || "docs") });
  });
}

function kunMemory() {
  const mem = join(kun, ".claude/memory");
  const files = [
    ...walk(join(mem, "facts"), (n) => n.endsWith(".md") && !["MEMORY.md", "README.md"].includes(n)),
    ...walk(join(mem, "decisions"), (n) => n.endsWith(".md")),
    ...["learnings.md", "captain_journal.md"].map((n) => join(mem, n)).filter(existsSync),
  ];
  return files.flatMap((f) => chunksOf(f, { path: rel("kun", kun, f), url: null, scope: "team", titleFallback: basename(f, ".md") }));
}

function hogwartsSupport() {
  return ["ar", "en"].flatMap((lang) => {
    const root = join(hogwarts, `content/docs-${lang}/support`);
    return walk(root, (n) => n.endsWith(".mdx")).flatMap((f) => chunksOf(f, { path: rel("hogwarts", hogwarts, f), url: null, lang, scope: "support", titleFallback: basename(f, ".mdx") }));
  });
}

function hogwartsBlocks() {
  const root = join(hogwarts, "src/components");
  return walk(root, (n) => n === "README.md", 3).flatMap((f) =>
    chunksOf(f, { path: rel("hogwarts", hogwarts, f), url: null, scope: "team", titleFallback: `${basename(dirname(f))} block` }),
  );
}

// What the team decided in its group (the `team` skill writes these). A file with a phone number, an email or a key is
// skipped whole: the page is wrong, not the line.
function teamGroup() {
  const root = join(process.env.TEAM_STATE_DIR || join(homedir(), ".claude/state/team"), "knowledge");
  return walk(root, (n) => n.endsWith(".md")).flatMap((f) => {
    const why = refusePublic({ body: readFileSync(f, "utf8") });
    if (why) {
      console.error(`knowledge-sync: skipped ${basename(f)}: ${why}`);
      return [];
    }
    return chunksOf(f, { path: rel("team", root, f), url: null, lang: "en", scope: "team", titleFallback: basename(f, ".md") });
  });
}

const SOURCES = [
  ["kun/docs", kunDocs],
  ["kun/memory", kunMemory],
  ["team/group", teamGroup],
  ["hogwarts/support", hogwartsSupport],
  ["hogwarts/blocks", hogwartsBlocks],
];

async function post(tok, body) {
  const res = await fetch(`${api}/api/machine/knowledge`, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

const tok = NO_SEND ? "" : token();
if (!NO_SEND && !tok) {
  console.error(`knowledge-sync: no machine token (set KUN_MACHINE_TOKEN or store it in the keychain: org.databayt.kun.machine / ${login}/KUN_MACHINE_TOKEN)`);
  process.exit(1);
}

let failed = 0;
for (const [source, read] of SOURCES) {
  let chunks;
  try {
    chunks = read();
  } catch (e) {
    console.error(`${source}: read failed — ${e.message}`);
    failed++;
    continue;
  }
  if (!chunks.length) {
    console.log(`${source}: no chunks (source missing or empty) — skipped`);
    continue;
  }
  // (path, heading) is the key on the server: make it unique, and never send a chunk the server would refuse.
  const keys = new Set();
  for (const c of chunks) {
    while (keys.has(`${c.path}\u0000${c.heading}`)) c.heading += "'";
    keys.add(`${c.path}\u0000${c.heading}`);
    if (Buffer.byteLength(c.body) > 8192) throw new Error(`${c.path}: a chunk is over 8 KB`);
  }
  const paths = new Set(chunks.map((c) => c.path)).size;
  const bytes = chunks.reduce((n, c) => n + Buffer.byteLength(c.body), 0);
  if (NO_SEND) {
    if (process.env.KNOWLEDGE_DUMP) appendFileSync(process.env.KNOWLEDGE_DUMP, JSON.stringify({ source, chunks, complete: true }) + "\n");
    console.log(`${source}: ${chunks.length} chunks from ${paths} files, ${(bytes / 1024).toFixed(0)} KB (not sent)`);
    continue;
  }
  try {
    const multi = chunks.length > BATCH;
    const keep = multi ? chunks.map((c) => [c.path, c.heading]) : undefined;
    let changed = 0;
    let deleted = 0;
    for (let i = 0; i < chunks.length; i += BATCH) {
      const last = i + BATCH >= chunks.length;
      const r = await post(tok, { source, chunks: chunks.slice(i, i + BATCH), complete: last, ...(last && keep ? { keep } : {}) });
      changed += r.changed;
      deleted += r.deleted;
    }
    console.log(`${source}: ${chunks.length} chunks from ${paths} files — ${changed} changed, ${deleted} deleted`);
  } catch (e) {
    console.error(`${source}: push failed — ${e.message}`);
    failed++;
  }
}
process.exit(failed ? 1 : 0);
