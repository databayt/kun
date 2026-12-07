// probe.test.mjs — probe.mjs with a fake pg client (nothing touches a database), and the playbook validator.
// Run: node --test scripts/support/probe.test.mjs scripts/support/fix.test.mjs
// Every name, phone, code and id below is invented.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run, resolveTag, safeLine, PROBES, FINDINGS, GENERIC } from "./probe.mjs";
import { VERBS } from "./fix.mjs";
import { HERE } from "./lib.mjs";

const SCHOOL = "alabidae", CASE = "case-test-1";
const SEED = { name: "Zainab Testname", phone: "0912345678", code: "260123", email: "zainab.test@example.com", id: "cstudent0001abcdefghijklm", uid: "cuser000000001abcdefghijk" };
const SECRETS = [SEED.name, "Zainab", SEED.phone, SEED.code, SEED.email, "example.com", SEED.id, SEED.uid];

function mkRoot(tags) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "probe-test-"));
  const dir = path.join(root, SCHOOL, "masks");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, CASE + ".json"), JSON.stringify({ v: 1, school: SCHOOL, caseId: CASE, tags }));
  return root;
}
const TAGS = {
  "[STUDENT_1]": { kind: "student", value: SEED.name, ids: [SEED.id] },
  "[TEACHER_1]": { kind: "teacher", value: SEED.name, ids: [SEED.id] },
  "[USER_1]": { kind: "user", value: SEED.name, ids: [SEED.id] },
  "[STUDENT_2]": { kind: "student", value: "Someone Else", ids: [SEED.id, "cstudent0002abcdefghijklm"] },
  "[STUDENT_3]": { kind: "student", value: "Nobody Here", ids: [] },
};

// A fake pg client: rules are [substring-of-sql, rows]; every statement is logged.
function fakeConnect(rules, log = []) {
  const calls = { connect: [] };
  const connect = async (o) => {
    calls.connect.push(o);
    return {
      async query(sql, params) {
        log.push({ sql: sql.replace(/\s+/g, " ").trim(), params });
        const hit = rules.find(([frag]) => sql.replace(/\s+/g, " ").includes(frag));
        return { rows: hit ? (typeof hit[1] === "function" ? hit[1](params) : hit[1]) : [], rowCount: 0 };
      },
      async end() {},
    };
  };
  return { connect, calls, log };
}
async function go(probe, who, rules, now = new Date("2026-12-07T12:00:00Z")) {
  const f = fakeConnect(rules), lines = [];
  const code = await run([SCHOOL, probe, "--case", CASE, "--who", who], { connect: f.connect, now: () => now, out: (l) => lines.push(l), root: mkRoot(TAGS) });
  return { code, lines, json: JSON.parse(lines[0]), ...f };
}
const noSecrets = (lines) => { for (const s of SECRETS) assert.ok(!lines.join("\n").includes(s), "leaked: " + s); };

test("resolveTag: tag, unknown tag, missing mask, mismatched case or school, hostile case id", () => {
  const root = mkRoot(TAGS);
  assert.deepEqual(resolveTag(SCHOOL, CASE, "[STUDENT_2]", root), { ok: true, kind: "student", ids: [SEED.id, "cstudent0002abcdefghijklm"] });
  assert.equal(resolveTag(SCHOOL, CASE, "[NOPE_9]", root).finding, "unknown-tag");
  assert.equal(resolveTag(SCHOOL, "case-none", "[STUDENT_1]", root).finding, "no-mask");
  assert.equal(resolveTag("other", CASE, "[STUDENT_1]", root).finding, "no-mask");
  assert.equal(resolveTag(SCHOOL, "../../etc/passwd", "[STUDENT_1]", root).finding, "no-mask");
  assert.equal(resolveTag(SCHOOL, CASE, "[STUDENT_1]", root).value, undefined, "the person's text is never returned");
});

test("student-placement: no-section, with the grade's section count", async () => {
  const r = await go("student-placement", "[STUDENT_1]", [
    ["from students s where s.id = any", [{ id: SEED.id, uid: SEED.uid, semail: SEED.email }]],
    ["from students s left join academic_grades", [{ gid: "g1", grade: "الصف السادس", sid: null, section: null, secgrade: null }]],
    ["from sections where", [{ n: 1 }]],
  ]);
  assert.deepEqual(r.json, { ok: true, probe: "student-placement", who: "[STUDENT_1]", grade: "الصف السادس", section: null, sectionsInGrade: 1, slotsInSection: null, finding: "no-section" });
  noSecrets(r.lines);
});

