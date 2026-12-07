// fix.mjs <school> <verb> --case <caseId> --who|--from|--to "[TAG]" … [apply --expect <hash>]
// The few production changes a support playbook may ask for. Every verb is a DRY RUN until the word `apply`:
// the dry run only READS (BEGIN READ ONLY on the read connection), computes the plan, and prints ONE JSON line
// with counts and a `hash` of exactly that plan. A person approves that line; `apply --expect <hash>` then:
//   1. refuses before 21:00 school time (CAT, UTC+2) on Sat–Wed, and while a non-practice class is live;
//   2. re-computes the plan and refuses when its hash is not the one approved;
//   3. only then opens the WRITE connection (dbUrl({write:true})), begins one transaction, re-checks the
//      preconditions inside it, writes the affected rows to <cacheRoot>/<school>/backups/ (0600) FIRST,
//      runs each write with an exact row count (any other count rolls everything back), and commits.
// Output is tags, counts and fixed words only — never a name, phone, login code, PIN, email or raw id.
//   place-student   --who [STUDENT]  [--section <id>|--section-name <name>]   (no section only if the grade has exactly one)
//   move-classes    --from [TEACHER] --to [TEACHER] --sections all|<id|name>,…
//   set-role        --who [TEACHER|USER] --role ADMIN|TEACHER                  (bumps tokenVersion: they sign in again)
//   first-login     --who [TEACHER]                                            (runs issue-login.mjs; the PIN is never printed)
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { school as loadSchool, cacheRoot, HERE } from "./lib.mjs";
import { parseFlags, defaultConnect, resolveTag, safeLine, TAG_RE, CASE_RE } from "./probe.mjs";

export const VERBS = ["place-student", "move-classes", "set-role", "first-login"];
export const REFUSALS = [
  "bad-args", "unknown-school", "unknown-verb", "no-mask", "unknown-tag", "wrong-kind", "not-found", "ambiguous",
  "window-closed", "live-class", "need-expect", "hash-mismatch", "rolled-back", "backup-failed", "db-error",
  "no-grade", "already-placed", "grade-has-no-section", "needs-section", "section-not-in-grade",
  "same-teacher", "target-inactive", "section-not-found", "nothing-to-move", "splits-combined-class", "clash",
  "role-not-supported", "already-that-role", "suspended", "no-login", "already-has-login", "inactive", "issue-login-failed",
];

class Refuse extends Error { constructor(code, extra = {}) { super(code); this.code = code; this.extra = extra; } }
const refuse = (code, extra) => { throw new Refuse(code, extra); };

// Sat–Wed (6,0,1,2,3) are school days: no production write before 21:00 school time. Thu/Fri are free.
export function windowOpen(now) {
  const c = new Date(now.getTime() + 2 * 3600e3);
  return !([6, 0, 1, 2, 3].includes(c.getUTCDay()) && c.getUTCHours() < 21);
}
export const planHash = (canon) => crypto.createHash("sha256").update(JSON.stringify(canon)).digest("hex").slice(0, 16);
const sorted = (a) => [...a].sort();
const INACTIVE = ["TERMINATED", "RETIRED"];

// A teacher/student/user found by the tag's candidate ids inside this school; exactly one or a refusal.
async function single(q, table, ids, S, cols) {
  const rows = await q(`select ${cols} from ${table} where id = any($1::text[]) and "schoolId" = $2 limit 6`, [ids, S]);
  if (rows.length === 0) refuse("not-found");
  if (rows.length > 1) refuse("ambiguous", { count: rows.length });
  return rows[0];
}

