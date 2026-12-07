// Tests of mask.mjs: invented names only; the roster is injected, the scrub gate is a stub (no database, no hogwarts checkout).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { maskText, unmask, unknownTags, loadMap, mapFile, hasTags } from "./mask.mjs";

process.env.SUPPORT_CACHE_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "mask-"));
const people = [
  { kind: "student", id: "s1", givenName: "مازن", middleName: "هاشم", surname: "الطيب" },
  { kind: "student", id: "s2", givenName: "محمد", middleName: "", surname: "ادم" },
  { kind: "student", id: "s3", givenName: "علي", middleName: "", surname: "كمال" },
  { kind: "teacher", id: "t1", givenName: "محمد", middleName: "نصر", surname: "خليل" },
  { kind: "guardian", id: "g1", givenName: "سلمى", middleName: "", surname: "عوض" },
];
// a strict stand-in for the hogwarts gate: a digit run of 4+ (not a year), an @, or a roster word still standing is a hit
const WORDS = ["مازن", "هاشم", "الطيب", "محمد", "ادم", "علي", "كمال", "نصر", "خليل", "سلمى", "عوض"];
const scrub = (_sid, texts) => {
  const results = texts.map((t) => {
    const hits = [];
    if (/@/.test(t)) hits.push({ kind: "email" });
    if ((t.match(/\d{4,}/g) || []).some((d) => !(d.length === 4 && +d >= 2024 && +d <= 2030))) hits.push({ kind: "code" });
    const words = t.split(/[^\p{L}\p{N}]+/u).map((w) => w.replace(/^[وبلفك](?=.{3,})/, ""));
    if (words.some((w) => WORDS.includes(w))) hits.push({ kind: "name" });
    return { ok: hits.length === 0, hits };
  });
  return { ok: results.every((r) => r.ok), results };
};
let n = 0;
const mask = (text, o = {}) => maskText("alabidae", "case-" + ++n, [text], { people, scrub, ...o });

test("the longest roster phrase wins and becomes one tag; the map holds the text as written and the candidate ids", async () => {
  const r = await mask("مازن هاشم الطيب غائب اليوم");
  assert.equal(r.ok, true); assert.equal(r.texts[0], "[STUDENT_1] غائب اليوم");
  assert.deepEqual(r.map.tags["[STUDENT_1]"], { kind: "student", value: "مازن هاشم الطيب", ids: ["s1"], candidates: [{ kind: "student", id: "s1" }] });
  const one = await mask("مازن الطيب"); assert.equal(one.texts[0], "[STUDENT_1]"); // given + surname is a phrase too
  const lone = await mask("قال مازن شيئا"); assert.equal(lone.texts[0], "قال [STUDENT_1] شيئا"); // a single given name
  const sur = await mask("ابن الطيب"); assert.equal(sur.texts[0], "ابن [STUDENT_1]"); // a surname alone
});

test("a one-letter prefix stays outside the tag; «على» is not «علي»", async () => {
  const r = await mask("لمحمد ادم ولعلي وبمازن");
  assert.equal(r.ok, true);
  assert.equal(r.texts[0], "ل[STUDENT_1] ول[STUDENT_2] وب[STUDENT_3]");
  assert.equal(r.map.tags["[STUDENT_1]"].value, "محمد ادم");
  const s = await mask("سلم على علي كمال وعلى الحائط");
  assert.equal(s.texts[0], "سلم على [STUDENT_1] وعلى …");
});

test("Arabic folds match (ة ه, أ ا, tashkeel) while the original text around the tag is preserved exactly", async () => {
  const r = await mask("  قال مُحَمَّد أَدَم:\n «سلمَى عَوض» ٍ  ");
  assert.equal(r.ok, true);
  assert.equal(r.texts[0], "  قال [STUDENT_1]:\n «[GUARDIAN_1]» ٍ  ");
  assert.equal(unmask(r.texts[0], r.map), "  قال مُحَمَّد أَدَم:\n «سلمَى عَوض» ٍ  ");
});

