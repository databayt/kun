// lib.mjs — shared helpers for the support .mjs tools. No secrets are read from, or written to, the repo.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const HOME = os.homedir();
export const HERE = path.dirname(fileURLToPath(import.meta.url));

export function school(name = "alabidae") {
  const f = path.join(HERE, "schools", name + ".json");
  if (!fs.existsSync(f)) throw new Error("unknown school: " + name + " (no schools/" + name + ".json)");
  return { name, ...JSON.parse(fs.readFileSync(f, "utf8")) };
}

// The database URL, never printed. Reads PREFER the read-only role: SUPPORT_DATABASE_URL_RO, else Keychain
// cf-hogwarts-DATABASE_URL_RO, else the read-write URL (SUPPORT_DATABASE_URL, else Keychain cf-hogwarts-DATABASE_URL).
// A writer passes { write: true }: it gets the read-write URL only, and throws (never falls back) when only the
// read-only one exists. So a machine holding only the RO role (the trial seat) can read prod and can never write it.
export function keychain(item) {
  try { return execFileSync("security", ["find-generic-password", "-s", item, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return ""; }
}
const cleanUrl = (u) => (u || "").replace(/["\r\n]/g, "").trim();
export function dbUrl({ write = false } = {}) {
  const ro = () => cleanUrl(process.env.SUPPORT_DATABASE_URL_RO) || cleanUrl(keychain("cf-hogwarts-DATABASE_URL_RO"));
  const rw = () => cleanUrl(process.env.SUPPORT_DATABASE_URL) || cleanUrl(keychain("cf-hogwarts-DATABASE_URL"));
  if (write) {
    const u = rw();
    if (u) return u;
    if (ro()) throw new Error("write refused: only a read-only database URL is available on this machine");
  } else {
    const u = ro() || rw();
    if (u) return u;
  }
  throw new Error("no database URL: set SUPPORT_DATABASE_URL_RO (reads) or SUPPORT_DATABASE_URL, or store Keychain item cf-hogwarts-DATABASE_URL_RO / cf-hogwarts-DATABASE_URL");
}

// pg + bcryptjs resolve from the hogwarts checkout (HOGWARTS_DIR, default ~/hogwarts) — kun has no such deps.
export function hogwartsRequire() {
  const dir = process.env.HOGWARTS_DIR || path.join(HOME, "hogwarts");
  return createRequire(path.join(dir, "package.json"));
}

// Per-school private state, outside the repo.
// SUPPORT_CACHE_ROOT (tests only) moves the whole tree; default ~/.cache/support.
export const cacheRoot = () => process.env.SUPPORT_CACHE_ROOT || path.join(HOME, ".cache", "support");
export function privateDir(schoolName, sub) {
  const d = path.join(cacheRoot(), schoolName, sub);
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}

// The private raw file of a case (Mac-local; unscrubbed text). One definition, used by loop.mjs, route.mjs and inbox.mjs.
export const rawFile = (schoolName, id, root = cacheRoot()) => path.join(root, schoolName, "cases", id + ".json");
// JSON written 0600 (tmp + rename), creating the directory 0700.
export function writePrivateJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  const tmp = f + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, f);
}

// ── WhatsApp reading + ask grouping (shared by ledger.mjs and loop.mjs) ───────────────────────────
// Read-only sqlite on the Mac's WhatsApp store; message text never leaves this machine.
export const WA_DB = path.join(HOME, "Library/Group Containers/group.net.whatsapp.WhatsApp.shared/ChatStorage.sqlite");
export const APPLE_EPOCH = 978307200;
export const ASK_CHATS = ["admin", "teachers", "parents"];

export function voiceDirs(sname) {
  return [path.join(HOME, ".cache/support", sname, "voice"), ...(sname === "alabidae" ? [path.join(HOME, ".cache/alabidae-ops/voice")] : [])];
}
// A cached transcript only — never runs whisper (wa-read.sh does that, by hand).
export function voiceText(sname, id) {
  for (const d of voiceDirs(sname)) {
    const f = path.join(d, id + ".txt");
    if (fs.existsSync(f)) return fs.readFileSync(f, "utf8").replace(/\s+/g, " ").trim();
  }
  return "";
}

const PROBLEM = /ما قادر|ما بقدر|مشكلة|مشكله|لا يمكن|تعذر|ما بفتح|ما شغال|ما بشتغل|كيف|وين|خطأ|خطا|لم يعمل|ما اشتغل|ما ظهر|ما يظهر|ما قدرت|ما عارف/;
export const isQuestion = (t) => /[?؟]/.test(t) || PROBLEM.test(t);
export const TOPICS = [
  ["login", /دخول|كلمة السر|كلمه السر|الرقم السري|pin|باسورد|تسجيل|كود|رمز|login/i],
  ["mic-camera", /مايك|ميكرو|صوت|كاميرا|سماع|يسمع/],
  ["live-class", /حصة|حصه|لايف|بث|الفصل|الحصص|الدرس|اجتماع|دخول الحصة/],
  ["timetable", /جدول|الجدول|حصص|مواد/],
  ["app", /تطبيق|التطبيق|apk|تحديث|اندرويد|ايفون|رابط/],
  ["accounts", /حساب|حسابات|طالب|معلم|معلمة|اضافة|إضافة|اسم/],
  ["attendance-grades", /غياب|حضور|درجات|نتيجة|امتحان|اختبار|واجب/],
  ["fees", /رسوم|دفع|فاتورة|قسط/],
];
export const topicOf = (t, voice) => (voice && !t ? "voice" : (TOPICS.find(([, re]) => re.test(t)) || ["other"])[0]);

// Messages of a school's chats since a unix time (text + voice), each with alias, voice flag and cached transcript.
//   opts: { chats: ["admin",...] (aliases, default ask chats + owner), sinceTs (unix s), afterId (Z_PK) }
export function readMessages(cfg, opts = {}) {
  const aliases = opts.chats || [...ASK_CHATS, ...(cfg.chats.owner ? ["owner"] : [])];
  const aliasOf = Object.fromEntries(aliases.filter((a) => cfg.chats[a]).map((a) => [cfg.chats[a], a]));
  const t0 = (opts.sinceTs || 0) - APPLE_EPOCH;
  const sql = `select m.Z_PK id, m.ZCHATSESSION chat, m.ZMESSAGEDATE+${APPLE_EPOCH} ts, m.ZISFROMME me, m.ZMESSAGETYPE type,
 coalesce(nullif(m.ZPUSHNAME,''), m.ZFROMJID, 'gm'||coalesce(m.ZGROUPMEMBER,'')) sender, coalesce(m.ZTEXT,'') text
 from ZWAMESSAGE m where m.ZCHATSESSION in (${Object.keys(aliasOf).join(",")}) and m.ZMESSAGEDATE >= ${t0}${opts.afterId ? " and m.Z_PK > " + Number(opts.afterId) : ""}
 and m.ZMESSAGETYPE in (0,3) order by m.ZMESSAGEDATE`;
  const rows = JSON.parse(execFileSync("sqlite3", ["-readonly", "-json", "file:" + WA_DB + "?mode=ro", sql], { encoding: "utf8", maxBuffer: 1 << 28 }) || "[]");
  return rows.map((r) => {
    const voice = r.type === 3;
    const vt = voice ? voiceText(cfg.name, String(r.id)) : "";
    return { ...r, alias: aliasOf[r.chat], voice, text: voice ? vt : r.text, voiceCached: voice && !!vt };
  });
}

// Group member messages into asks: same sender, <=10 min apart, per ask chat; a message from us closes the burst.
export function groupAsks(msgs, askChats = ASK_CHATS) {
  const byChat = {};
  for (const m of msgs) (byChat[m.alias] ||= []).push(m);
  const asks = [];
  for (const alias of askChats) {
    const list = byChat[alias] || [];
    let cur = null, prev = null;
    const flush = () => { if (cur) { asks.push(cur); cur = null; } };
    for (const m of list) {
      if (m.me === 1) { flush(); prev = m; continue; }
      if (cur && prev && prev.me !== 1 && prev.sender === m.sender && m.ts - prev.ts <= 600) { cur.msgs.push(m); cur.end = m.ts; }
      else { flush(); cur = { alias, start: m.ts, end: m.ts, sender: m.sender, msgs: [m] }; }
      prev = m;
    }
    flush();
  }
  return { asks, byChat };
}
export const realAsks = (asks) => asks.filter((a) => a.msgs.some((m) => m.voice || isQuestion(m.text)));

// ── support loop helpers (loop.mjs + bench.mjs) ───────────────────────────────────────────────────
import { spawnSync } from "node:child_process";
export const KUN_DIR = process.env.KUN_DIR || path.resolve(HERE, "../..");
export const ENGINE_PATH = path.join(KUN_DIR, ".claude/engine.json");
// SUPPORT_STATE_DIR (tests only) moves the state tree; read at call time by stateDir(), once at import by STATE_DIR.
export const stateDir = () => process.env.SUPPORT_STATE_DIR || path.join(HOME, ".claude/state/support");
export const STATE_DIR = stateDir();
export const HOGWARTS = process.env.HOGWARTS_DIR || path.join(HOME, "hogwarts");
export const STAGES = ["ingest", "triage", "diagnose", "draft", "fix", "review", "send", "kb"];
export const BENCH_STAGES = ["triage", "draft", "kb", "diagnose", "fix", "review"];
export const LANES = ["script", "server", "open", "hermes", "free", "haiku", "claude", "human"];
// What a stage starts on (the Phase 7 table). engine.json → jobs.$lanes "support:<stage>" is the live copy.
export const DEFAULT_LANE = { ingest: "script", triage: "script", draft: "open", kb: "open", diagnose: "claude", fix: "claude", review: "claude", send: "human" };
export const ENGINE_LANE = { triage: "script", draft: "open", kb: "open", diagnose: "claude", fix: "build", review: "judge" };
// Tier SLAs in minutes: tier0 the bot answers (1 min), tier1 a drafted reply (30 min), tier2 diagnosis on prod (4 h), tier3 a code fix (2 days).
export const SLA_MIN = { 0: 1, 1: 30, 2: 240, 3: 2880 };
export const LANE_COST = ["script", "open", "hermes", "free", "haiku", "claude"]; // cheapest first

export const normLane = (v) => ({ build: "claude", judge: "claude", captain: "claude", mechanical: "haiku", lookup: "haiku" }[v] || v);
export function readJson(f, d) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } }
export function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1) + "\n");
  fs.renameSync(tmp, f);
}
export const engine = () => readJson(ENGINE_PATH, {});
export const supportCfg = () => ({ live: false, replyChatOnly: true, ...(engine().jobs?.$support || {}) });
export const isLive = () => supportCfg().live === true;
// A named switch in jobs.$support (intake, kbAuto, trial...). Absent = false.
export const supportFlag = (name) => supportCfg()[name] === true;

