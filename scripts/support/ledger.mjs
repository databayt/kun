#!/usr/bin/env node
// ledger.mjs — Phase 0 baseline of school support. READ-ONLY.
//   node ledger.mjs [school=alabidae] [--since 2026-11-17] [--db] [--out path]
// Reads the school's WhatsApp chats (admin+teachers+parents, plus owner as a reply channel) with sqlite3 read-only,
// groups member messages into "asks", finds the first later message from US, and writes
// ~/.claude/state/support-ledger.json (timestamps, chat alias, topic guess, latency — no names, no phones,
// no text beyond a 60-char snippet with digits masked) and prints a summary.
// --db also reads prod chatbot_threads / chatbot_messages counts (read-only transaction).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { school, dbUrl, HOME, hogwartsRequire } from "./lib.mjs";

const argv = process.argv.slice(2);
const flag = (k) => argv.indexOf("--" + k);
const val = (k, d) => (flag(k) >= 0 ? argv[flag(k) + 1] : d);
const skip = new Set(["--since", "--out"].flatMap((k) => (argv.indexOf(k) >= 0 ? [argv.indexOf(k) + 1] : [])));
const sname = argv.find((x, i) => !x.startsWith("--") && !skip.has(i)) || "alabidae";
const SINCE = val("since", "2026-11-17"), OUT = val("out", path.join(HOME, ".claude/state/support-ledger.json"));
const cfg = school(sname);
const WA = path.join(HOME, "Library/Group Containers/group.net.whatsapp.WhatsApp.shared/ChatStorage.sqlite");
const VOICE_DIRS = [path.join(HOME, ".cache/support", sname, "voice"), ...(sname === "alabidae" ? [path.join(HOME, ".cache/alabidae-ops/voice")] : [])];
const REPLY_ROOTS = [path.join(HOME, ".cache/support", sname), ...(sname === "alabidae" ? [path.join(HOME, ".cache/alabidae-ops")] : [])];
const ASK_CHATS = ["admin", "teachers", "parents"];
const ALL_CHATS = [...ASK_CHATS, ...(cfg.chats.owner ? ["owner"] : [])];
const aliasOf = Object.fromEntries(ALL_CHATS.map((a) => [cfg.chats[a], a]));
const T0 = Math.floor(new Date(SINCE + "T00:00:00").getTime() / 1000) - 978307200;

const sql = `select m.Z_PK id, m.ZCHATSESSION chat, m.ZMESSAGEDATE+978307200 ts, m.ZISFROMME me, m.ZMESSAGETYPE type,
 coalesce(nullif(m.ZPUSHNAME,''), m.ZFROMJID, 'gm'||coalesce(m.ZGROUPMEMBER,'')) sender, coalesce(m.ZTEXT,'') text
 from ZWAMESSAGE m where m.ZCHATSESSION in (${Object.keys(aliasOf).join(",")}) and m.ZMESSAGEDATE >= ${T0}
 and m.ZMESSAGETYPE in (0,3) order by m.ZMESSAGEDATE`;
const rows = JSON.parse(execFileSync("sqlite3", ["-readonly", "-json", "file:" + WA + "?mode=ro", sql], { encoding: "utf8", maxBuffer: 1 << 28 }) || "[]");