// ── the plans ─────────────────────────────────────────────────────────────────────────────────────
// plan(q, ctx) → { canon, counts, facts, backup: [{table, sql, params}], writes: [{label, sql, params, expect}],
//                  post?: async (q) → refusal code | null, external?: { teacherId } }   (or throws Refuse)
const PLANS = {
  async "place-student"(q, { S, tags, flags }) {
    const st = await single(q, "students", tags.who.ids, S, `id, "academicGradeId" gid, "sectionId" sid`);
    if (!st.gid) refuse("no-grade");
    if (st.sid) refuse("already-placed");
    const secs = await q(`select id, name from sections where "gradeId" = $1 and "schoolId" = $2 order by name limit 30`, [st.gid, S]);
    let sec;
    if (flags.section || flags["section-name"]) {
      const m = secs.filter((x) => (flags.section ? x.id === flags.section : x.name === flags["section-name"]));
      if (m.length !== 1) refuse("section-not-in-grade");
      sec = m[0];
    } else if (secs.length === 1) sec = secs[0];
    else if (secs.length === 0) refuse("grade-has-no-section");
    else refuse("needs-section", { sectionsInGrade: secs.length });
    return {
      canon: { student: st.id, grade: st.gid, section: sec.id },
      counts: { students: 1 }, facts: { sectionsInGrade: secs.length },
      backup: [{ table: "students", sql: `select * from students where id = $1 and "schoolId" = $2`, params: [st.id, S] }],
      writes: [{ label: "students", expect: 1, params: [sec.id, st.id, S, st.gid],
        sql: `update students set "sectionId" = $1, "updatedAt" = now() where id = $2 and "schoolId" = $3 and "academicGradeId" = $4 and "sectionId" is null
          and exists (select 1 from sections x where x.id = $1 and x."schoolId" = $3 and x."gradeId" = $4)` }],
    };
  },

  async "move-classes"(q, { S, tags, flags }) {
    const from = await single(q, "teachers", tags.from.ids, S, `id, "employmentStatus" st`);
    const to = await single(q, "teachers", tags.to.ids, S, `id, "employmentStatus" st, "userId" uid`);
    if (from.id === to.id) refuse("same-teacher");
    if (INACTIVE.includes(to.st)) refuse("target-inactive");
    // sections: "all" of the old teacher's, or ids / exact names, each matching exactly one section of the school
    let secIds;
    const want = typeof flags.sections === "string" ? flags.sections.split(",").map((x) => x.trim()).filter(Boolean) : [];
    if (want.length === 0) refuse("bad-args");
    if (want.length === 1 && want[0] === "all") {
      secIds = (await q(`select distinct "sectionId" sid from timetables where "schoolId" = $1 and "teacherId" = $2 and "sectionId" is not null`, [S, from.id])).map((r) => r.sid);
      const stSecs = await q(`select distinct "sectionId" sid from subject_teachers where "schoolId" = $1 and "teacherId" = $2`, [S, from.id]);
      secIds = [...new Set([...secIds, ...stSecs.map((r) => r.sid)])];
    } else {
      const found = await q(`select id, name from sections where "schoolId" = $1 and (id = any($2::text[]) or name = any($2::text[])) limit 200`, [S, want]);
      secIds = [];
      for (const w of want) {
        const m = found.filter((x) => x.id === w || x.name === w);
        if (m.length === 0) refuse("section-not-found");
        if (m.length > 1) refuse("ambiguous", { count: m.length });
        secIds.push(m[0].id);
      }
    }
    secIds = sorted(new Set(secIds));
    if (secIds.length === 0) refuse("nothing-to-move");
    const tt = (await q(`select id from timetables where "schoolId" = $1 and "teacherId" = $2 and "sectionId" = any($3::text[]) order by id`, [S, from.id, secIds])).map((r) => r.id);
    const st = (await q(`select id from subject_teachers where "schoolId" = $1 and "teacherId" = $2 and "sectionId" = any($3::text[]) order by id`, [S, from.id, secIds])).map((r) => r.id);
    const se = (await q(`select id from live_class_sessions where "schoolId" = $1 and "teacherId" = $2 and "sectionId" = any($3::text[]) and status::text = 'scheduled' and "scheduledStart" > now() and "deletedAt" is null order by id`, [S, from.id, secIds])).map((r) => r.id);
    if (tt.length + st.length === 0) refuse("nothing-to-move");
    // A combined class (same teacher, day, start time, 2+ sections) has ONE room owned by its primary slot:
    // moving only some of its sections would split it, so a person decides.
    if (tt.length) {
      const [sp] = await q(`select count(*)::int n from timetables m join periods pm on pm.id = m."periodId"
        join timetables o on o."schoolId" = m."schoolId" and o."teacherId" = m."teacherId" and o."termId" = m."termId" and o."weekOffset" = m."weekOffset" and o."dayOfWeek" = m."dayOfWeek" and o."sectionId" is not null and o."sectionId" <> m."sectionId"
        join periods po on po.id = o."periodId" and to_char(po."startTime", 'HH24:MI') = to_char(pm."startTime", 'HH24:MI')
        where m.id = any($1::text[]) and o.id <> all($1::text[])`, [tt]);
      if (sp.n > 0) refuse("splits-combined-class", { slots: sp.n });
    }
    const clashes = await clashCount(q, S, to.id, tt, true);
    if (clashes > 0) refuse("clash", { slots: clashes });
    return {
      canon: { from: from.id, to: to.id, timetables: tt, subjectTeachers: st, sessions: se },
      counts: { timetables: tt.length, subjectTeachers: st.length, sessions: se.length },
      facts: { sections: secIds.length, targetHasLogin: !!to.uid },
      backup: [
        { table: "timetables", sql: `select * from timetables where id = any($1::text[]) and "schoolId" = $2`, params: [tt, S] },
        { table: "subject_teachers", sql: `select * from subject_teachers where id = any($1::text[]) and "schoolId" = $2`, params: [st, S] },
        { table: "live_class_sessions", sql: `select * from live_class_sessions where id = any($1::text[]) and "schoolId" = $2`, params: [se, S] },
      ],
      writes: [
        { label: "timetables", expect: tt.length, params: [to.id, S, from.id, tt], sql: `update timetables set "teacherId" = $1, "updatedAt" = now() where "schoolId" = $2 and "teacherId" = $3 and id = any($4::text[])` },
        { label: "subject_teachers", expect: st.length, params: [to.id, S, from.id, st], sql: `update subject_teachers set "teacherId" = $1, "updatedAt" = now() where "schoolId" = $2 and "teacherId" = $3 and id = any($4::text[])` },
        { label: "sessions", expect: se.length, params: [to.id, S, from.id, se], sql: `update live_class_sessions set "teacherId" = $1, "updatedAt" = now() where "schoolId" = $2 and "teacherId" = $3 and id = any($4::text[]) and status::text = 'scheduled'` },
      ],
      post: async (qq) => ((await clashCount(qq, S, to.id, tt, false)) > 0 ? "clash" : null),
    };
  },

  async "set-role"(q, { S, tags, flags }) {
    const role = flags.role;
    if (!["ADMIN", "TEACHER"].includes(role)) refuse("role-not-supported");
    let uid;
    if (tags.who.kind === "teacher") uid = (await single(q, "teachers", tags.who.ids, S, `id, "userId" uid`)).uid;
    else uid = (await single(q, `"User"`, tags.who.ids, S, `id uid`)).uid;
    if (!uid) refuse("no-login");
    const [u] = await q(`select id, role::text role, "isSuspended" susp from "User" where id = $1 and "schoolId" = $2`, [uid, S]);
    if (!u) refuse("not-found");
    if (!["ADMIN", "TEACHER"].includes(u.role)) refuse("role-not-supported");
    if (u.role === role) refuse("already-that-role");
    if (u.susp) refuse("suspended");
    return {
      canon: { user: u.id, from: u.role, to: role },
      counts: { users: 1 }, facts: { from: u.role, to: role },
      backup: [{ table: "User", sql: `select id, username, email, role::text role, "isSuspended", "tokenVersion", "mustChangePassword", "schoolId" from "User" where id = $1 and "schoolId" = $2`, params: [u.id, S] }],
      writes: [{ label: "users", expect: 1, params: [role, u.id, S, u.role],
        sql: `update "User" set role = $1::"UserRole", "tokenVersion" = "tokenVersion" + 1, "updatedAt" = now() where id = $2 and "schoolId" = $3 and role::text = $4 and "isSuspended" = false` }],
    };
  },

  async "first-login"(q, { S, tags }) {
    const t = await single(q, "teachers", tags.who.ids, S, `id, "userId" uid, "employmentStatus" st`);
    if (t.uid) refuse("already-has-login"); // would be a re-issue: check login_attempts first, a person decides
    if (INACTIVE.includes(t.st)) refuse("inactive");
    return {
      canon: { teacher: t.id }, counts: { users: 1, teachers: 1 }, facts: {},
      backup: [{ table: "teachers", sql: `select * from teachers where id = $1 and "schoolId" = $2`, params: [t.id, S] }],
      writes: [], external: { teacherId: t.id },
    };
  },
};