test("student-placement: placed, section-empty, section-wrong-grade, no-grade", async () => {
  const base = (row, slots) => go("student-placement", "[STUDENT_1]", [
    ["from students s where s.id = any", [{ id: SEED.id }]],
    ["from students s left join academic_grades", [row]],
    ["from sections where", [{ n: 2 }]],
    ["from timetables where", [{ n: slots }]],
  ]);
  assert.equal((await base({ gid: "g1", grade: "ص", sid: "s1", section: "أ", secgrade: "g1" }, 12)).json.finding, "placed");
  assert.equal((await base({ gid: "g1", grade: "ص", sid: "s1", section: "أ", secgrade: "g1" }, 0)).json.finding, "section-empty");
  assert.equal((await base({ gid: "g1", grade: "ص", sid: "s1", section: "أ", secgrade: "g2" }, 5)).json.finding, "section-wrong-grade");
  assert.equal((await base({ gid: null, grade: null, sid: null, section: null }, 0)).json.finding, "no-grade");
});

test("ambiguous: several candidates answer with the count; none answers not-found", async () => {
  const two = await go("student-placement", "[STUDENT_2]", [["from students s where s.id = any", [{ id: "a" }, { id: "b" }]]]);
  assert.deepEqual(two.json, { ok: false, probe: "student-placement", who: "[STUDENT_2]", finding: "ambiguous", count: 2 });
  assert.equal(two.code, 1);
  const none = await go("student-placement", "[STUDENT_3]", []);
  assert.equal(none.json.finding, "not-found");
  const gone = await go("student-placement", "[STUDENT_1]", [["from students s where s.id = any", []]]);
  assert.equal(gone.json.finding, "not-found");
});

test("tag problems: wrong kind, unknown tag, bad tag syntax, missing case", async () => {
  assert.equal((await go("student-placement", "[TEACHER_1]", [])).json.finding, "wrong-kind");
  assert.equal((await go("student-placement", "[NOPE_9]", [])).json.finding, "unknown-tag");
  const lines = [];
  assert.equal(await run([SCHOOL, "device", "--case", CASE, "--who", "Zainab"], { out: (l) => lines.push(l), root: mkRoot(TAGS) }), 2);
  assert.equal(JSON.parse(lines[0]).error, "bad-who");
  assert.equal(await run([SCHOOL, "device", "--who", "[STUDENT_1]"], { out: (l) => lines.push(l), root: mkRoot(TAGS) }), 2);
  assert.equal(await run([SCHOOL, "nope", "--case", CASE, "--who", "[STUDENT_1]"], { out: (l) => lines.push(l), root: mkRoot(TAGS) }), 2);
});

const NOW = new Date("2026-12-07T12:00:00Z");
const ago = (ms) => new Date(NOW.getTime() - ms);
const signInRules = (attempts, user = {}) => [
  ["from students s where s.id = any", [{ id: SEED.id, uid: SEED.uid, semail: SEED.email }]],
  ['from "User" where id', [{ username: SEED.code, email: "u@example.com", susp: false, must: false, ...user }]],
  ["from login_attempts", attempts],
];
test("sign-in: works-recently so nobody re-issues a working PIN; the match uses what was typed, lower-cased", async () => {
  const r = await go("sign-in", "[STUDENT_1]", signInRules([{ success: true, ts: ago(3600e3), client: "app" }, { success: false, ts: ago(5 * 3600e3), client: "web" }]));
  assert.equal(r.json.finding, "works-recently");
  assert.equal(r.json.hoursSinceLastOk, 1);
  assert.equal(r.json.lastClient, "app");
  noSecrets(r.lines);
  const q = r.log.find((l) => l.sql.includes("from login_attempts"));
  assert.deepEqual(q.params[0].sort(), [SEED.code, "u@example.com", SEED.email].sort());
});
test("sign-in: locked-15min, failing, no-attempts, suspended, no-login", async () => {
  const fails = (n, ms) => Array.from({ length: n }, (_, i) => ({ success: false, ts: ago(ms + i * 1000), client: "web" }));
  assert.equal((await go("sign-in", "[STUDENT_1]", signInRules(fails(5, 60e3)))).json.finding, "locked-15min");
  assert.equal((await go("sign-in", "[STUDENT_1]", signInRules(fails(3, 3600e3)))).json.finding, "failing");
  assert.equal((await go("sign-in", "[STUDENT_1]", signInRules([]))).json.finding, "no-attempts");
  assert.equal((await go("sign-in", "[STUDENT_1]", signInRules([], { susp: true }))).json.finding, "suspended");
  const nologin = await go("sign-in", "[STUDENT_1]", [["from students s where s.id = any", [{ id: SEED.id, uid: null }]]]);
  assert.equal(nologin.json.finding, "no-login");
  const old = await go("sign-in", "[STUDENT_1]", signInRules([{ success: true, ts: ago(10 * 86400e3), client: "web" }]));
  assert.equal(old.json.finding, "signed-in-before");
});