const voiceText = (id) => { for (const d of VOICE_DIRS) { const f = path.join(d, id + ".txt"); if (fs.existsSync(f)) return fs.readFileSync(f, "utf8").replace(/\s+/g, " ").trim(); } return ""; };
const PROBLEM = /ما قادر|ما بقدر|مشكلة|مشكله|لا يمكن|تعذر|ما بفتح|ما شغال|ما بشتغل|كيف|وين|خطأ|خطا|لم يعمل|ما اشتغل|ما ظهر|ما يظهر|ما قدرت|ما عارف/;
const isQuestion = (t) => /[?؟]/.test(t) || PROBLEM.test(t);
const TOPICS = [
  ["login", /دخول|كلمة السر|كلمه السر|الرقم السري|pin|باسورد|تسجيل|كود|رمز|login/i],
  ["mic-camera", /مايك|ميكرو|صوت|كاميرا|سماع|يسمع/],
  ["live-class", /حصة|حصه|لايف|بث|الفصل|الحصص|الدرس|اجتماع|دخول الحصة/],
  ["timetable", /جدول|الجدول|حصص|مواد/],
  ["app", /تطبيق|التطبيق|apk|تحديث|اندرويد|ايفون|رابط/],
  ["accounts", /حساب|حسابات|طالب|معلم|معلمة|اضافة|إضافة|اسم/],
  ["attendance-grades", /غياب|حضور|درجات|نتيجة|امتحان|اختبار|واجب/],
  ["fees", /رسوم|دفع|فاتورة|قسط/],
];
const topicOf = (t, voice) => (voice && !t ? "voice" : (TOPICS.find(([, re]) => re.test(t)) || ["other"])[0]);
const scrub = (t) => t.replace(/\s+/g, " ").replace(/[0-9٠-٩+]/g, "#").trim().slice(0, 60);

// 1. enrich + per-chat groups
const msgs = rows.map((r) => ({ ...r, alias: aliasOf[r.chat], voice: r.type === 3, text: r.type === 3 ? voiceText(String(r.id)) : r.text }));
const us = msgs.filter((m) => m.me === 1).map((m) => ({ ts: m.ts, alias: m.alias }));
const byChat = {};
for (const m of msgs) (byChat[m.alias] ||= []).push(m);

const asks = [];
for (const alias of ASK_CHATS) {
  const list = byChat[alias] || [];
  let cur = null; let prev = null;
  const flush = () => { if (cur) { asks.push(cur); cur = null; } };
  for (const m of list) {
    if (m.me === 1) { flush(); prev = m; continue; }
    if (cur && prev && prev.me !== 1 && prev.sender === m.sender && m.ts - prev.ts <= 600) { cur.msgs.push(m); cur.end = m.ts; }
    else { flush(); cur = { alias, start: m.ts, end: m.ts, sender: m.sender, msgs: [m] }; }
    prev = m;
  }
  flush();
}
const real = asks.filter((a) => a.msgs.some((m) => m.voice || isQuestion(m.text)));

// draft-ready times from replies-<MMDD> folders
const drafts = [];
for (const root of REPLY_ROOTS) {
  if (!fs.existsSync(root)) continue;
  for (const d of fs.readdirSync(root)) {
    const mm = /^replies-(\d{2})(\d{2})$/.exec(d); if (!mm) continue;
    for (const f of fs.readdirSync(path.join(root, d))) drafts.push({ day: mm[1] + mm[2], ts: Math.floor(fs.statSync(path.join(root, d, f)).mtimeMs / 1000) });
  }
}
const mmdd = (ts) => { const d = new Date(ts * 1000); return String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0"); };
const CAP = 24 * 3600, SCHOOL_WIN = 2 * 3600;
const out = real.map((a) => {
  const text = a.msgs.map((m) => m.text).join(" ");
  const u = us.find((x) => x.ts > a.start && x.ts - a.start <= CAP);
  const peer = !u && byChat[a.alias].find((m) => m.me !== 1 && m.sender !== a.sender && m.ts > a.end && m.ts - a.start <= SCHOOL_WIN);
  const dr = drafts.filter((d) => d.day === mmdd(a.start) && d.ts >= a.start).sort((x, y) => x.ts - y.ts)[0];
  return {
    at: new Date(a.start * 1000).toISOString(), chat: a.alias, voice: a.msgs.some((m) => m.voice), messages: a.msgs.length,
    topic: topicOf(text, a.msgs.some((m) => m.voice)), snippet: scrub(text),
    solvedBy: u ? "us" : peer ? "school" : "none",
    firstReplyMin: u ? +((u.ts - a.start) / 60).toFixed(1) : null,
    replyChat: u ? u.alias : null,
    draftReadyMin: dr ? +((dr.ts - a.start) / 60).toFixed(1) : null,
    schoolReplyMin: peer ? +((peer.ts - a.start) / 60).toFixed(1) : null,
  };
});

// 2. optional prod chatbot counts
let chatbot = null;
if (flag("db") >= 0) {
  const pg = hogwartsRequire()("pg");
  const c = new pg.Client({ connectionString: dbUrl(), options: "-c default_transaction_read_only=on" }); await c.connect();
  const since = SINCE + " 00:00";
  const th = (await c.query(`select status, count(*)::int n from chatbot_threads where "schoolId"=$1 and "createdAt" >= $2 group by 1`, [cfg.schoolId, since])).rows;
  const ms = (await c.query(`select provider, role, count(*)::int n from chatbot_messages where "schoolId"=$1 and "createdAt" >= $2 group by 1,2`, [cfg.schoolId, since])).rows;
  chatbot = { threadsByStatus: Object.fromEntries(th.map((r) => [r.status, r.n])), messagesByProviderRole: ms };
  await c.end();
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ school: sname, since: SINCE, generatedAt: new Date().toISOString(), method: "ask = merged member burst (same sender, <=10 min) containing ? / problem word / voice note; reply = first message from US within 24h in any listed chat; school = another member within 2h", asks: out, chatbot }, null, 1));