test("a name on two rosters (student and teacher) takes the more specific kind and keeps every candidate", async () => {
  const r = await mask("محمد");
  assert.equal(r.texts[0], "[STUDENT_1]"); // one student, one teacher: the tie goes student > teacher
  assert.deepEqual(r.map.tags["[STUDENT_1]"].candidates.map((c) => c.id).sort(), ["s2", "t1"]);
  assert.deepEqual(r.map.tags["[STUDENT_1]"].ids, ["s2"]);
  const t = await mask("محمد نصر خليل");
  assert.equal(t.texts[0], "[TEACHER_1]");
});

test("Arabic-Indic digits: phones, codes and PINs are masked; years, times and versions are kept", async () => {
  const r = await mask("رقمي ٠٩١٢٣٤٥٦٧٨ والكود ١٢٣٤٥٦ والرمز 4821 mail: a.b@x.org");
  assert.equal(r.ok, true);
  assert.equal(r.texts[0], "… [PHONE_1] … [CODE_1] والرمز [CODE_2] …: [EMAIL_1]");
  assert.equal(r.map.tags["[PHONE_1]"].value, "٠٩١٢٣٤٥٦٧٨");
  const keep = await mask("في 2026 الساعة 10:30 والنسخة 1.2.3456 والصف 8 و ٢٠٢٥");
  assert.equal(keep.texts[0], "في 2026 الساعة 10:30 والنسخة 1.2.3456 والصف 8 و ٢٠٢٥");
  const pin = await mask("password is 2025 ok");
  assert.equal(pin.texts[0], "password is [CODE_1] ok"); // a year right after a PIN keyword is still a PIN
  const sp = await mask("+249 912 345 678 and 0912-345-678");
  assert.equal(sp.texts[0], "[PHONE_1] and [PHONE_2]");
});

test("a name that is not on the roster is masked after a marker word", async () => {
  const r = await mask("ابني زياد قاسم لا يستطيع الدخول");
  assert.equal(r.texts[0], "ابني [PERSON_1] لا يستطيع الدخول");
  assert.equal(r.map.tags["[PERSON_1]"].value, "زياد قاسم"); assert.deepEqual(r.map.tags["[PERSON_1]"].ids, []);
  const t = await mask("الأستاذة هالة والطالبة ريم في الصف. أ. جمال و Dr. Karim Zed and د.سمر");
  assert.equal(t.texts[0], "الأستاذة [PERSON_1] والطالبة [PERSON_2] في الصف. أ. [PERSON_3] و Dr. [PERSON_4] and د.[PERSON_5]");
  const mixed = await mask("الطالب مازن زياد في الصف");
  assert.equal(mixed.texts[0], "الطالب [STUDENT_1] [PERSON_1] في الصف"); // a roster name inside the run, then one more word
  const none = await mask("الطالب في الصف الثالث");
  assert.equal(none.texts[0], "الطالب في الصف الثالث");
});

test("only known words leave: a name nothing points at, a Latin name and an everyday word that is also a name are removed", async () => {
  const r = await mask("السلام عليكم المشكلة عند الزبرقان والمنصة ما بتفتح مع سليم و Karim");
  assert.doesNotMatch(r.texts[0], /زبرقان|سليم|Karim/); assert.match(r.texts[0], /السلام عليكم المشكلة عند … والمنصة/);
});

test("an unknown word beside a roster name is masked with it; everyday words are not", async () => {
  const r = await mask("مازن قرشي ما قادر يدخل الحصة");
  assert.doesNotMatch(r.texts[0], /مازن|قرشي/); assert.match(r.texts[0], /يدخل الحصة/);
});

test("a registration form or a list of people is held, never sent", async () => {
  const f = await mask("الاسم: زياد تاريخ الميلاد 1/2/2015");
  assert.equal(f.ok, false); assert.match(f.error, /registration form/);
  const l = await mask("مازن الطيب، محمد ادم، علي كمال، سلمى عوض");
  assert.equal(l.ok, false); assert.match(l.error, /list of people/);
});

