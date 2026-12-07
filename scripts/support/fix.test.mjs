// fix.test.mjs — fix.mjs with a fake pg client. Nothing touches a database. All names and ids are invented.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run, windowOpen, planHash, VERBS } from "./fix.mjs";

const SCHOOL = "alabidae", CASE = "case-fix-1";
const IDS = { stu: "cstudent0001abcdefghijklm", from: "cteacherfrom01abcdefghijk", to: "cteacherto0001abcdefghijk", user: "cuser000000001abcdefghijk", grade: "cgrade00000001abcdefghijk", sec: "csection0000001abcdefghijk", sec2: "csection0000002abcdefghijk" };
const PERSONAL = ["Hana Invented", "0912345678", "260123", "hana@example.com", "123456"];
const THU = new Date("2026-12-10T10:00:00Z"); // Thursday: no window
const WED_2059 = new Date("2026-12-09T18:59:00Z"), WED_2100 = new Date("2026-12-09T19:00:00Z");

function mkRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fix-test-"));
  fs.mkdirSync(path.join(root, SCHOOL, "masks"), { recursive: true });
  const tags = {
    "[STUDENT_1]": { kind: "student", value: PERSONAL[0], ids: [IDS.stu] },
    "[TEACHER_1]": { kind: "teacher", value: PERSONAL[0], ids: [IDS.to] },
    "[TEACHER_2]": { kind: "teacher", value: "Old Invented", ids: [IDS.from] },
    "[USER_1]": { kind: "user", value: PERSONAL[0], ids: [IDS.user] },
  };
  fs.writeFileSync(path.join(root, SCHOOL, "masks", CASE + ".json"), JSON.stringify({ v: 1, school: SCHOOL, caseId: CASE, tags }));
  return root;
}

// rules: [fragment, rows | {rows,rowCount} | fn(params, nthCall)]; first hit wins.
function harness(rules, { onQuery } = {}) {
  const log = [], connects = [], hits = new Map();
  const connect = async (o) => {
    connects.push(o);
    return {
      async query(sql, params) {
        const s = sql.replace(/\s+/g, " ").trim();
        log.push({ sql: s, params, write: !!o.write });
        if (onQuery) onQuery(s, log);
        const i = rules.findIndex(([f]) => s.includes(f));
        if (i < 0) return { rows: [], rowCount: 0 };
        hits.set(i, (hits.get(i) || 0) + 1);
        let v = rules[i][1];
        if (typeof v === "function") v = v(params, hits.get(i));
        return Array.isArray(v) ? { rows: v, rowCount: v.length } : { rows: [], rowCount: 0, ...v };
      },
      async end() {},
    };
  };
  return { connect, log, connects };
}
async function go(argv, rules, { now = THU, root = mkRoot(), spawn, onQuery } = {}) {
  const h = harness(rules, { onQuery }), lines = [];
  const code = await run(argv, { connect: h.connect, now: () => now, out: (l) => lines.push(l), root, spawn });
  return { code, lines, json: JSON.parse(lines[0]), root, ...h };
}
const writesOf = (log) => log.filter((l) => /^\s*(insert|update|delete)\b/i.test(l.sql));
const noPersonal = (lines) => { const t = lines.join("\n"); for (const p of [...PERSONAL, ...Object.values(IDS).filter((x) => x.length > 20)]) assert.ok(!t.includes(p), "leaked " + p); };

const LIVE0 = ["status::text = 'live'", [{ n: 0 }]];
const placeRules = (over = {}) => [
  LIVE0,
  ["from students where id = any", [{ id: IDS.stu, gid: IDS.grade, sid: null }]],
  ["from sections where \"gradeId\"", over.secs || [{ id: IDS.sec, name: "Sec A" }]],
  ["select * from students", [{ id: IDS.stu, givenName: PERSONAL[0], mobileNumber: PERSONAL[1] }]],
  ["update students set", { rowCount: over.count ?? 1 }],
];
const PLACE = [SCHOOL, "place-student", "--case", CASE, "--who", "[STUDENT_1]"];

