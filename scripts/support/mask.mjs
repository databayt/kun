#!/usr/bin/env node
// mask.mjs — reversible masking of personal data, so an open model sees a case and never a person.
//   maskText(school, caseId, texts, { senders, people })  -> { ok, texts, map, error?, hits? }
//   unmask(text, map) / unknownTags(text, map) / hasTags(text) / loadMap(school, caseId)
//   node mask.mjs <school> <caseId> [--unmask]      stdin -> stdout, to check a text by hand (map: see below)
// Names, phones, emails, login codes and PINs become stable tags inside one case: [STUDENT_1] [TEACHER_1] [GUARDIAN_1] [PERSON_1]
// [PHONE_1] [EMAIL_1] [CODE_1]. The map (tag -> text as written + candidate ids) is private, 0600:
//   ~/.cache/support/<school>/masks/<caseId>.json
//   { "v":1, "school", "caseId", "tags": { "[STUDENT_1]": { "kind":"student", "value":"<text as written>", "ids":["<candidate ids>"],
//     "candidates":[{ "kind", "id" }] } } }     (ids: the table ids of the tag's own kind, may be several or none; candidates: every kind)
// People come from the school roster (students, teachers, guardians; read-only, cached privately for 30 min). A name that is not on the
// roster is still masked after a marker word (الطالب، ابني، الأستاذة، Dr. ...). Matching folds Arabic the way hogwarts scrub.ts does
// (matching only: the original text is preserved around every tag, positions are mapped back). Over-masking is the safe side.
// After masking, the hogwarts scrub gate runs on the masked text; any hit, or no roster, or no database = { ok: false }: fail closed.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { school as schoolCfg, privateDir, cacheRoot, readJson, writePrivateJson, scrubBatch, dbUrl, hogwartsRequire, guides } from "./lib.mjs";

const TASHKEEL = /[ً-ْٰـ]/;
const TOKEN = /[\p{L}\p{N}ً-ْٰـ]+/gu;
const PREFIX = /^[وبلفك]/;
const COMMON = new Set(["ولي", "امر", "امل", "نور", "وعد", "الله"]); // everyday words that are also given names: never masked alone
const PREFIXES = { student: "STUDENT", teacher: "TEACHER", guardian: "GUARDIAN", person: "PERSON", phone: "PHONE", email: "EMAIL", code: "CODE" };
export const TAG_RE = /\[(STUDENT|TEACHER|GUARDIAN|PERSON|PHONE|EMAIL|CODE)_\d+\]/g;
const LOOSE_TAG_RE = /\[\s*(?:STUDENT|TEACHER|GUARDIAN|PERSON|PHONE|EMAIL|CODE)\s*[_\- ]?\s*\d+\s*\]?|\b(?:STUDENT|TEACHER|GUARDIAN|PERSON|PHONE|EMAIL|CODE)_\d+\b/i;
export const hasTags = (t) => new RegExp(LOOSE_TAG_RE.source, "i").test(String(t || ""));

// the digits as ASCII, same length as the text (one char each), so positions line up
const asciiDigits = (s) => s.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
// scrub.ts nameTokens fold, per token, with the original offset of every kept char: ى stays apart from ي («على» is not «علي»)
function foldTok(tok) {
  let f = "";
  const idx = [];
  [...tok].forEach((ch, k) => {
    if (TASHKEEL.test(ch)) return;
    const c = ch.toLowerCase().replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه");
    f += c; idx.push(k);
  });
  return { f, idx };
}
const foldWords = (s) => String(s || "").split(/[^\p{L}\p{N}ً-ْٰـ]+/u).filter(Boolean).map((w) => foldTok(w).f).filter(Boolean);