// The lane that holds a stage: a pin (bench.json) beats engine.json → jobs.$lanes, which beats the default.
export function laneFor(stage) {
  const pin = readJson(path.join(stateDir(), "bench.json"), {}).stages?.[stage]?.pinned;
  if (pin) return normLane(pin);
  const v = engine().jobs?.$lanes?.["support:" + stage];
  return normLane(v || DEFAULT_LANE[stage] || "claude");
}
// Surgical edit of the one-line "$lanes" object (engine.json is hand-formatted; never re-serialise it).
export function setEngineLane(stage, value) {
  const t = fs.readFileSync(ENGINE_PATH, "utf8");
  const re = /^(\s*"\$lanes": )(\{.*\})(,?)[ \t]*$/m;
  const m = re.exec(t);
  if (!m) throw new Error('engine.json has no one-line "$lanes" object');
  const obj = JSON.parse(m[2]);
  if (value == null) delete obj["support:" + stage]; else obj["support:" + stage] = value;
  const body = "{ " + Object.entries(obj).map(([k, x]) => JSON.stringify(k) + ": " + JSON.stringify(x)).join(", ") + " }";
  fs.writeFileSync(ENGINE_PATH, t.replace(re, (_, a, _o, c) => a + body + c));
}

// scrub-cli in hogwarts (roster from prod, read-only). FAIL CLOSED: any trouble = every text not ok.
// The team's own public names (Latin only): a work order or doc may name the head of support.
// Arabic forms stay blocked — «علي» / «عثمان» are also students' names.
export const TEAM_ALLOW = ["Ali", "Abdout"];
export function scrubBatch(schoolId, texts) {
  if (!texts.length) return { ok: true, results: [] };
  const r = spawnSync("npx", ["tsx", "-r", "dotenv/config", "-r", "./scripts/_server-only-shim.cjs", "scripts/support/scrub-cli.ts"],
    { cwd: HOGWARTS, input: JSON.stringify({ texts, schoolId, allow: TEAM_ALLOW }), encoding: "utf8", timeout: 180000, maxBuffer: 1 << 26 });
  const line = (r.stdout || "").trim().split("\n").filter(Boolean).pop() || "";
  try {
    const j = JSON.parse(line);
    if (Array.isArray(j.results) && j.results.length === texts.length) return { ok: j.ok, results: j.results, roster: j.roster };
    return { ok: false, error: j.error || "scrub-cli gave no results", results: texts.map(() => ({ ok: false, hits: [{ kind: "unavailable" }] })) };
  } catch {
    return { ok: false, error: "scrub-cli unavailable (exit " + r.status + ")", results: texts.map(() => ({ ok: false, hits: [{ kind: "unavailable" }] })) };
  }
}