test("windowOpen: Sat–Wed closed before 21:00 school time, open at 21:00, Thu and Fri always open, UTC day boundary", () => {
  assert.equal(windowOpen(WED_2059), false);
  assert.equal(windowOpen(WED_2100), true);
  assert.equal(windowOpen(THU), true);
  assert.equal(windowOpen(new Date("2026-12-11T05:00:00Z")), true); // Friday
  assert.equal(windowOpen(new Date("2026-12-09T22:30:00Z")), true); // Wed 22:30Z = Thu 00:30 CAT
  assert.equal(windowOpen(new Date("2026-12-12T08:00:00Z")), false); // Saturday morning
  assert.equal(windowOpen(new Date("2026-12-06T10:00:00Z")), false); // Sunday midday
});

test("dry run only reads: no write connection, no write statement, one line with counts and a hash", async () => {
  const r = await go(PLACE, placeRules(), { now: WED_2059 });
  assert.equal(r.code, 0);
  assert.equal(r.json.dryRun, true);
  assert.deepEqual(r.json.counts, { students: 1 });
  assert.match(r.json.hash, /^[0-9a-f]{16}$/);
  assert.equal(r.json.windowOpen, false, "a dry run is allowed in the window, and says so");
  assert.deepEqual(r.connects, [{ write: false }]);
  assert.equal(r.log[0].sql, "BEGIN READ ONLY");
  assert.equal(writesOf(r.log).length, 0);
  assert.ok(!r.log.some((l) => /commit/i.test(l.sql)));
  assert.equal(fs.existsSync(path.join(r.root, SCHOOL, "backups")), false, "a dry run writes no backup");
  noPersonal(r.lines);
});

test("every verb's dry run is read-only and leaks nothing", async () => {
  const mv = moveRules();
  const cases = [
    [[SCHOOL, "move-classes", "--case", CASE, "--from", "[TEACHER_2]", "--to", "[TEACHER_1]", "--sections", "all"], mv],
    [[SCHOOL, "set-role", "--case", CASE, "--who", "[TEACHER_1]", "--role", "ADMIN"], roleRules("TEACHER")],
    [[SCHOOL, "first-login", "--case", CASE, "--who", "[TEACHER_1]"], [LIVE0, ["from teachers where id = any", [{ id: IDS.to, uid: null, st: "ACTIVE" }]]]],
  ];
  for (const [argv, rules] of cases) {
    const r = await go(argv, rules);
    assert.equal(r.code, 0, argv[1] + " " + r.lines[0]);
    assert.equal(r.json.dryRun, true);
    assert.deepEqual(r.connects, [{ write: false }]);
    assert.equal(writesOf(r.log).length, 0);
    noPersonal(r.lines);
  }
  assert.equal(VERBS.length, 4);
});

test("apply: the time window refuses before any database is touched", async () => {
  const r = await go([...PLACE, "apply", "--expect", "0123456789abcdef"], placeRules(), { now: WED_2059 });
  assert.equal(r.json.refused, "window-closed");
  assert.equal(r.connects.length, 0);
});

test("apply: needs --expect; a wrong hash refuses before the write connection is requested", async () => {
  const none = await go([...PLACE, "apply"], placeRules());
  assert.equal(none.json.refused, "need-expect");
  assert.equal(none.connects.length, 0);
  const wrong = await go([...PLACE, "apply", "--expect", "0123456789abcdef"], placeRules());
  assert.equal(wrong.json.refused, "hash-mismatch");
  assert.deepEqual(wrong.connects, [{ write: false }], "the write URL was never requested");
});

test("apply: a live class refuses, on the read connection", async () => {
  const dry = await go(PLACE, placeRules());
  const rules = placeRules(); rules[0] = ["status::text = 'live'", [{ n: 1 }]];
  const r = await go([...PLACE, "apply", "--expect", dry.json.hash], rules);
  assert.equal(r.json.refused, "live-class");
  assert.deepEqual(r.connects, [{ write: false }]);
  assert.equal(writesOf(r.log).length, 0);
});