// ── the roster ───────────────────────────────────────────────────────────────────────────────
const ROSTER_TTL = 30 * 60 * 1000;
// people: [{ kind: student|teacher|guardian, id, givenName, middleName, surname }]. Throws when it cannot be had (the caller fails closed).
export async function loadRoster(schoolName, { fixture = process.env.SUPPORT_ROSTER_FIXTURE, now = Date.now } = {}) {
  if (fixture) return JSON.parse(fs.readFileSync(fixture, "utf8"));
  const cf = path.join(privateDir(schoolName, "cache"), "roster.json");
  const c = readJson(cf, null);
  if (c && Array.isArray(c.people) && c.people.length && now() - new Date(c.at).getTime() < ROSTER_TTL) return c.people;
  const sid = schoolCfg(schoolName).schoolId;
  const pg = hogwartsRequire()("pg");
  const client = new pg.Client({ connectionString: dbUrl(), options: "-c default_transaction_read_only=on", connectionTimeoutMillis: 20000 });
  await client.connect();
  try {
    const people = [];
    for (const [kind, table] of [["student", "students"], ["teacher", "teachers"], ["guardian", "guardians"]]) {
      const r = await client.query(`select id, "givenName", "middleName", surname from ${table} where "schoolId" = $1`, [sid]);
      for (const x of r.rows) people.push({ kind, id: String(x.id), givenName: x.givenName || "", middleName: x.middleName || "", surname: x.surname || "" });
    }
    writePrivateJson(cf, { at: new Date().toISOString(), people });
    return people;
  } finally { await client.end().catch(() => {}); }
}

// folded phrase -> [{ kind, id }]   (id "" = a sender or other name with no row)
function phraseTable(people, senders) {
  const table = new Map();
  const add = (words, cand) => {
    if (!words.length || (words.length === 1 && (words[0].length < 3 || COMMON.has(words[0])))) return;
    if (words.every((w) => /^\d+$/.test(w))) return;
    const k = words.join(" ");
    const l = table.get(k) || [];
    if (!l.some((x) => x.kind === cand.kind && x.id === cand.id)) l.push(cand);
    table.set(k, l);
  };
  for (const p of people) {
    const g = foldWords(p.givenName), m = foldWords(p.middleName), s = foldWords(p.surname), cand = { kind: p.kind, id: String(p.id) };
    for (const u of [g, m, s, [...g, ...s], [...g, ...m, ...s], [...g, ...m], [...m, ...s]]) add(u, cand);
  }
  for (const name of senders) {
    if (!/\p{L}/u.test(String(name || "")) || /@|^gm\d*$/i.test(String(name))) continue; // a JID or a bare id is not a display name
    const w = foldWords(name);
    if (w.length > 1) add(w, { kind: "person", id: "" });
    for (const x of w) add([x], { kind: "person", id: "" });
  }
  return table;
}

// ── the map ──────────────────────────────────────────────────────────────────────────────────
export const mapFile = (schoolName, caseId) => path.join(cacheRoot(), schoolName, "masks", caseId + ".json");
export function loadMap(schoolName, caseId) {
  const m = readJson(mapFile(schoolName, caseId), null);
  return m && m.v === 1 && m.tags ? m : { v: 1, school: schoolName, caseId, tags: {} };
}
// Every tag in the map replaced by the text as written; a tag that is not in the map stays as it is.
export const unmask = (text, map) => String(text || "").replace(TAG_RE, (t) => (map?.tags?.[t] ? map.tags[t].value : t));
// Tags in a text that the map does not know (a model invented or mangled them), plus anything that looks like a tag but is not exact.
export function unknownTags(text, map) {
  const t = String(text || "");
  const exact = [...t.matchAll(TAG_RE)].map((m) => m[0]);
  const bad = exact.filter((x) => !map?.tags?.[x]);
  const loose = [...t.matchAll(new RegExp(LOOSE_TAG_RE.source, "gi"))].map((m) => m[0]).filter((x) => !exact.includes(x.trim()));
  return [...new Set([...bad, ...loose])];
}