test("teacher-classes and shared-rooms and device and class-session answer with fixed words", async () => {
  const T = ["from teachers t where t.id = any", [{ id: SEED.id, uid: SEED.uid }]];
  const tc = await go("teacher-classes", "[TEACHER_1]", [T,
    ["from teachers t left join", [{ uid: SEED.uid, st: "ACTIVE", role: "TEACHER", slots: 6, sections: 2, assigned: 2 }]],
    ["from live_class_sessions", [{ n: 3 }]]]);
  assert.equal(tc.json.finding, "has-classes");
  assert.equal(tc.json.role, "TEACHER");
  const nologin = await go("teacher-classes", "[TEACHER_1]", [T, ["from teachers t left join", [{ uid: null, st: "ACTIVE", role: null, slots: 0, sections: 0, assigned: 0 }]], ["from live_class_sessions", [{ n: 0 }]]]);
  assert.equal(nologin.json.finding, "no-login");
  const shared = await go("shared-rooms", "[TEACHER_1]", [T, ["having count(distinct", [{ d: 0, st: "19:00", n: 2 }]], ["pa.\"startTime\" <> pb", [{ n: 0 }]]]);
  assert.equal(shared.json.finding, "shared-by-design");
  assert.equal(shared.json.maxSectionsInRoom, 2);
  const clash = await go("shared-rooms", "[TEACHER_1]", [T, ["having count(distinct", []], ["pa.\"startTime\" <> pb", [{ n: 2 }]]]);
  assert.equal(clash.json.finding, "clash");
  const none = await go("shared-rooms", "[TEACHER_1]", [T, ["having count(distinct", []], ["pa.\"startTime\" <> pb", [{ n: 0 }]]]);
  assert.equal(none.json.finding, "none");

  const dev = (a) => go("device", "[STUDENT_1]", [["from students s where s.id = any", [{ id: SEED.id, uid: SEED.uid }]], ["from user_activity", a]]);
  assert.equal((await dev([])).json.finding, "never-seen");
  assert.equal((await dev([{ seen: ago(86400e3), client: "web", platform: "android", ver: null, app_at: null, aweb: ago(1) }])).json.finding, "android-no-app");
  assert.equal((await dev([{ seen: ago(86400e3), client: "app", platform: "android", ver: 21, app_at: ago(1), aweb: null }])).json.finding, "app-used");
  assert.equal((await dev([{ seen: ago(86400e3), client: "web", platform: "ios", ver: null, app_at: null, aweb: null }])).json.finding, "web-only");

  const cs = (c, rec) => go("class-session", "[TEACHER_1]", [T, ["from live_class_sessions c", c ? [{ status: "ended", rec, start_at: ago(8 * 3600e3), recs: 0, joined: 9, school_default: false, section_opt_out: false, ...c }] : []]]);
  assert.equal((await cs(null)).json.finding, "no-recent-class");
  assert.equal((await cs({}, false)).json.finding, "recording-off");
  assert.equal((await cs({ recs: 1 }, true)).json.finding, "recorded");
  assert.equal((await cs({ start_at: ago(2 * 3600e3) }, true)).json.finding, "recording-pending");
  assert.equal((await cs({}, true)).json.finding, "recording-missing");
  assert.equal((await cs({ status: "scheduled" }, true)).json.finding, "not-started");
  for (const p of PROBES) assert.ok(FINDINGS[p].length > 0);
});