test("apply: backup (0600) exists before the first write, one transaction, exact count, commit", async () => {
  const dry = await go(PLACE, placeRules());
  const root = mkRoot();
  let backupSeenAtWrite = null;
  const r = await go([...PLACE, "apply", "--expect", dry.json.hash], placeRules(), {
    root,
    onQuery: (sql) => { if (/^update students/i.test(sql)) backupSeenAtWrite = fs.existsSync(path.join(root, SCHOOL, "backups")) && fs.readdirSync(path.join(root, SCHOOL, "backups")).length; },
  });
  assert.equal(r.code, 0, r.lines[0]);
  assert.equal(r.json.applied, true);
  assert.equal(backupSeenAtWrite, 1, "the backup file existed when the update ran");
  const file = path.join(root, SCHOOL, "backups", r.json.backup);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(fs.readFileSync(file, "utf8").includes(IDS.stu), "the backup holds the rows");
  assert.deepEqual(r.connects, [{ write: false }, { write: true }]);
  const w = r.log.filter((l) => l.write).map((l) => l.sql.split(" ").slice(0, 2).join(" "));
  assert.equal(w[0], "BEGIN");
  assert.ok(w.includes("COMMIT"));
  assert.equal(writesOf(r.log).length, 1);
  const upd = writesOf(r.log)[0].sql;
  assert.match(upd, /"sectionId" is null/, "re-checks that the student still has no section");
  assert.match(upd, /x\."gradeId" = \$4/, "and that the section belongs to the grade");
  noPersonal(r.lines);
});

test("apply: a wrong row count rolls back, never commits", async () => {
  const dry = await go(PLACE, placeRules());
  const r = await go([...PLACE, "apply", "--expect", dry.json.hash], placeRules({ count: 0 }));
  assert.equal(r.json.refused, "rolled-back");
  assert.ok(r.log.some((l) => l.write && l.sql === "ROLLBACK"));
  assert.ok(!r.log.some((l) => l.write && l.sql === "COMMIT"));
});

test("apply: the plan changing between approval and the transaction is refused and rolled back", async () => {
  const dry = await go(PLACE, placeRules());
  let n = 0;
  const rules = placeRules();
  rules[1] = ["from students where id = any", () => (++n >= 2 ? [{ id: IDS.stu, gid: "cothergrade0000000000000", sid: null }] : [{ id: IDS.stu, gid: IDS.grade, sid: null }])];
  const r = await go([...PLACE, "apply", "--expect", dry.json.hash], rules);
  assert.equal(r.json.refused, "hash-mismatch");
  assert.equal(writesOf(r.log).length, 0);
  assert.ok(r.log.some((l) => l.write && l.sql === "ROLLBACK"));
});

test("place-student: refuses a second section in the grade without a named one, a placed student, a missing grade", async () => {
  const two = await go(PLACE, placeRules({ secs: [{ id: IDS.sec, name: "Sec A" }, { id: IDS.sec2, name: "Sec B" }] }));
  assert.equal(two.json.refused, "needs-section");
  assert.equal(two.json.sectionsInGrade, 2);
  const named = await go([...PLACE, "--section-name", "Sec B"], placeRules({ secs: [{ id: IDS.sec, name: "Sec A" }, { id: IDS.sec2, name: "Sec B" }] }));
  assert.equal(named.json.ok, true);
  const wrong = await go([...PLACE, "--section", "cnotinthisgrade0000000000"], placeRules());
  assert.equal(wrong.json.refused, "section-not-in-grade");
  const placed = placeRules(); placed[1] = ["from students where id = any", [{ id: IDS.stu, gid: IDS.grade, sid: IDS.sec }]];
  assert.equal((await go(PLACE, placed)).json.refused, "already-placed");
  const nograde = placeRules(); nograde[1] = ["from students where id = any", [{ id: IDS.stu, gid: null, sid: null }]];
  assert.equal((await go(PLACE, nograde)).json.refused, "no-grade");
  const nosec = await go(PLACE, placeRules({ secs: [] }));
  assert.equal(nosec.json.refused, "grade-has-no-section");
});