// Overlapping periods for the same teacher that are NOT a combined class (same start time, different section).
// pre: moved slots (still the old teacher's) against the target's own slots, and against each other.
// post: the target's slots (the moved ones now included) against the moved ones.
async function clashCount(q, S, toId, moved, pre) {
  if (moved.length === 0) return 0;
  const rule = `m."termId" = x."termId" and m."dayOfWeek" = x."dayOfWeek" and m."weekOffset" = x."weekOffset" and m."rotationWeek" = x."rotationWeek"
    and pm."startTime" < px."endTime" and px."startTime" < pm."endTime" and not (pm."startTime" = px."startTime" and x."sectionId" is distinct from m."sectionId")`;
  const [a] = await q(`select count(*)::int n from timetables m join periods pm on pm.id = m."periodId"
    join timetables x on x."schoolId" = $1 and x."teacherId" = $2 and x.id <> m.id join periods px on px.id = x."periodId"
    where m.id = any($3::text[]) and ${rule}`, [S, toId, moved]);
  if (!pre) return a.n;
  const [b] = await q(`select count(*)::int n from timetables m join periods pm on pm.id = m."periodId"
    join timetables x on x.id = any($2::text[]) and x.id > m.id join periods px on px.id = x."periodId"
    where m.id = any($2::text[]) and m."schoolId" = $1 and ${rule}`, [S, moved]);
  return a.n + b.n;
}