// ── name markers ─────────────────────────────────────────────────────────────────────────────
const MARKERS = new Set(["الطالب", "الطالبه", "ابني", "بنتي", "ولدي", "اسمه", "اسمها", "الاستاذ", "الاستاذه", "الاستاذة", "المعلم", "المعلمه", "الاب", "الام", "الاسم", "باسم", "الابن", "الابنه", "ابنتي", "اخته", "اخوه", "استاذ", "استاذه", "طالبه", "باشمهندس", "الباشمهندس", "مهندس", "دكتوره", "الدكتوره", "مس", "student", "teacher", "son", "daughter", "miss", "prof", "mr", "mrs", "ms", "dr"]);
const DOTTED = new Set(["ا", "د"]); // «أ.» «د.»: only with the dot, or the letter alone would match everywhere
const STOP = new Set(("في من على الى الي عن مع ما لا لم لن قد كان كانت هذا هذه ذلك تلك هو هي هم انا نحن انت ان انه انها لكن او ثم حتى بعد قبل عند عندنا عنده غير كل بعض اليوم امس غدا الان دائما ايضا جدا ليس ليست يوجد مش مو ده دي دا شنو ليه كيف وين متى هل لماذا فى الذي التي الصف الفصل المدرسه الحصه الحصة حصه ولا او الي بس لسه ليس يقدر تقدر ما عايز عايزه اريد نريد المطلوب المستخدم المرحله ال ب ل و ف ك " +
  "is are the and in of to has have can cant cannot was with for on at not no a an it this that he she they his her their my our please hello hi").split(/\s+/));
// Everyday words, so that only an UNKNOWN word beside a name is taken for the rest of that name (a family name the roster does not hold).
// words-ar.txt (everyday words several people used, read by hand, names taken out) and the help guides' own words are added at run time.
// Only these words may leave this Mac (onlyKnown): a word missing here costs a removed word, never a leak.
const EVERYDAY = ("دخل دخلت داخل داخله داخلين يدخل تدخل ادخل ندخل قادر قادره قادرين يقدر تقدر حضر حضرت حاضر حاضره غايب غائب غائبه غياب موجود موجوده مضاف مضافه اضافه اضافت اضيف يضيف تضيف ضيف ضيفوا " +
  "الاول الاولى اولى اول الثاني الثانيه ثاني تاني تانيه الثالث الثالثه ثالث ثالثه الرابع رابع رابعه الخامس خامس خامسه السادس سادس سادسه الابتدائي ابتدائي المتوسط متوسط متوسطه الثانوي ثانوي الروضه روضه علمي ادبي " +
  "صف فصل فصله صفه قروب القروب جدول الجدول جدوله جدولها حصص الحصص حصته حصتها درس الدرس ماده مادة الماده رياضيات عربي انجليزي علوم فيزياء كيمياء احياء تقنيه دراسات اسلاميه جغرافيا تاريخ حاسوب " +
  "رقم رقمه رقمها هاتف الهاتف تلفون تلفونه جوال الجوال واتساب ايميل حساب حسابه حسابها كود رمز الرمز باسورد يوزر المنصه منصه التطبيق تطبيق رابط الرابط شاشه الشاشه صوت الصوت صوته مايك المايك كاميرا الكاميرا " +
  "مشكله المشكله مشكلته مشكلتها عندها عندو عندهم ليه ليها ليهم معاه معاها معاي برضو لسا للان هسي هسه الليله امبارح بكره الصباح المساء السبت الاحد الاثنين الثلاثاء الاربعاء الخميس الجمعه " +
  "قال قالت قالوا بيقول بتقول بقول رسل رسلت ارسل كتب اكتب يكتب طلع طلعت ظهر ظهرت يظهر تظهر ظاهر فتح يفتح تفتح بيفتح بتفتح نزل نزلت حمل حملت جرب جربت حاول حاولت شغال شغاله شغالين وقف قطع بيقطع بتقطع انقطع " +
  "السلام عليكم ورحمه وبركاته سلام وعليكم شكرا جزاك خير لوسمحت سمحت ممكن ارجو الرجاء نرجو المرجو يا ي ام ابو اخو اخت ولي امر اولياء الامور مشرف مشرفه مهندس باشمهندس استاذ استاذه استاذنا دكتور دكتوره مس " +
  "ديل دول ناس كلهم كلو تمام تم حل الحل سبب واحد واحده اتنين ثلاثه اربعه خمسه سته سبعه مره مرات يوم ساعه دقيقه دقائق زمن وقت").split(/\s+/);