function moveRules(over = {}) {
  return [
    LIVE0,
    ["from teachers where id = any", (p) => (p[0][0] === IDS.from ? [{ id: IDS.from, st: "ACTIVE" }] : [{ id: IDS.to, st: over.toStatus || "ACTIVE", uid: IDS.user }])],
    ['select distinct "sectionId" sid from timetables', [{ sid: IDS.sec }]],
    ['select distinct "sectionId" sid from subject_teachers', [{ sid: IDS.sec }]],
    ["select id from timetables where", [{ id: "tt1" }, { id: "tt2" }]],
    ["select id from subject_teachers where", [{ id: "st1" }]],
    ["from live_class_sessions where \"schoolId\" = $1 and \"teacherId\"", [{ id: "se1" }]],
    ["o.id <> all", [{ n: over.split || 0 }]],
    ["x.id <> m.id", [{ n: over.clash || 0 }]],
    ["x.id > m.id", [{ n: 0 }]],
    ["select * from", [{ id: "row", note: PERSONAL[0] }]],
    ["update timetables", { rowCount: over.tt ?? 2 }],
    ["update subject_teachers", { rowCount: 1 }],
    ["update live_class_sessions", { rowCount: 1 }],
  ];
}
const MOVE = [SCHOOL, "move-classes", "--case", CASE, "--from", "[TEACHER_2]", "--to", "[TEACHER_1]", "--sections", "all"];

test("move-classes: plan counts timetables, subject_teachers and the still-scheduled rooms; applies with exact counts", async () => {
  const dry = await go(MOVE, moveRules());
  assert.deepEqual(dry.json.counts, { timetables: 2, subjectTeachers: 1, sessions: 1 });
  const r = await go([...MOVE, "apply", "--expect", dry.json.hash], moveRules());
  assert.equal(r.json.applied, true, r.lines[0]);
  assert.equal(writesOf(r.log).length, 3);
  assert.ok(r.log.some((l) => l.sql.includes("update live_class_sessions") && l.sql.includes("status::text = 'scheduled'")));
  noPersonal(r.lines);
});

test("move-classes: refuses a clash, a split combined class, an inactive or identical target, a wrong count", async () => {
  assert.equal((await go(MOVE, moveRules({ clash: 1 }))).json.refused, "clash");
  assert.equal((await go(MOVE, moveRules({ split: 1 }))).json.refused, "splits-combined-class");
  assert.equal((await go(MOVE, moveRules({ toStatus: "TERMINATED" }))).json.refused, "target-inactive");
  const same = await go([SCHOOL, "move-classes", "--case", CASE, "--from", "[TEACHER_1]", "--to", "[TEACHER_1]", "--sections", "all"], moveRules());
  assert.equal(same.json.refused, "same-teacher");
  const dry = await go(MOVE, moveRules());
  const bad = await go([...MOVE, "apply", "--expect", dry.json.hash], moveRules({ tt: 1 }));
  assert.equal(bad.json.refused, "rolled-back");
  assert.ok(!bad.log.some((l) => l.sql === "COMMIT"));
});

test("move-classes: a clash appearing after the writes (post-check) rolls back", async () => {
  const dry = await go(MOVE, moveRules());
  const rules = moveRules();
  rules[8] = ["x.id <> m.id", (p, n) => [{ n: n >= 3 ? 1 : 0 }]]; // clean before, clash after the moves
  const r = await go([...MOVE, "apply", "--expect", dry.json.hash], rules);
  assert.equal(r.json.refused, "rolled-back");
  assert.ok(!r.log.some((l) => l.sql === "COMMIT"));
});

