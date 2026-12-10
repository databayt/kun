#!/usr/bin/env node
// sync-mcp-data.mjs — derive the bundled support-knowledge JSON of the kun MCP from the hogwarts checkout.
//   node scripts/support/sync-mcp-data.mjs            write src/lib/mcp/support/data/*.json
//   node scripts/support/sync-mcp-data.mjs --check    exit 1 when a file is stale (no write)
// Source dir: HOGWARTS_DIR (default ~/hogwarts). Output is deterministic (sorted keys, stable order).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, "../../src/lib/mcp/support/data");
const HOG = process.env.HOGWARTS_DIR || path.join(os.homedir(), "hogwarts");
const CHATBOT = path.join(HOG, "src/components/chatbot");
const MANIFEST = path.join(HOG, "src/components/docs/media-manifest.json");

const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);

export function build() {
  const routes = read(path.join(CHATBOT, "support-routes.json"));
  // code-index: names and routes only; drop empty labels, dedupe.
  const seen = new Set();
  const codeIndex = read(path.join(CHATBOT, "support-code-index.json"))
    .map((e) => ({ kind: e.kind, route: e.route, label_ar: e.label_ar || "", label_en: e.label_en || "" }))
    .filter((e) => { const k = `${e.kind}|${e.route}|${e.label_ar}|${e.label_en}`; return !seen.has(k) && seen.add(k); })
    .sort((a, b) => a.route.localeCompare(b.route) || a.kind.localeCompare(b.kind) || a.label_en.localeCompare(b.label_en));
  const kb = read(path.join(CHATBOT, "support-index.json"))
    .map((g) => ({ slug: g.slug, title: g.title, summary: g.summary, answer: g.answer, keywords: g.keywords || [], roles: g.roles || [], flow: g.flow || null, guide: g.guide || null, routes: g.routes || [], sales: !!g.sales }))
    .sort((a, b) => a.slug.localeCompare(b.slug));
  // videos: every flow video/reel/support clip (keys "<flow>/<variant>-<lang>"); not the marketing loops (story, hero-3d).
  const manifest = read(MANIFEST);
  const videos = [];
  for (const [id, m] of Object.entries(manifest)) {
    if (m.kind !== "video" || !id.includes("/")) continue;
    const mm = /^(.+)\/([a-z0-9-]+?)-(ar|en)$/.exec(id);
    if (!mm) continue;
    const mp4 = (m.sources || []).filter((s) => !/av01/.test(s.type)).pop() || (m.sources || [])[0];
    if (!mp4) continue;
    videos.push({ id, flow: mm[1], variant: mm[2], lang: mm[3], title: m.title, url: mp4.src, poster: m.poster || null, duration: m.duration, width: m.width, height: m.height, captions: (m.tracks || []).map((t) => ({ lang: t.srclang, url: t.src })) });
  }
  videos.sort((a, b) => a.id.localeCompare(b.id));
  return { "routes.json": routes, "code-index.json": codeIndex, "kb.json": kb, "videos.json": videos };
}

const files = build();
const text = (v) => JSON.stringify(sortKeys(v), null, 1) + "\n";
const check = process.argv.includes("--check");
let stale = 0;
fs.mkdirSync(OUT, { recursive: true });
for (const [name, v] of Object.entries(files)) {
  const f = path.join(OUT, name), next = text(v);
  const cur = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
  if (cur === next) { console.log(`ok     ${name} (${next.length} B)`); continue; }
  if (check) { console.log(`STALE  ${name}`); stale++; continue; }
  fs.writeFileSync(f, next);
  console.log(`wrote  ${name} (${next.length} B)`);
}
if (check && stale) process.exit(1);