// Everyday words that are also given names: never known, whatever list they come from.
const ALSO_NAMES = new Set("اسماء الازرق ايه تبيان جميل جميله خالص راشد رياض سامي سجود سلطان سليم سماح سمير سنار صباح عارف عارفه عاليه كامله مباركه مشكور مني مهند هدي هلا هنا وهج يقين منه الكامل شير امل نور وعد بيان ايمان اسلام دعاء احسان رحمه حنان منال امال احلام هبه نعمه فرح سلام كريم امين صادق ناصر فاتح كامل طاهر صالح".split(/\s+/));
const LATIN = "app apk android iphone ios chrome safari google play protect store link pdf jpg png video zoom whatsapp email login password pin code error update install mic camera screen share class teacher student admin ok yes no";
let _known;
const knownWords = () => {
  if (_known) return _known;
  _known = new Set([...EVERYDAY, ...LATIN.split(" ")].map((w) => foldTok(w).f));
  try { for (const w of fs.readFileSync(new URL("./words-ar.txt", import.meta.url), "utf8").split("\n")) if (w) _known.add(foldTok(w).f); } catch { /* no list: more words are removed */ }
  const eat = (v) => { if (typeof v === "string") for (const w of foldWords(v)) _known.add(w); else if (v && typeof v === "object") Object.values(v).forEach(eat); };
  try { for (const g of guides()) eat([g.title, g.keywords, g.answer]); } catch { /* no guides here: more words are masked */ }
  for (const w of ALSO_NAMES) _known.delete(w);
  return _known;
};
// The last step before a model: every word that is not on the known list becomes «…». Tags and numbers under four digits stay.
export function onlyKnown(text) {
  const known = knownWords();
  const ok = (w) => !ALSO_NAMES.has(w) && (known.has(w) || STOP.has(w) || MARKERS.has(w));
  return String(text || "").split(/(\[(?:STUDENT|TEACHER|GUARDIAN|PERSON|PHONE|EMAIL|CODE)_\d+\])/).map((part, i) => i % 2 ? part : part.replace(TOKEN, (t) => {
    const f = foldTok(t).f;
    if (f.length < 2 || /^[وبلفك]{2}$/.test(f) || /^\p{N}+$/u.test(f)) return t; // one letter (أ.) or the prefix before a tag (ول) names nobody
    return ok(f) || (PREFIX.test(f) && f.length >= 5 && !ALSO_NAMES.has(f.slice(1)) && ok(f.slice(1))) ? t : "…";
  })).join("").replace(/…(?:[\s.،,…]*…)+/g, "…");
}
// A list of people or a registration form is not a question: it never goes to a model.
const FORM = /تاريخ\s+الميلاد|الرقم\s+الوطني|رقم\s+(?:الجواز|الهويه|الهوية)|date\s+of\s+birth|passport/i;
const MAX_PEOPLE = 3;
const NAME_GAP = /^[ \t ‎‏]+$/;

// ── masking one case ─────────────────────────────────────────────────────────────────────────
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const PHONE_RUN = /\+?\d(?:[\d\s\-().]*\d)?/g;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PIN = /(?:\bpin\b|\bpasscode\b|\bpassword\b|رمز|كلم[ةه]\s+المرور|الرقم\s+السري)[^\d\n]{0,25}(\d{4})(?!\d)/giud;
const VERSION = /\bv?\d+(?:\.\d+){2,3}\b/g;

function hardSpans(text, A) {
  const spans = [];
  for (const m of text.matchAll(EMAIL)) spans.push({ s: m.index, e: m.index + m[0].length, kind: "email", key: m[0].toLowerCase() });
  const taken = (s, e) => spans.some((x) => s < x.e && e > x.s);
  for (const m of A.matchAll(PHONE_RUN)) {
    const run = m[0].trim(), digits = run.replace(/\D/g, "").length;
    if (ISO_DATE.test(run) || digits < (run.startsWith("+") ? 8 : 9) || taken(m.index, m.index + m[0].length)) continue;
    spans.push({ s: m.index, e: m.index + m[0].length, kind: "phone", key: run.replace(/\D/g, "") });
  }
  for (const m of A.matchAll(PIN)) {
    const [s, e] = m.indices[1];
    if (!taken(s, e)) spans.push({ s, e, kind: "code", key: m[1] });
  }
  const versions = [...A.matchAll(VERSION)].map((m) => [m.index, m.index + m[0].length]);
  for (const m of A.matchAll(/\d{4,}/g)) {
    const s = m.index, e = s + m[0].length;
    if (taken(s, e) || versions.some(([a, b]) => s >= a && e <= b)) continue;
    if (m[0].length === 4 && +m[0] >= 2024 && +m[0] <= 2030) continue;
    if (A[s - 1] === ":" || A[e] === ":") continue; // part of a clock time
    spans.push({ s, e, kind: "code", key: m[0] });
  }
  return spans;
}