function roleRules(role, susp = false) {
  return [LIVE0,
    ["from teachers where id = any", [{ id: IDS.to, uid: IDS.user }]],
    ['from "User" where id = $1', [{ id: IDS.user, role, susp }]],
    ["select id, username", [{ id: IDS.user, username: "260123", email: "hana@example.com" }]],
    ['update "User" set', { rowCount: 1 }]];
}
const ROLE = [SCHOOL, "set-role", "--case", CASE, "--who", "[TEACHER_1]", "--role", "ADMIN"];
test("set-role: TEACHER to ADMIN bumps tokenVersion; nothing else switches", async () => {
  const dry = await go(ROLE, roleRules("TEACHER"));
  const r = await go([...ROLE, "apply", "--expect", dry.json.hash], roleRules("TEACHER"));
  assert.equal(r.json.applied, true, r.lines[0]);
  const upd = writesOf(r.log)[0];
  assert.match(upd.sql, /"tokenVersion" = "tokenVersion" \+ 1/);
  assert.deepEqual(upd.params.slice(0, 2), ["ADMIN", IDS.user]);
  assert.equal((await go(ROLE, roleRules("ADMIN"))).json.refused, "already-that-role");
  assert.equal((await go(ROLE, roleRules("STUDENT"))).json.refused, "role-not-supported");
  assert.equal((await go(ROLE, roleRules("TEACHER", true))).json.refused, "suspended");
  assert.equal((await go([SCHOOL, "set-role", "--case", CASE, "--who", "[TEACHER_1]", "--role", "DEVELOPER"], roleRules("TEACHER"))).json.refused, "role-not-supported");
  noPersonal(r.lines);
});

test("first-login: runs issue-login through the injected spawn, prints no PIN, no name, no code; refuses a re-issue", async () => {
  const rules = [LIVE0, ["from teachers where id = any", [{ id: IDS.to, uid: null, st: "ACTIVE" }]], ["select * from teachers", [{ id: IDS.to, givenName: PERSONAL[0] }]]];
  const FL = [SCHOOL, "first-login", "--case", CASE, "--who", "[TEACHER_1]"];
  const dry = await go(FL, rules);
  const calls = [];
  const spawn = (s, t) => { calls.push([s, t]); return { status: 0, stdout: `teacher: ${PERSONAL[0]} ${PERSONAL[3]}\nAPPLIED login ${PERSONAL[2]} — PIN in /x/pin-260123.txt (${PERSONAL[4]})\n` }; };
  const r = await go([...FL, "apply", "--expect", dry.json.hash], rules, { spawn });
  assert.equal(r.json.applied, true, r.lines[0]);
  assert.deepEqual(calls, [[SCHOOL, IDS.to]]);
  assert.deepEqual(r.connects, [{ write: false }], "issue-login owns the write connection");
  noPersonal(r.lines);
  const failed = await go([...FL, "apply", "--expect", dry.json.hash], rules, { spawn: () => ({ status: 1, stdout: "ROLLED BACK " + PERSONAL[0] }) });
  assert.equal(failed.json.refused, "issue-login-failed");
  noPersonal(failed.lines);
  const had = await go(FL, [LIVE0, ["from teachers where id = any", [{ id: IDS.to, uid: IDS.user, st: "ACTIVE" }]]]);
  assert.equal(had.json.refused, "already-has-login");
});

test("argument and tag problems give fixed words", async () => {
  assert.equal((await go([SCHOOL, "drop-table", "--case", CASE], [])).json.refused, "unknown-verb");
  assert.equal((await go([SCHOOL, "place-student", "--case", CASE, "--who", "Hana"], [])).json.refused, "bad-args");
  assert.equal((await go([SCHOOL, "place-student", "--case", CASE, "--who", "[NOPE_1]"], [])).json.refused, "unknown-tag");
  assert.equal((await go([SCHOOL, "place-student", "--case", CASE, "--who", "[TEACHER_1]"], [])).json.refused, "wrong-kind");
  const err = await go(PLACE, [LIVE0, ["from students where id = any", () => { throw Object.assign(new Error("boom " + PERSONAL[0]), { code: "42P01" }); }]]);
  assert.deepEqual([err.json.refused, err.json.code], ["db-error", "42P01"]);
  noPersonal(err.lines);
  assert.equal(planHash({ a: 1 }), planHash({ a: 1 }));
});