const NEEDS = {
  "place-student": [["who", ["student"]]],
  "move-classes": [["from", ["teacher"]], ["to", ["teacher"]]],
  "set-role": [["who", ["teacher", "user"]]],
  "first-login": [["who", ["teacher"]]],
};

const liveCount = async (q, S) => (await q(`select count(*)::int n from live_class_sessions where "schoolId" = $1 and status::text = 'live' and not "isPractice" and "deletedAt" is null`, [S]))[0].n;
const rowsQ = (c) => (sql, params) => c.query(sql, params).then((r) => r.rows);

function defaultSpawn(sname, teacherId) {
  const dir = process.env.HOGWARTS_DIR || path.join(os.homedir(), "hogwarts");
  return spawnSync("node", [path.join(HERE, "issue-login.mjs"), sname, teacherId, "apply"], { cwd: dir, encoding: "utf8", timeout: 120000 });
}

function writeBackup(root, sname, verb, caseId, now, data) {
  const dir = path.join(root, sname, "backups");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = path.join(dir, `${verb}-${caseId}-${now.toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(f, JSON.stringify(data, null, 1), { mode: 0o600 });
  return path.basename(f);
}

// run(argv, { connect, now, out, root, spawn }) → exit code. Everything it touches is injectable.
export async function run(argv, deps = {}) {
  const connect = deps.connect || defaultConnect, now = deps.now ? deps.now() : new Date();
  const out = deps.out || ((l) => console.log(l)), root = deps.root || cacheRoot();
  const { pos, flags } = parseFlags(argv.filter((a) => a !== "apply"));
  const APPLY = argv.includes("apply");
  const [sname, verb] = pos;
  const head = { verb };
  const say = (obj, code) => { out(safeLine({ ...obj, probe: undefined })); return code; };
  const no = (code, extra = {}) => say({ ok: false, ...head, refused: code, ...extra }, code === "bad-args" ? 2 : 1);

  if (!sname || !verb) return no("bad-args");
  if (!VERBS.includes(verb)) return no("unknown-verb");
  let cfg;
  try { cfg = loadSchool(sname); } catch { return no("unknown-school"); }
  const caseId = flags.case;
  if (typeof caseId !== "string" || !CASE_RE.test(caseId)) return no("bad-args");
  const tags = {};
  for (const [flag, kinds] of NEEDS[verb]) {
    if (typeof flags[flag] !== "string" || !TAG_RE.test(flags[flag])) return no("bad-args");
    const t = resolveTag(sname, caseId, flags[flag], root);
    if (!t.ok) return no(t.finding);
    if (!kinds.includes(t.kind)) return no("wrong-kind");
    if (t.ids.length === 0) return no("not-found");
    tags[flag] = t;
  }
  const S = cfg.schoolId, ctx = { S, tags, flags, now };

  let rd, wr, phase = "read";
  try {
    if (APPLY) {
      if (!windowOpen(now)) return no("window-closed");
      if (typeof flags.expect !== "string" || !/^[0-9a-f]{16}$/.test(flags.expect)) return no("need-expect");
    }
    rd = await connect({ write: false });
    await rd.query("BEGIN READ ONLY");
    const qr = rowsQ(rd);
    const live = await liveCount(qr, S);
    const plan = await PLANS[verb](qr, ctx);
    const hash = planHash({ v: 1, school: sname, verb, ...plan.canon });
    if (!APPLY) {
      return say({ ok: true, dryRun: true, ...head, case: caseId, counts: plan.counts, ...plan.facts, windowOpen: windowOpen(now), liveClasses: live, hash, next: "apply --expect " + hash }, 0);
    }
    if (live > 0) return no("live-class", { liveClasses: live });
    if (hash !== flags.expect) return no("hash-mismatch");

    const backupAll = async (qq, p) => {
      const rows = {};
      for (const b of p.backup) rows[b.table] = await qq(b.sql, b.params);
      try { return writeBackup(root, sname, verb, caseId, now, { at: now.toISOString(), verb, case: caseId, plan: p.canon, rows }); } catch { refuse("backup-failed"); }
    };

    // first-login: issue-login.mjs owns its own transaction; we only gate, back up and run it.
    if (plan.external) {
      const backup = await backupAll(qr, plan);
      const r = (deps.spawn || defaultSpawn)(sname, plan.external.teacherId);
      return /APPLIED login/.test(r?.stdout || "") && r.status === 0
        ? say({ ok: true, applied: true, ...head, case: caseId, counts: plan.counts, backup, pinStored: "private-pins-folder" }, 0)
        : no("issue-login-failed");
    }

    // The write phase: a second connection, one transaction, everything re-checked inside it.
    await rd.query("ROLLBACK"); await rd.end(); rd = null;
    phase = "write";
    wr = await connect({ write: true });
    await wr.query("BEGIN");
    const qw = rowsQ(wr);
    if ((await liveCount(qw, S)) > 0) { await wr.query("ROLLBACK"); return no("live-class"); }
    const plan2 = await PLANS[verb](qw, ctx);
    if (planHash({ v: 1, school: sname, verb, ...plan2.canon }) !== flags.expect) { await wr.query("ROLLBACK"); return no("hash-mismatch"); }
    const backup = await backupAll(qw, plan2);
    for (const w of plan2.writes) {
      const r = await wr.query(w.sql, w.params);
      if (r.rowCount !== w.expect) { await wr.query("ROLLBACK"); return no("rolled-back", { step: w.label }); }
    }
    const bad = plan2.post ? await plan2.post(qw) : null;
    if (bad) { await wr.query("ROLLBACK"); return no("rolled-back", { step: bad }); }
    await wr.query("COMMIT");
    return say({ ok: true, applied: true, ...head, case: caseId, counts: plan2.counts, backup }, 0);
  } catch (e) {
    if (e instanceof Refuse) { if (wr && phase === "write") { try { await wr.query("ROLLBACK"); } catch {} } return no(e.code, e.extra); }
    if (wr) { try { await wr.query("ROLLBACK"); } catch {} }
    const code = /^[0-9A-Z]{5}$/.test(e?.code || "") ? e.code : undefined;
    return no("db-error", code ? { code } : {});
  } finally {
    for (const c of [rd, wr]) if (c) { try { await c.query("ROLLBACK"); } catch {} try { await c.end(); } catch {} }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run(process.argv.slice(2));
}