function nameSpans(text, covered, table, maxN) {
  const toks = [];
  for (const m of text.matchAll(TOKEN)) {
    const { f, idx } = foldTok(m[0]);
    if (!f || /^\d+$/.test(f)) { toks.push({ s: m.index, e: m.index + m[0].length, f: "", idx: [], skip: true }); continue; }
    const skip = covered.slice(m.index, m.index + m[0].length).some(Boolean);
    toks.push({ s: m.index, e: m.index + m[0].length, f, idx, skip });
  }
  const gapOk = (a, b) => NAME_GAP.test(text.slice(toks[a].e, toks[b].s));
  const spans = [], used = new Array(toks.length).fill(false);
  // 1. the roster: the longest phrase first, a one-letter prefix kept outside the tag
  for (let i = 0; i < toks.length; ) {
    let hit = null;
    if (!toks[i].skip) {
      for (let n = Math.min(maxN, toks.length - i); n >= 1 && !hit; n--) {
        let ok = true;
        for (let j = i; j < i + n && ok; j++) ok = !toks[j].skip && (j === i || gapOk(j - 1, j));
        if (!ok) continue;
        const words = toks.slice(i, i + n).map((t) => t.f);
        let cands = table.get(words.join(" ")), pre = 0;
        for (const p of [1, 2]) { // «لمحمد», «ولمحمد»: up to two prefix letters stay outside the tag
          if (cands || words[0].length <= p || ![...words[0].slice(0, p)].every((ch) => PREFIX.test(ch))) continue;
          cands = table.get([words[0].slice(p), ...words.slice(1)].join(" ")); pre = cands ? p : 0;
        }
        if (cands) hit = { n, cands, pre };
      }
    }
    if (hit) {
      const first = toks[i], s = first.s + (hit.pre ? first.idx[hit.pre] : 0), e = toks[i + hit.n - 1].e;
      spans.push({ s, e, kind: "name", cands: hit.cands, words: toks.slice(i, i + hit.n).map((t, k) => (k === 0 ? t.f.slice(hit.pre) : t.f)) });
      for (let j = i; j < i + hit.n; j++) used[j] = true;
      i += hit.n;
    } else i++;
  }
  // 2. names that are not on the roster: 1-4 name-like words after a marker. Words the roster took count as part of the name.
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.skip) continue;
    const bare = PREFIX.test(t.f) ? t.f.slice(1) : t.f;
    if (!(MARKERS.has(t.f) || MARKERS.has(bare) || (DOTTED.has(t.f) && text[t.e] === "."))) continue;
    const run = [];
    let k = i + 1;
    for (; k < toks.length && run.length < 4; k++) {
      const gap = text.slice(toks[k - 1].e, toks[k].s), w = toks[k];
      if (!(k === i + 1 ? /^[.:/\-]?[ \t\u00a0\u200e\u200f]*$/.test(gap.replace(/^[ \t]+(?=[:.])/, "")) : NAME_GAP.test(gap))) break;
      const wb = PREFIX.test(w.f) ? w.f.slice(1) : w.f; // «والطالبة», «وفي»: a marker or a stop word wearing a prefix
      if (!used[k] && (w.skip || STOP.has(w.f) || MARKERS.has(w.f) || STOP.has(wb) || MARKERS.has(wb) || w.f.length < 2)) break;
      run.push(k);
    }
    let cur = [];
    const flush = () => { if (cur.length) { spans.push({ s: toks[cur[0]].s, e: toks[cur[cur.length - 1]].e, kind: "name", cands: [], words: cur.map((x) => toks[x].f) }); cur.forEach((x) => (used[x] = true)); cur = []; } };
    for (const x of run) { if (used[x]) flush(); else cur.push(x); }
    flush();
    i = Math.max(i, k - 1);
  }
  // 3. unknown words right beside a masked name: the family name (or first name) the roster does not hold. Up to three each way.
  const known = knownWords();
  const common = (f) => [f, f.slice(1), f.slice(2)].some((w, n) => (n === 0 || (w.length >= 2 && [...f.slice(0, n)].every((ch) => PREFIX.test(ch)))) && (STOP.has(w) || MARKERS.has(w) || known.has(w)));
  const seeds = toks.map((_, i) => i).filter((i) => used[i]);
  for (const step of [1, -1]) for (const i of seeds) {
    const run = [];
    for (let k = i + step, n = 0; k >= 0 && k < toks.length && n < 3; k += step, n++) {
      const w = toks[k];
      if (used[k] || w.skip || w.f.length < 2 || common(w.f) || !/^[ \t\u00a0\u200e\u200f(]+$/.test(step > 0 ? text.slice(toks[k - 1].e, w.s) : text.slice(w.e, toks[k + 1].s))) break;
      run.push(k);
    }
    if (!run.length) continue;
    run.sort((a, b) => a - b);
    spans.push({ s: toks[run[0]].s, e: toks[run[run.length - 1]].e, kind: "name", cands: [], words: run.map((x) => toks[x].f) });
    run.forEach((x) => (used[x] = true));
  }
  return spans;
}