// The tool fence for a run that reads text from outside (the public chatbot, a report, a screenshot):
// built-in Read/Grep/Glob only, no MCP servers, no secrets files. No shell, no writes, no web —
// so a prompt hidden in a user's message cannot act on this Mac, which holds the prod DB URL.
// Each list flag is ONE argv value: kun-claude.sh appends its own flags after ours, and a variadic list would swallow them.
// An ALLOW list, not a deny list: the run starts in an empty directory and may read only the support cache and the
// hogwarts source (absolute "//" rules); secrets files are denied on top. A deny list keyed to the working directory
// let a probe read ~/hogwarts/.env (2026-12-05).
const abs = (p) => "/" + p; // Claude permission rules: "//abs/path" is an absolute path
export const LANE_SANDBOX = path.join(HOME, ".cache/support/.lane-cwd");
export const UNTRUSTED_ARGS = ["--tools", "Read,Grep,Glob", "--strict-mcp-config", "--permission-mode", "default",
  "--allowedTools", [path.join(HOME, ".cache/support"), path.join(HOME, "hogwarts/src")].flatMap((d) => ["Read", "Grep", "Glob"].map((t) => t + "(" + abs(d) + "/**)")).join(","),
  "--disallowedTools", ["Read(//**/.env*)", "Read(//**/*.pem)", "Read(//**/*.key)", "Grep(//**/.env*)", "Read(" + abs(path.join(HOME, ".ssh")) + "/**)"].join(",")];