// 3. summary
const med = (a, p = 0.5) => { if (!a.length) return "-"; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(0); };
const pct = (n, d) => (d ? Math.round((100 * n) / d) + "%" : "-");
const lat = (l) => l.filter((x) => x.firstReplyMin != null).map((x) => x.firstReplyMin);
const row = (name, l) => [name.padEnd(14), String(l.length).padStart(5), med(lat(l)).padStart(8), med(lat(l), 0.9).padStart(8), pct(l.filter((x) => x.solvedBy === "us").length, l.length).padStart(6), pct(l.filter((x) => x.solvedBy === "school").length, l.length).padStart(7), pct(l.filter((x) => x.solvedBy === "none").length, l.length).padStart(6)].join(" ");
console.log(`Support ledger — ${sname} since ${SINCE}  (${msgs.length} messages read, ${out.length} asks)\n`);
console.log("group".padEnd(14), "asks".padStart(5), "med min".padStart(8), "p90 min".padStart(8), "us".padStart(6), "school".padStart(7), "none".padStart(6));
console.log(row("ALL", out));
for (const a of ASK_CHATS) console.log(row(a, out.filter((x) => x.chat === a)));
console.log("\nby week (Monday start)");
const wk = (iso) => { const d = new Date(iso); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toLocaleDateString("en-CA"); };
const weeks = [...new Set(out.map((x) => wk(x.at)))].sort();
for (const w of weeks) console.log(row(w, out.filter((x) => wk(x.at) === w)));
console.log("\nby topic");
for (const t of [...new Set(out.map((x) => x.topic))]) console.log(row(t, out.filter((x) => x.topic === t)));
const dm = out.filter((x) => x.draftReadyMin != null).map((x) => x.draftReadyMin);
console.log(`\ndraft-ready (replies-MMDD file mtimes, same day): ${dm.length} asks matched, median ${med(dm)} min`);
const hours = Array(24).fill(0), days = Array(7).fill(0);
for (const x of out) { const d = new Date(x.at); hours[d.getHours()]++; days[d.getDay()]++; }
console.log("\nasks per hour (school time):");
console.log(hours.map((n, h) => (n ? String(h).padStart(2, "0") + "h:" + n : null)).filter(Boolean).join("  "));
console.log("asks per weekday: " + ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((n, i) => n + ":" + days[i]).join("  "));
if (chatbot) console.log("\nchatbot (prod):", JSON.stringify(chatbot));
console.log("\nwritten:", OUT);