test("the sender's display name is always masked, and a JID is not mistaken for one", async () => {
  const r = await mask("شكرا من رامي حسن، رامي", { senders: ["رامي حسن", "249912345678@s.whatsapp.net", "gm12"] });
  assert.equal(r.texts[0], "شكرا من [PERSON_1]، [PERSON_1]"); // the full name and its first word are one person
  assert.equal(Object.keys(r.map.tags).length, 1);
});

test("tags are stable inside a case, across calls, and the map is private (0600) and round-trips", async () => {
  const id = "case-stable";
  const a = await maskText("alabidae", id, ["مازن هاشم الطيب و ابني زياد"], { people, scrub });
  const b = await maskText("alabidae", id, ["مازن الطيب كتب 0912345678", "زياد؟ ابني زياد ثم ابنتي هند ثم ابني ريان"], { people, scrub });
  assert.equal(a.texts[0], "[STUDENT_1] و ابني [PERSON_1]");
  assert.equal(b.texts[0], "[STUDENT_1] كتب [PHONE_1]"); // same person, same tag, a shorter surface form
  assert.match(b.texts[1], /^…؟ ابني \[PERSON_1\]/); // the same unlisted name keeps its tag; with nothing beside it, it is removed
  const f = mapFile("alabidae", id);
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  const m = JSON.parse(fs.readFileSync(f, "utf8"));
  assert.equal(m.v, 1); assert.equal(m.school, "alabidae"); assert.equal(m.caseId, id);
  assert.equal(loadMap("alabidae", id).tags["[PHONE_1]"].value, "0912345678");
  const orig = "مازن هاشم الطيب و ابني زياد";
  assert.equal(unmask(a.texts[0], loadMap("alabidae", id)), orig);
});

test("an unknown or mangled tag is found; unmask leaves it, and only tags in the map are replaced", async () => {
  const r = await mask("مازن الطيب");
  assert.deepEqual(unknownTags("رد: [STUDENT_1] و [STUDENT_9] و [PERSON 2] و STUDENT_3", r.map).sort(), ["STUDENT_3", "[PERSON 2]", "[STUDENT_9]"].sort());
  assert.deepEqual(unknownTags("[STUDENT_1] فقط", r.map), []);
  assert.equal(unmask("[STUDENT_1] [STUDENT_9]", r.map), "مازن الطيب [STUDENT_9]");
  assert.equal(hasTags("خطوات [CODE_2]"), true); assert.equal(hasTags("خطوات"), false);
});

test("fail closed: no roster, an empty roster, a scrub hit, or an unavailable scrub is {ok:false} and no map is written for a missing roster", async () => {
  const id = "case-closed";
  const none = await maskText("alabidae", id, ["مازن"], { roster: async () => { throw new Error("no database URL"); }, scrub });
  assert.equal(none.ok, false); assert.match(none.error, /roster unavailable/); assert.equal(fs.existsSync(mapFile("alabidae", id)), false);
  assert.equal((await maskText("alabidae", id, ["مازن"], { people: [], scrub })).ok, false);
  // a name the masking could not see (a misspelling the roster does not hold) still stops at the gate
  const hit = await maskText("alabidae", "case-hit", ["مازن الطيب"], { people, scrub: () => ({ ok: false, results: [{ ok: false, hits: [{ kind: "name" }] }] }) });
  assert.equal(hit.ok, false); assert.match(hit.error, /scrub still sees personal data/); assert.deepEqual(hit.hits, [{ kind: "name" }]);
  const down = await maskText("alabidae", "case-down", ["hello"], { people, scrub: () => ({ ok: false, error: "scrub-cli unavailable", results: [{ ok: false, hits: [{ kind: "unavailable" }] }] }) });
  assert.equal(down.ok, false);
  assert.equal((await maskText("nosuchschool", "x", ["a"], { people, scrub })).ok, false);
});