// Run a prompt on a lane. open = one tool-less HTTP call to the free pool (open.mjs, run as a child so this stays synchronous);
// hermes = hermes -z; free/haiku/claude = kun-claude.sh (the one door: ledger, caps, parks).
// open/free/hermes are $0 and only ever get masked or scrubbed text; haiku/claude spend the Max pool — callers gate them.
export function runLane(lane, prompt, o = {}) {
  const stage = o.stage || "adhoc";
  if (process.env.LOOP_FORCE_FAIL === lane) return { ok: false, lane, error: "forced failure (LOOP_FORCE_FAIL=" + lane + ")" };
  const t = o.timeout || 300000;
  let r;
  if (lane === "open") {
    if (!supportFlag("open")) return { ok: false, lane, error: "open models are off (jobs.$support.open)" }; // the one door: loop, bench and any later caller
    const a = [path.join(HERE, "open.mjs"), "--stage", stage];
    if (o.maxTokens) a.push("--max-tokens", String(o.maxTokens));
    if (o.models?.length) a.push("--models", o.models.join(","));
    r = spawnSync(process.execPath, a, { input: prompt, encoding: "utf8", timeout: t + 15000, maxBuffer: 1 << 25, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, KUN_OPEN_TIMEOUT: String(t) } });
    const line = (r.stdout || "").trim().split("\n").filter(Boolean).pop() || "";
    try {
      const j = JSON.parse(line);
      return j.ok ? { ok: true, lane, text: String(j.text || "").trim(), model: j.model, ms: j.ms } : { ok: false, lane, error: j.error || "open lane failed", tried: j.tried };
    } catch { return { ok: false, lane, error: "open lane gave no result (exit " + r.status + (r.error ? " " + r.error.code : "") + ")" }; }
  }
  if (lane === "hermes") r = spawnSync("hermes", ["-z", prompt, "--yolo"], { encoding: "utf8", timeout: t, maxBuffer: 1 << 25, stdio: ["ignore", "pipe", "pipe"] });
  else if (["free", "haiku", "claude"].includes(lane)) {
    const L = lane === "free" ? "free" : lane === "haiku" ? "mechanical" : stage === "review" ? "judge" : "build";
    if (o.cwd) fs.mkdirSync(o.cwd, { recursive: true, mode: 0o700 });
    r = spawnSync("bash", [path.join(HOME, ".claude/bin/kun-claude.sh"), "-p", prompt, "--max-turns", String(o.maxTurns || 3), ...(o.args || [])],
      { cwd: o.cwd || undefined, encoding: "utf8", timeout: t, maxBuffer: 1 << 25, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, KUN_JOB: "support:" + stage, KUN_LANE: L } });
  } else return { ok: false, lane, error: "lane " + lane + " does not run prompts" };
  const out = (r.stdout || "").trim();
  if (r.status !== 0 || !out) return { ok: false, lane, error: "exit " + r.status + (r.error ? " " + r.error.code : "") + " " + (r.stderr || "").trim().slice(0, 200) };
  return { ok: true, lane, text: out };
}

