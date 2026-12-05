#!/usr/bin/env node
// hogwarts-support — a stdio MCP server: one source for the support answer on this Mac, shared by Claude Code, Machine and the loop.
//
// Tools (all READ-ONLY; nothing here writes a file, a case or GitHub):
//   search_kb    LIVE knowledge-base entries + the public help guides, ranked by the loop's own word-overlap logic (route.mjs rankKb, lib.mjs rankGuides)
//   find_route   the page route for a thing a person wants to do (hogwarts support-routes.json / support-code-index.json; absent = says so)
//   search_code  ripgrep (grep fallback) over ~/hogwarts/src, 30 hits max; never outside ~/hogwarts/src, never an .env* file
//   list_cases   cases in ~/.claude/state/support/cases.json, filtered; metadata only
//   get_case     one case: metadata + the private reading + the rendered formula. The raw case text file is never returned (phone-number-like digit runs are masked in what is).
// No SDK dependency: minimal JSON-RPC 2.0 over stdio, newline-delimited — the same pattern as scripts/web/mcp.mjs (kun-seats).
// Run: node scripts/support/mcp.mjs   (registered as "hogwarts-support" in .claude/mcp.json)
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { HERE, HOGWARTS, STATE_DIR, cacheRoot, readJson, guideBySlug, rankGuides } from "./lib.mjs";
import { kbEntries, rankKb, words } from "./route.mjs";

const RULE = "Read-only support knowledge for the hogwarts school SaaS. Private, Mac-local: never paste a case's text, a name, a phone number or a PIN into GitHub or a public place.";
const CASE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/;
const MAX_HITS = 30, LINE_MAX = 200;

const text = (obj, isError = false) => ({ content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 1) }], ...(isError ? { isError: true } : {}) });
const refuse = (error) => text({ ok: false, error }, true);
const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
const schoolNames = () => fs.readdirSync(path.join(HERE, "schools")).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
// A digit run that could be a phone number (7+ digits, optional + and separators) is masked in free text we return from private files.
const maskNumbers = (s) => String(s || "").replace(/\+?\d(?:[\s().-]?\d){6,}/g, "[number]");

// ── search_kb ─────────────────────────────────────────────────────────────────────────────────────
export function searchKb({ query, school } = {}) {
  if (!clip(query, 400)) return refuse("query is required");
  const known = schoolNames();
  const entries = kbEntries().filter((e) => !school || e.school === school || !known.includes(e.school));
  const tw = words(query);
  const kb = rankKb(tw, entries).slice(0, 5).map(({ e, n }) => {
    const g = guideBySlug(e.guideSlug);
    return { source: "kb", id: e.id, score: n, symptom: e.symptom, guideSlug: e.guideSlug, answer: g?.answer || null };
  });
  const gd = rankGuides(query).slice(0, 5).map(({ g, hits }) => ({ source: "guide", guideSlug: g.slug, score: hits, symptom: g.title, answer: g.answer }));
  return text({ ok: true, query: clip(query, 120), kb, guides: gd, note: kb.length + gd.length ? undefined : "no LIVE KB entry or guide matches; say we are checking and ask for the exact error text or a screenshot" });
}

// ── find_route ────────────────────────────────────────────────────────────────────────────────────
const ROUTE_FILES = ["support-routes.json", "support-code-index.json"];
function flat(v, out = []) { // every string of an entry, however it is shaped
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => flat(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => flat(x, out));
  return out;
}
export function findRoute({ what } = {}) {
  if (!clip(what, 400)) return refuse("what is required");
  const dir = path.join(HOGWARTS, "src/components/chatbot");
  const tw = words(what);
  const found = [], missing = [];
  for (const f of ROUTE_FILES) {
    const j = readJson(path.join(dir, f), null);
    if (j == null) { missing.push(f); continue; }
    const items = Array.isArray(j) ? j : Object.entries(j).map(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? { key: k, ...v } : { key: k, value: v }));
    for (const it of items) {
      const n = [...words(flat(it).join(" "))].filter((w) => tw.has(w)).length;
      if (n > 0) found.push({ file: f, score: n, entry: it });
    }
  }
  found.sort((a, b) => b.score - a.score);
  return text({ ok: true, what: clip(what, 120), matches: found.slice(0, 8), ...(missing.length ? { missing, note: missing.join(", ") + " not present in hogwarts yet" } : {}) });
}