const pickKind = (cands) => {
  const by = {};
  for (const c of cands) (by[c.kind] ||= []).push(c);
  const kinds = Object.keys(by).filter((k) => k !== "person");
  if (!kinds.length) return { kind: "person", ids: [] };
  const rank = { student: 0, teacher: 1, guardian: 2 };
  kinds.sort((a, b) => by[a].length - by[b].length || rank[a] - rank[b]); // the more specific kind first
  return { kind: kinds[0], ids: by[kinds[0]].map((c) => c.id).slice(0, 200) };
};

// texts: strings. opts: { senders: [display names], people: roster rows (tests / a caller that has them), scrub: scrubBatch, roster: async () => people }
export async function maskText(schoolName, caseId, texts, opts = {}) {
  let cfg;
  try { cfg = schoolCfg(schoolName); } catch (e) { return { ok: false, texts: [], error: String(e.message) }; }
  let people;
  try { people = opts.people || (await (opts.roster || (() => loadRoster(schoolName)))()); } catch (e) { return { ok: false, texts: [], error: "roster unavailable: " + String(e.message || e).split("\n")[0].slice(0, 160) }; }
  if (!Array.isArray(people) || !people.length) return { ok: false, texts: [], error: "roster unavailable: no people for " + schoolName };

  const table = phraseTable(people, opts.senders || []);
  const maxN = Math.max(1, ...[...table.keys()].map((k) => k.split(" ").length));
  const map = loadMap(schoolName, caseId); map.school = schoolName; map.caseId = caseId;
  const keyOf = new Map(); // dedupe key -> tag
  const personTags = []; // [{ tag, words }]
  for (const [tag, v] of Object.entries(map.tags)) {
    if (["phone", "code"].includes(v.kind)) keyOf.set(v.kind + ":" + asciiDigits(v.value).replace(/\D/g, ""), tag);
    else if (v.kind === "email") keyOf.set("email:" + v.value.toLowerCase(), tag);
    else { const w = foldWords(v.value); keyOf.set("p:" + w.join(" "), tag); personTags.push({ tag, words: w, ids: v.ids || [] }); }
  }
  const nextTag = (kind) => {
    const pre = PREFIXES[kind];
    const n = Math.max(0, ...Object.keys(map.tags).filter((t) => t.startsWith("[" + pre + "_")).map((t) => +t.slice(pre.length + 2, -1))) + 1;
    return "[" + pre + "_" + n + "]";
  };
  const tagFor = (span, value) => {
    if (["phone", "code", "email"].includes(span.kind)) {
      const k = span.kind + ":" + span.key;
      if (keyOf.has(k)) return keyOf.get(k);
      const tag = nextTag(span.kind); map.tags[tag] = { kind: span.kind, value, ids: [] }; keyOf.set(k, tag); return tag;
    }
    const key = "p:" + span.words.join(" ");
    if (keyOf.has(key)) return keyOf.get(key);
    const { kind, ids } = pickKind(span.cands);
    { // «مازن الطيب» after «مازن هاشم الطيب», or «محمد» after «محمد أدم», in the same case: the same person
      const within = (a, b) => a.every((w) => b.includes(w));
      const hit = personTags.find((p) => map.tags[p.tag].kind === kind && (within(span.words, p.words) || within(p.words, span.words)) &&
        (ids.length && p.ids.length ? ids.some((x) => p.ids.includes(x)) : !ids.length && !p.ids.length && within(span.words, p.words)));
      if (hit) { keyOf.set(key, hit.tag); return hit.tag; }
    }
    const tag = nextTag(kind);
    map.tags[tag] = { kind, value, ids, ...(span.cands.length ? { candidates: span.cands.filter((c) => c.id).slice(0, 200).map((c) => ({ kind: c.kind, id: c.id })) } : {}) };
    keyOf.set(key, tag); personTags.push({ tag, words: span.words, ids });
    return tag;
  };

  const out = [];
  for (const text of texts.map((t) => String(t ?? ""))) {
    const A = asciiDigits(text);
    const hard = hardSpans(text, A);
    const covered = new Array(text.length).fill(false);
    for (const h of hard) for (let i = h.s; i < h.e; i++) covered[i] = true;
    const names = nameSpans(text, covered, table, maxN);
    const all = [...hard, ...names].sort((a, b) => a.s - b.s || b.e - a.e);
    let res = "", pos = 0;
    for (const sp of all) {
      if (sp.s < pos) continue; // overlap: the earlier, longer span won
      res += text.slice(pos, sp.s) + tagFor(sp, text.slice(sp.s, sp.e));
      pos = sp.e;
    }
    out.push(onlyKnown(res + text.slice(pos)));
  }
  writePrivateJson(mapFile(schoolName, caseId), map);

  if (texts.some((t) => FORM.test(String(t ?? "")))) return { ok: false, texts: out, map, error: "a registration form, not a question" };
  const crowd = out.map((t) => new Set((t.match(TAG_RE) || []).filter((x) => /STUDENT|TEACHER|GUARDIAN/.test(x))).size);
  if (Math.max(0, ...crowd) > MAX_PEOPLE) return { ok: false, texts: out, map, error: "a list of people, not a question" };
  const sc = (opts.scrub || scrubBatch)(cfg.schoolId, out);
  const bad = (sc.results || []).flatMap((r) => (r.ok ? [] : r.hits || [{ kind: "unavailable" }]));
  if (!sc.results || sc.results.length !== out.length || !sc.ok || bad.length) {
    const kinds = [...new Set(bad.map((h) => h.kind))].join(",") || "unavailable";
    return { ok: false, texts: out, map, error: "scrub still sees personal data after masking (" + kinds + ")" + (sc.error ? ": " + sc.error : ""), hits: bad.map((h) => ({ kind: h.kind })) };
  }
  return { ok: true, texts: out, map };
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [sname, caseId, ...rest] = process.argv.slice(2);
  if (!sname || !caseId) { console.error("usage: mask.mjs <school> <caseId> [--unmask]   (text on stdin)"); process.exit(2); }
  const input = fs.readFileSync(0, "utf8");
  if (rest.includes("--unmask")) { process.stdout.write(unmask(input, loadMap(sname, caseId))); process.exit(0); }
  const r = await maskText(sname, caseId, [input]);
  process.stdout.write((r.texts[0] ?? "") + (r.texts[0]?.endsWith("\n") ? "" : "\n"));
  const kinds = r.map ? Object.values(r.map.tags).reduce((a, v) => ((a[v.kind] = (a[v.kind] || 0) + 1), a), {}) : {};
  console.error(JSON.stringify({ ok: r.ok, tags: kinds, ...(r.error ? { error: r.error } : {}), map: r.map ? mapFile(sname, caseId) : null }));
  process.exitCode = r.ok ? 0 : 1;
}