test("every probe: one JSON line with tags only, read-only transaction, school filter, no write connection", async () => {
  const everything = [
    ["from students s where s.id = any", [{ id: SEED.id, uid: SEED.uid, semail: SEED.email }]],
    ["from teachers t where t.id = any", [{ id: SEED.id, uid: SEED.uid, semail: SEED.email }]],
    ['from "User" u where', [{ id: SEED.id, uid: SEED.uid }]],
    ["from students s left join academic_grades", [{ gid: "g1", grade: "ص", sid: null, section: null }]],
    ["from sections where", [{ n: 1 }]],
    ["from teachers t left join", [{ uid: SEED.uid, st: "ACTIVE", role: "TEACHER", slots: 1, sections: 1, assigned: 1 }]],
    ["from live_class_sessions", [{ n: 1 }]],
    ['from "User" where id', [{ username: SEED.code, email: SEED.email, susp: false, must: false }]],
    ["from login_attempts", [{ success: true, ts: ago(1000), client: "web" }]],
    ["having count(distinct", []],
    ["pa.\"startTime\" <> pb", [{ n: 0 }]],
    ["from user_activity", [{ seen: ago(1000), client: "web", platform: "ios", app_at: null }]],
  ];
  for (const p of PROBES) {
    const kind = p === "student-placement" ? "[STUDENT_1]" : p === "class-session" ? "[STUDENT_1]" : "[TEACHER_1]";
    const r = await go(p, kind, everything);
    assert.equal(r.lines.length, 1, p);
    assert.equal(r.json.probe, p);
    assert.equal(r.json.who, kind);
    assert.ok(FINDINGS[p].includes(r.json.finding) || GENERIC.includes(r.json.finding), p + " → " + r.json.finding);
    noSecrets(r.lines);
    assert.deepEqual(r.calls.connect, [{ write: false }], "only a read connection");
    assert.equal(r.log[0].sql, "BEGIN READ ONLY");
    assert.equal(r.log.at(-1).sql, "ROLLBACK");
    for (const l of r.log.slice(1, -1)) {
      assert.match(l.sql, /^select /i, l.sql);
      assert.doesNotMatch(l.sql, /\b(insert|update|delete|commit)\b/i);
      assert.match(l.sql, /"schoolId"|\bs\.id = any|\bt\.id = any|u\.id = any/, "school filter: " + l.sql.slice(0, 60));
    }
  }
});

test("a database error gives a fixed word, never the driver's message", async () => {
  const lines = [];
  const connect = async () => ({ async query(sql) { if (/^select/i.test(sql)) throw Object.assign(new Error('relation "students" for ' + SEED.name), { code: "42P01" }); return { rows: [] }; }, async end() {} });
  const code = await run([SCHOOL, "device", "--case", CASE, "--who", "[STUDENT_1]"], { connect, out: (l) => lines.push(l), root: mkRoot(TAGS) });
  assert.equal(code, 1);
  assert.deepEqual(JSON.parse(lines[0]), { ok: false, probe: "device", who: "[STUDENT_1]", error: "db-error", code: "42P01" });
  noSecrets(lines);
});

test("safeLine refuses an answer that looks like an email, a long number or an id", () => {
  for (const bad of [{ x: "a@b.co" }, { x: "260123" }, { x: SEED.id }, { x: "٠١٢٣٤٥" }]) assert.equal(JSON.parse(safeLine({ probe: "p", ...bad })).error, "unsafe-output");
  assert.equal(JSON.parse(safeLine({ ok: true, hours: 12, hash: "0123456789abcdef", case: SEED.id })).ok, true);
});

// ── the playbooks ────────────────────────────────────────────────────────────────────────────────
const PLAYBOOKS = path.resolve(HERE, "../../.claude/skills/school-support/playbooks");
const HOGWARTS = process.env.HOGWARTS_DIR || path.join(os.homedir(), "hogwarts");
const INDEX = path.join(HOGWARTS, "src/components/chatbot/support-index.json");
const HEADINGS = ["Recognise", "Check", "Read the result", "Fix", "Reply", "Stop and ask"];
const FIRST_SET = ["empty-timetable", "sign-in", "two-grades-one-room", "not-recorded", "teacher-new-or-replaced", "make-admin", "mic-camera", "install-app", "unknown"];