// Cut at n chars without leaving half a mask tag ("[STUDE") at the end.
export function safeCut(s, n) {
  s = String(s || "");
  if (s.length <= n) return s;
  const cut = s.slice(0, n), open = cut.lastIndexOf("[");
  return open >= 0 && cut.indexOf("]", open) < 0 ? cut.slice(0, open) : cut;
}
export const hasArabic = (s) => /[\u0600-\u06FF]/.test(s);
export const hasLatin = (s) => /[A-Za-z]{3}/.test(s);
export const fold = (s) => s.toLowerCase().replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");

// The public help index the chatbot reads (slug, title, keywords, answer).
let _guides;
export function guides() {
  return (_guides ||= readJson(path.join(HOGWARTS, "src/components/chatbot/support-index.json"), []));
}
// Guides ranked by how many keyword phrases of theirs appear in the text (best first, zero hits dropped).
export function rankGuides(text) {
  const t = " " + fold(text) + " ";
  return guides()
    .map((g) => ({ g, hits: (g.keywords || []).filter((k) => k.length >= 3 && t.includes(fold(k))).length }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits);
}
// Best guide for a text: the guide with most keyword phrases found in it. null = none.
export function matchGuide(text) {
  const best = rankGuides(text)[0];
  return best && { slug: best.g.slug, hits: best.hits, title: best.g.title, answer: best.g.answer };
}
export const TOPIC_GUIDE = { login: "login", "mic-camera": "teach-live", "live-class": "live-classes", timetable: "timetable", app: "install-app", accounts: "add-teacher", "attendance-grades": "attendance", fees: "fees", other: "contact", voice: "contact" };
export const guideBySlug = (slug) => guides().find((g) => g.slug === slug);

// Prompts shared by the loop and the bench. Free/hermes lanes get ONLY scrubbed text.
export function draftPrompt({ text, topic, guide }) {
  const ar = hasArabic(text) || !hasLatin(text);
  return [
    "You write ONE reply for a school's WhatsApp support group, for a human to review before it is sent.",
    "Rules: reply in " + (ar ? "Arabic (simple, warm, Sudanese-friendly)" : "English") + "; at most 500 characters; plain WhatsApp text, no markdown, no headings;",
    "address the group briefly; give 1-3 concrete steps the person can do; never write a name, phone number, PIN or login code (a tag like [STUDENT_1] is allowed only when you must refer to that person; copy it exactly);",
    "if the guide below does not cover it, say we are checking and ask for the exact error text or a screenshot.",
    "", "Question (names masked): \"\"\"" + safeCut(text, 500) + "\"\"\"", "Topic: " + topic,
    guide ? "Guide (public help text), " + guide.slug + ":\n" + (ar ? guide.answer?.ar : guide.answer?.en || guide.answer?.ar || "").slice(0, 900) : "Guide: none matched.",
    "", "Output the message text only.",
  ].join("\n");
}
export function kbPrompt({ text, reply, topic }) {
  return [
    "A school support question was solved. Write ONE reusable knowledge-base entry, as a single JSON object and nothing else.",
    'Shape: {"symptom": "<=200 chars, what the person sees, English", "keywords": ["3-8 short phrases people type, Arabic and English"], "answerAr": "<=500 chars Arabic steps", "answerEn": "<=500 chars English steps", "guideSlug": "<one of: ' + guides().map((g) => g.slug).join("|") + '>"}',
    "No names, phone numbers, PINs, codes or [TAGS] like [STUDENT_1]. Generic wording only.", "",
    "Question (names masked): \"\"\"" + safeCut(text, 500) + "\"\"\"", "Topic: " + topic,
    reply ? "Reply that solved it (names masked): \"\"\"" + safeCut(reply, 600) + "\"\"\"" : "",
  ].join("\n");
}
export const TRIAGE_TOPICS = ["login", "live-class", "mic-camera", "app", "accounts", "timetable", "attendance-grades", "fees", "other"];
export function triagePrompt({ text }) {
  return ["Classify this school support question into exactly one topic: " + TRIAGE_TOPICS.join(", ") + ".", "Question (scrubbed): \"\"\"" + safeCut(text, 500) + "\"\"\"", "Output the single topic word only."].join("\n");
}
export function parseJsonObject(s) {
  const m = /\{[\s\S]*\}/.exec(s || ""); if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}