// ── search_code ───────────────────────────────────────────────────────────────────────────────────
// Only ever HOGWARTS/src (real path); the argument vector is built here, never a shell string.
const SRC = () => path.join(HOGWARTS, "src");
const BAD_GLOB = /(^|[\\/])\.\.([\\/]|$)|^[\\/~]|\.env|\0/i;
export function searchCode({ query, glob } = {}) {
  if (!clip(query, 300)) return refuse("query is required");
  if (String(query).includes("\0")) return refuse("bad query");
  if (glob != null && glob !== "" && (typeof glob !== "string" || BAD_GLOB.test(glob) || glob.length > 120)) return refuse("glob refused: it must be a relative pattern inside src, with no .., no absolute path and no .env");
  let root;
  try { root = fs.realpathSync(SRC()); const top = fs.realpathSync(HOGWARTS); if (root !== path.join(top, "src")) return refuse("src resolves outside the hogwarts checkout"); }
  catch { return refuse("hogwarts src not found at " + SRC()); }
  const secret = ["!.env*", "!**/.env*", "!*.pem", "!*.key"];
  const hasRg = spawnSync("rg", ["--version"], { encoding: "utf8" }).status === 0;
  let r;
  if (hasRg) {
    const args = ["-n", "--no-heading", "--color", "never", "-F", "-i", "--max-count", "5", "--max-columns", "400", ...(glob ? ["-g", glob] : []), ...secret.flatMap((g) => ["-g", g]), "-e", query, "--", root];
    r = spawnSync("rg", args, { encoding: "utf8", timeout: 30000, maxBuffer: 1 << 24 });
  } else {
    const args = ["-rnIFi", "--exclude-dir=node_modules", "--exclude-dir=.next", "--exclude=.env*", "--exclude=*.pem", "--exclude=*.key", ...(glob ? ["--include=" + glob.replace(/^\*\*\//, "")] : []), "-e", query, "--", root];
    r = spawnSync("grep", args, { encoding: "utf8", timeout: 30000, maxBuffer: 1 << 24 });
  }
  if (r.error) return refuse("search failed: " + r.error.code);
  const hits = [];
  for (const l of (r.stdout || "").split("\n")) {
    const m = /^(.*?):(\d+):(.*)$/.exec(l);
    if (!m) continue;
    const rel = path.relative(path.dirname(root), m[1]);
    if (rel.startsWith("..") || path.basename(rel).startsWith(".env")) continue; // belt and braces
    hits.push({ at: rel + ":" + m[2], line: clip(m[3], LINE_MAX) });
    if (hits.length >= MAX_HITS) break;
  }
  return text({ ok: true, query: clip(query, 120), tool: hasRg ? "rg" : "grep", count: hits.length, capped: hits.length >= MAX_HITS, hits });
}

// ── cases ─────────────────────────────────────────────────────────────────────────────────────────
const loadCases = () => readJson(path.join(STATE_DIR, "cases.json"), { cases: [] }).cases || [];
const brief = (c) => ({ id: c.id, school: c.school, stage: c.stage, topic: c.topic, kind: c.kind || null, door: c.door || null, tier: c.tier, lane: c.lane, waitingOn: c.waitingOn, issue: c.issue || null, openedAt: c.openedAt, updatedAt: c.updatedAt });
export function listCases({ stage, door, kind, limit } = {}) {
  const n = Math.max(1, Math.min(100, Number(limit) || 20));
  const rows = loadCases().filter((c) => (!stage || c.stage === stage) && (!door || c.door === door) && (!kind || c.kind === kind));
  return text({ ok: true, total: rows.length, shown: Math.min(n, rows.length), cases: rows.slice(-n).reverse().map(brief) });
}
export function getCase({ id } = {}) {
  if (!CASE_ID.test(String(id || ""))) return refuse("id is required (a case id like alabidae-20261205-001)");
  const c = loadCases().find((x) => x.id === id);
  if (!c) return refuse("no such case: " + id);
  const sname = String(c.school || "");
  if (!schoolNames().includes(sname)) return refuse("case has an unknown school");
  const priv = (sub, ext) => { const f = path.join(cacheRoot(), sname, sub, id + ext); try { return maskNumbers(fs.readFileSync(f, "utf8")); } catch { return null; } };
  const raw = readJson(path.join(cacheRoot(), sname, "cases", id + ".json"), null); // read for metadata only; its text fields are never returned
  const meta = readJson(path.join(STATE_DIR, "cases-meta.json"), {})[id] || {};
  return text({
    ok: true, case: brief(c),
    meta: { note: meta.note, blocked: meta.blocked, closedBy: c.closedBy || meta.closedBy || null, planNote: meta.plan },
    raw: raw ? { door: raw.door || null, senderRole: raw.senderRole || null, lang: raw.lang || null, hasReply: !!raw.reply, guideSlug: raw.triage?.guideSlug || null, textOmitted: true } : null,
    reading: priv("readings", ".md"), formula: priv("prompts", ".md"),
  });
}

// ── MCP plumbing (same shape as scripts/web/mcp.mjs) ───────────────────────────────────────────────
export const TOOLS = [
  { name: "search_kb", description: "Search the school support knowledge: LIVE KB entries and the public help guides, ranked by word overlap. Returns symptom, answer and guideSlug. " + RULE,
    inputSchema: { type: "object", properties: { query: { type: "string", description: "The question as the person asked it (Arabic or English)." }, school: { type: "string", description: "Optional school config name, e.g. alabidae." } }, required: ["query"] } },
  { name: "find_route", description: "Find the hogwarts page route (and the code index entry) for a thing a person wants to do, e.g. 'add a teacher'.",
    inputSchema: { type: "object", properties: { what: { type: "string" } }, required: ["what"] } },
  { name: "search_code", description: "Fixed-string, case-insensitive search over ~/hogwarts/src (rg, else grep). At most 30 hits as file:line plus the line trimmed to 200 chars. Never leaves src, never reads .env* files.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, glob: { type: "string", description: "Optional relative file glob, e.g. '*.tsx' or 'components/chatbot/**'." } }, required: ["query"] } },
  { name: "list_cases", description: "List support cases (metadata only, newest first). " + RULE,
    inputSchema: { type: "object", properties: { stage: { type: "string" }, door: { type: "string", description: "report | chatbot | whatsapp" }, kind: { type: "string", description: "guide | change | both" }, limit: { type: "number", description: "Default 20, max 100." } } } },
  { name: "get_case", description: "One case: metadata, the private reading (voice/video/images as text) and the rendered formula. The raw case text is never returned. " + RULE,
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
];
const HANDLERS = { search_kb: searchKb, find_route: findRoute, search_code: searchCode, list_cases: listCases, get_case: getCase };

export async function callTool(name, args = {}) {
  const h = HANDLERS[name];
  if (!h) throw Object.assign(new Error("unknown tool " + name), { rpc: -32602 });
  try { return h(args || {}); } catch (e) { return refuse(String(e.message || e).split("\n")[0]); }
}

const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
export async function handle(msg, out = send) {
  const { id, method, params } = msg;
  const isNote = id === undefined || id === null;
  try {
    if (method === "initialize") return out({ id, result: { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "hogwarts-support", version: "1.0.0" }, instructions: RULE } });
    if (method === "ping") return out({ id, result: {} });
    if (method === "tools/list") return out({ id, result: { tools: TOOLS } });
    if (method === "tools/call") return out({ id, result: await callTool(params?.name, params?.arguments || {}) });
    if (isNote) return; // notifications/initialized, cancelled, ...
    out({ id, error: { code: -32601, message: "method not found: " + method } });
  } catch (e) {
    if (!isNote) out({ id, error: { code: e.rpc || -32603, message: e.message } });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rl = readline.createInterface({ input: process.stdin });
  const pending = new Set();
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: "parse error" } }); }
    const p = handle(msg).finally(() => pending.delete(p));
    pending.add(p);
  });
  rl.on("close", async () => { await Promise.allSettled([...pending]); process.exit(0); });
}