function parse(file) {
  const t = fs.readFileSync(file, "utf8");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(t);
  assert.ok(m, file + ": frontmatter");
  const fm = Object.fromEntries(m[1].split("\n").map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
  const sections = {}, order = [];
  for (const part of m[2].split(/^## /m).slice(1)) { const nl = part.indexOf("\n"); const h = part.slice(0, nl).trim(); order.push(h); sections[h] = part.slice(nl + 1).trim(); }
  return { fm, sections, order, lines: t.split("\n").length };
}

test("playbooks: the first set exists, each with the fixed headings and fields", () => {
  const files = fs.readdirSync(PLAYBOOKS).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3)).sort();
  for (const id of FIRST_SET) assert.ok(files.includes(id), "missing playbook " + id);
  for (const id of files) {
    const p = parse(path.join(PLAYBOOKS, id + ".md"));
    assert.equal(p.fm.id, id);
    assert.deepEqual(Object.keys(p.fm).sort(), ["auto", "fix", "guide", "id", "probe"].sort(), id);
    assert.deepEqual(p.order, HEADINGS, id + ": headings");
    assert.ok(["true", "false"].includes(p.fm.auto), id + ": auto");
    assert.ok(p.lines <= 45, id + " is " + p.lines + " lines");
  }
});

test("playbooks: probe and fix names exist, the check names the probe, auto never has a fix", () => {
  for (const f of fs.readdirSync(PLAYBOOKS).filter((x) => x.endsWith(".md"))) {
    const { fm, sections } = parse(path.join(PLAYBOOKS, f));
    if (fm.probe !== "null") {
      assert.ok(PROBES.includes(fm.probe), f + ": probe " + fm.probe);
      assert.match(sections.Check, new RegExp("probe\\.mjs <school> " + fm.probe + " "), f + ": Check runs its probe");
    }
    const fixes = fm.fix === "null" ? [] : fm.fix.split(",").map((x) => x.trim());
    for (const v of fixes) {
      assert.ok(VERBS.includes(v), f + ": fix " + v);
      assert.match(sections.Fix, new RegExp("fix\\.mjs <school> " + v + " "), f + ": Fix runs " + v);
    }
    if (fm.auto === "true") assert.equal(fixes.length, 0, f + ": auto needs no fix");
    if (fixes.length) assert.match(sections.Fix, /Apply/i, f + ": a fix always needs a person's Apply");
  }
});

test("playbooks: the words in Read the result are exactly the probe's findings", () => {
  for (const f of fs.readdirSync(PLAYBOOKS).filter((x) => x.endsWith(".md"))) {
    const { fm, sections } = parse(path.join(PLAYBOOKS, f));
    const allowed = new Set([...(FINDINGS[fm.probe] || []), ...GENERIC, ...VERBS]);
    const tokens = [...sections["Read the result"].matchAll(/`([a-z][a-z0-9-]*)`/g)].map((m) => m[1]);
    if (fm.probe !== "null") assert.ok(tokens.length > 0, f + ": names at least one finding");
    for (const t of tokens) assert.ok(allowed.has(t), f + ": `" + t + "` is not a finding of " + fm.probe);
    // every probe-specific finding the playbook uses must be a real one (checked above); the first
    // finding of the playbook's own list must be covered, so a new finding cannot be forgotten silently
    if (fm.probe !== "null") assert.ok(tokens.some((t) => FINDINGS[fm.probe].includes(t)), f);
  }
});

test("playbooks: the reply is short Arabic with tags, and holds nothing that looks like a phone, code or link", () => {
  for (const f of fs.readdirSync(PLAYBOOKS).filter((x) => x.endsWith(".md"))) {
    const reply = parse(path.join(PLAYBOOKS, f)).sections.Reply;
    assert.ok(reply.length > 0 && reply.length <= 500, f + ": " + reply.length + " chars");
    assert.ok(/[؀-ۿ]/.test(reply), f + ": Arabic");
    assert.doesNotMatch(reply, /[0-9٠-٩۰-۹][\s.\-]?[0-9٠-٩۰-۹]{3,}/, f + ": a digit run of four or more");
    assert.doesNotMatch(reply, /https?:|www\.|@|\+\d/, f + ": no link, email or phone");
    for (const t of reply.match(/\[[^\]]*\]/g) || []) assert.match(t, /^\[[A-Z][A-Z0-9_]*\]$/, f + ": tag " + t);
  }
});

test("playbooks: the guide slug is in the support index (when the hogwarts checkout is here)", { skip: !fs.existsSync(INDEX) && "no hogwarts checkout" }, () => {
  const idx = JSON.parse(fs.readFileSync(INDEX, "utf8"));
  const slugs = new Set((Array.isArray(idx) ? idx : idx.entries || idx.items || Object.values(idx)).map((x) => x.slug));
  for (const f of fs.readdirSync(PLAYBOOKS).filter((x) => x.endsWith(".md"))) {
    const { fm } = parse(path.join(PLAYBOOKS, f));
    if (fm.guide !== "null") assert.ok(slugs.has(fm.guide), f + ": guide " + fm.guide);
  }
});
