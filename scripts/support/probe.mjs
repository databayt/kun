// probe.mjs <school> <probe> --case <caseId> [--who "[STUDENT_1]"]
// Read-only checks for the support playbooks. One fixed, parameterised query set per probe, run inside
// BEGIN READ ONLY and always filtered by schoolId. The person is a TAG: it is looked up on this Mac in
// <cacheRoot>/<school>/masks/<caseId>.json (written by mask.mjs) and never leaves it. The answer is ONE
// JSON line with tags, counts and a `finding` word from a fixed list — never a name, phone, login code,
// email or raw id. Playbooks (.claude/skills/school-support/playbooks/*.md) refer to these exact words.
//
// Mask file contract (v1):
//   {"v":1,"school":"<school>","caseId":"<id>","tags":{"[STUDENT_1]":{"kind":"student|teacher|user","value":"<text>","ids":["<candidate ids>"]}}}
// `ids` are students.id / teachers.id / "User".id of the candidates; `value` (the text) is never read here.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { school as loadSchool, dbUrl, hogwartsRequire, cacheRoot } from "./lib.mjs";

export const PROBES = ["student-placement", "teacher-classes", "sign-in", "shared-rooms", "class-session", "device"];
// Answers any probe can give before it looks at data.
export const GENERIC = ["not-found", "ambiguous", "no-mask", "unknown-tag", "wrong-kind"];
export const FINDINGS = {
  "student-placement": ["no-grade", "no-section", "section-wrong-grade", "section-empty", "placed"],
  "teacher-classes": ["inactive", "no-login", "no-classes", "has-classes"],
  "sign-in": ["no-login", "suspended", "locked-15min", "works-recently", "signed-in-before", "failing", "no-attempts"],
  "shared-rooms": ["clash", "shared-by-design", "none"],
  "class-session": ["no-recent-class", "class-live", "not-started", "cancelled", "failed", "recording-off", "recorded", "recording-pending", "recording-missing"],
  device: ["never-seen", "android-no-app", "app-used", "web-only"],
};
const KINDS = {
  "student-placement": ["student"],
  "teacher-classes": ["teacher"],
  "shared-rooms": ["teacher"],
  "class-session": ["student", "teacher"],
  "sign-in": ["student", "teacher", "user"],
  device: ["student", "teacher", "user"],
};
export const TAG_RE = /^\[[A-Z][A-Z0-9_]{0,30}\]$/;
export const CASE_RE = /^[\w-]{1,80}$/;
const DAY = 86400e3;

// ── shared by fix.mjs ─────────────────────────────────────────────────────────────────────────────
export function parseFlags(argv) {
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) { flags[a.slice(2)] = argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") ? argv[++i] : true; }
    else pos.push(a);
  }
  return { pos, flags };
}

export async function defaultConnect({ write = false } = {}) {
  const pg = hogwartsRequire()("pg");
  const c = new pg.Client({ connectionString: dbUrl({ write }) });
  await c.connect();
  return c;
}

// The tag → {kind, ids} lookup. Never returns the mask's `value`.
export function resolveTag(schoolName, caseId, tag, root = cacheRoot()) {
  if (!CASE_RE.test(caseId || "")) return { ok: false, finding: "no-mask" };
  let m;
  try { m = JSON.parse(fs.readFileSync(path.join(root, schoolName, "masks", caseId + ".json"), "utf8")); } catch { return { ok: false, finding: "no-mask" }; }
  if (!m || m.v !== 1 || m.school !== schoolName || m.caseId !== caseId || typeof m.tags !== "object" || !m.tags) return { ok: false, finding: "no-mask" };
  const t = Object.hasOwn(m.tags, tag) ? m.tags[tag] : null;
  if (!t || !Array.isArray(t.ids)) return { ok: false, finding: "unknown-tag" };
  const ids = [...new Set(t.ids.filter((x) => typeof x === "string" && /^[\w-]{1,64}$/.test(x)))];
  return { ok: true, kind: String(t.kind || ""), ids };
}

// Last line of defence: an answer that looks like it carries an email, a long number or an id never leaves.
// (The caller's own words — case key, plan hash, backup file name — are not checked: they are not from the database.)
const OWN_KEYS = new Set(["hash", "next", "case", "backup"]);
export function safeLine(obj) {
  const vals = [];
  const walk = (v) => { if (v && typeof v === "object") Object.values(v).forEach(walk); else vals.push(String(v)); };
  walk(Object.fromEntries(Object.entries(obj).filter(([k]) => !OWN_KEYS.has(k))));
  if (vals.some((x) => /@|\d{6,}|[A-Za-z0-9]{22,}|[\u0660-\u0669\u06f0-\u06f9]{4,}/.test(x))) return JSON.stringify({ ok: false, probe: obj.probe, verb: obj.verb, error: "unsafe-output" });
  return JSON.stringify(obj);
}

// ── the probes ────────────────────────────────────────────────────────────────────────────────────
// Each gets (q, ctx) → { fields..., finding }, or { finding: "not-found" | "ambiguous", count }.
const rowsQ = (c) => (sql, params) => c.query(sql, params).then((r) => r.rows);

// People of a kind among the candidate ids, inside the school.
async function people(q, kind, ids, S) {
  if (kind === "student") return q(`select s.id, s."userId" uid, s.email semail from students s where s.id = any($1::text[]) and s."schoolId" = $2 limit 6`, [ids, S]);
  if (kind === "teacher") return q(`select t.id, t."userId" uid, t."emailAddress" semail from teachers t where t.id = any($1::text[]) and t."schoolId" = $2 limit 6`, [ids, S]);
  return q(`select u.id, u.id uid, null::text semail from "User" u where u.id = any($1::text[]) and u."schoolId" = $2 limit 6`, [ids, S]);
}
async function one(q, kind, ids, S) {
  const rows = await people(q, kind, ids, S);
  if (rows.length === 0) return { miss: { finding: "not-found" } };
  if (rows.length > 1) return { miss: { finding: "ambiguous", count: rows.length } };
  return { row: rows[0] };
}

const IMPL = {
  async "student-placement"(q, { ids, S }) {
    const r = await one(q, "student", ids, S);
    if (r.miss) return r.miss;
    const [s] = await q(`select s."academicGradeId" gid, g.name grade, s."sectionId" sid, sec.name section, sec."gradeId" secgrade
      from students s left join academic_grades g on g.id = s."academicGradeId" left join sections sec on sec.id = s."sectionId"
      where s.id = $1 and s."schoolId" = $2`, [r.row.id, S]);
    const out = { grade: s?.grade ?? null, section: s?.section ?? null, sectionsInGrade: 0, slotsInSection: null };
    if (!s?.gid) return { ...out, finding: "no-grade" };
    const [c] = await q(`select count(*)::int n from sections where "gradeId" = $1 and "schoolId" = $2`, [s.gid, S]);
    out.sectionsInGrade = c.n;
    if (!s.sid) return { ...out, finding: "no-section" };
    if (s.secgrade !== s.gid) return { ...out, finding: "section-wrong-grade" };
    const [t] = await q(`select count(*)::int n from timetables where "sectionId" = $1 and "schoolId" = $2`, [s.sid, S]);
    out.slotsInSection = t.n;
    return { ...out, finding: t.n === 0 ? "section-empty" : "placed" };
  },

  async "teacher-classes"(q, { ids, S }) {
    const r = await one(q, "teacher", ids, S);
    if (r.miss) return r.miss;
    const [t] = await q(`select t."userId" uid, t."employmentStatus" st, u.role::text role,
      (select count(*)::int from timetables x where x."teacherId" = t.id and x."schoolId" = $2 and x."weekOffset" = 0) slots,
      (select count(distinct x."sectionId")::int from timetables x where x."teacherId" = t.id and x."schoolId" = $2 and x."weekOffset" = 0) sections,
      (select count(*)::int from subject_teachers x where x."teacherId" = t.id and x."schoolId" = $2) assigned
      from teachers t left join "User" u on u.id = t."userId" where t.id = $1 and t."schoolId" = $2`, [r.row.id, S]);
    const [rooms] = await q(`select count(*)::int n from live_class_sessions where "schoolId" = $1 and "teacherId" = $2 and status::text = 'scheduled' and "scheduledStart" > now() and "deletedAt" is null`, [S, r.row.id]);
    const out = { role: t.role ?? null, status: t.st, slots: t.slots, sections: t.sections, assigned: t.assigned, upcomingRooms: rooms.n };
    if (["TERMINATED", "RETIRED"].includes(t.st)) return { ...out, finding: "inactive" };
    if (!t.uid) return { ...out, finding: "no-login" };
    return { ...out, finding: t.slots + t.assigned === 0 ? "no-classes" : "has-classes" };
  },

  async "sign-in"(q, { kind, ids, S, now }) {
    const r = await one(q, kind, ids, S);
    if (r.miss) return r.miss;
    if (!r.row.uid) return { finding: "no-login", okCount: 0, failCount: 0 };
    const [u] = await q(`select username, email, "isSuspended" susp, "mustChangePassword" must from "User" where id = $1 and "schoolId" = $2`, [r.row.uid, S]);
    if (!u) return { finding: "no-login", okCount: 0, failCount: 0 };
    // What was typed is the login code, the email, or (app) the student's own email; the column keeps the
    // spelling typed, so compare lower-cased (the (schoolId, timestamp) index still serves it).
    const typed = [...new Set([u.username, u.email, r.row.semail].filter(Boolean).map((x) => String(x).trim().toLowerCase()))];
    const since = new Date(now.getTime() - 14 * DAY);
    const att = typed.length
      ? await q(`select success, "timestamp" ts, client from login_attempts where lower(email) = any($1::text[]) and "timestamp" > $2 and ("schoolId" = $3 or "schoolId" is null) order by "timestamp" desc limit 60`, [typed, since, S])
      : [];
    const lastOk = att.find((a) => a.success);
    const sinceOk = att.filter((a) => !a.success && (!lastOk || a.ts > lastOk.ts));
    const recent = sinceOk.filter((a) => now - new Date(a.ts) < 15 * 60e3).length;
    const hoursSinceLastOk = lastOk ? Math.floor((now - new Date(lastOk.ts)) / 3600e3) : null;
    const out = {
      okCount: att.filter((a) => a.success).length, failCount: att.filter((a) => !a.success).length,
      hoursSinceLastOk, failuresSinceLastOk: sinceOk.length, lastClient: att[0]?.client ?? null, mustChangePassword: !!u.must,
    };
    let finding;
    if (u.susp) finding = "suspended";
    else if (recent >= 5) finding = "locked-15min";
    else if (hoursSinceLastOk !== null && hoursSinceLastOk < 7 * 24) finding = "works-recently";
    else if (out.failCount > 0) finding = "failing";
    else if (out.okCount > 0) finding = "signed-in-before"; // a success 7–14 days ago, no failures: still a working login
    else finding = "no-attempts";
    return { ...out, finding };
  },

  async "shared-rooms"(q, { ids, S }) {
    const r = await one(q, "teacher", ids, S);
    if (r.miss) return r.miss;
    // A combined class (live/combined.ts): same term, week, day, teacher and period START time, 2+ sections.
    const shared = await q(`select t."dayOfWeek" d, to_char(p."startTime", 'HH24:MI') st, count(distinct t."sectionId")::int n
      from timetables t join periods p on p.id = t."periodId"
      where t."schoolId" = $1 and t."teacherId" = $2 and t."weekOffset" = 0 and t."sectionId" is not null and not p."isBreak"
      group by t."termId", t."dayOfWeek", to_char(p."startTime", 'HH24:MI') having count(distinct t."sectionId") > 1 limit 20`, [S, r.row.id]);
    // A real clash: the same teacher in two overlapping periods that do NOT start together.
    const [cl] = await q(`select count(*)::int n from timetables a join periods pa on pa.id = a."periodId"
      join timetables b on b."teacherId" = a."teacherId" and b."dayOfWeek" = a."dayOfWeek" and b."termId" = a."termId" and b."weekOffset" = a."weekOffset" and b."rotationWeek" = a."rotationWeek" and b.id > a.id
      join periods pb on pb.id = b."periodId"
      where a."schoolId" = $1 and a."teacherId" = $2 and not pa."isBreak" and pa."startTime" < pb."endTime" and pb."startTime" < pa."endTime" and pa."startTime" <> pb."startTime"`, [S, r.row.id]);
    const out = { sharedSlots: shared.length, maxSectionsInRoom: shared.reduce((m, x) => Math.max(m, x.n), 0), overlapSlots: cl.n };
    return { ...out, finding: cl.n > 0 ? "clash" : shared.length > 0 ? "shared-by-design" : "none" };
  },

  async "class-session"(q, { kind, ids, S, now }) {
    const r = await one(q, kind, ids, S);
    if (r.miss) return r.miss;
    let col = `c."teacherId"`, key = r.row.id;
    if (kind === "student") {
      const [s] = await q(`select "sectionId" sid from students where id = $1 and "schoolId" = $2`, [r.row.id, S]);
      if (!s?.sid) return { finding: "no-recent-class", sectionKnown: false };
      col = `c."sectionId"`; key = s.sid;
    }
    const [c] = await q(`select c.status::text status, c."recordingEnabled" rec, c."scheduledStart" start_at, c."actualEnd" end_at,
      (select count(*)::int from live_class_recordings r where r."sessionId" = c.id and r."deletedAt" is null) recs,
      (select count(*)::int from live_class_participants p where p."sessionId" = c.id and p."joinedAt" is not null) joined,
      (select "liveClassRecordingDefault" from schools where id = $1) school_default,
      (select s2."conferenceRecordingOptOut" from sections s2 where s2.id = c."sectionId") section_opt_out
      from live_class_sessions c where c."schoolId" = $1 and c."deletedAt" is null and not c."isPractice" and ${col} = $2
      and c."scheduledStart" > $3 and c."scheduledStart" < $4 order by c."scheduledStart" desc limit 1`, [S, key, new Date(now.getTime() - 3 * DAY), new Date(now.getTime() + 15 * 60e3)]);
    if (!c) return { finding: "no-recent-class" };
    const hoursSinceStart = Math.floor((now - new Date(c.start_at)) / 3600e3);
    const out = { status: c.status, recordingEnabled: !!c.rec, recordings: c.recs, joined: c.joined, schoolRecordingDefault: c.school_default, sectionOptOut: c.section_opt_out, hoursSinceStart };
    let finding;
    if (c.status === "live") finding = "class-live";
    else if (c.status === "cancelled") finding = "cancelled";
    else if (c.status === "failed") finding = "failed";
    else if (c.status === "scheduled") finding = "not-started";
    else if (!c.rec) finding = "recording-off";
    else if (c.recs > 0) finding = "recorded";
    else finding = hoursSinceStart < 6 ? "recording-pending" : "recording-missing";
    return { ...out, finding };
  },

  async device(q, { kind, ids, S, now }) {
    const r = await one(q, kind, ids, S);
    if (r.miss) return r.miss;
    if (!r.row.uid) return { finding: "never-seen" };
    const [a] = await q(`select "lastSeenAt" seen, "lastClient" client, "lastPlatform" platform, "lastAppVersion" ver, "lastAppAt" app_at, "lastAndroidWebAt" aweb
      from user_activity where "userId" = $1 and ("schoolId" = $2 or "schoolId" is null) limit 1`, [r.row.uid, S]);
    if (!a) return { finding: "never-seen" };
    const out = { lastClient: a.client, lastPlatform: a.platform, lastAppVersion: a.ver, appEverUsed: !!a.app_at, daysSinceSeen: Math.floor((now - new Date(a.seen)) / DAY) };
    if (!a.app_at && (a.platform === "android" || a.aweb)) return { ...out, finding: "android-no-app" };
    return { ...out, finding: a.app_at ? "app-used" : "web-only" };
  },
};

// ── the runner ────────────────────────────────────────────────────────────────────────────────────
// run(argv, { connect, now, out, root }) — injectable for tests. Returns the exit code.
export async function run(argv, deps = {}) {
  const connect = deps.connect || defaultConnect, now = deps.now ? deps.now() : new Date();
  const out = deps.out || ((l) => console.log(l)), root = deps.root || cacheRoot();
  const { pos, flags } = parseFlags(argv);
  const [sname, probe] = pos;
  const say = (obj, code) => { out(safeLine(obj)); return code; };
  if (!sname || !probe) return say({ ok: false, error: "usage: probe.mjs <school> <probe> --case <caseId> [--who \"[TAG]\"]" }, 2);
  if (!PROBES.includes(probe)) return say({ ok: false, error: "unknown-probe", probes: PROBES }, 2);
  let cfg;
  try { cfg = loadSchool(sname); } catch { return say({ ok: false, probe, error: "unknown-school" }, 2); }
  const caseId = flags.case, who = flags.who;
  if (typeof caseId !== "string" || !CASE_RE.test(caseId)) return say({ ok: false, probe, error: "bad-case" }, 2);
  if (typeof who !== "string" || !TAG_RE.test(who)) return say({ ok: false, probe, error: "bad-who" }, 2);

  const head = { probe, who };
  const t = resolveTag(sname, caseId, who, root);
  if (!t.ok) return say({ ok: false, ...head, finding: t.finding }, 1);
  if (!KINDS[probe].includes(t.kind)) return say({ ok: false, ...head, finding: "wrong-kind" }, 1);
  if (t.ids.length === 0) return say({ ok: false, ...head, finding: "not-found" }, 1);

  let client;
  try {
    client = await connect({ write: false });
    await client.query("BEGIN READ ONLY");
    const res = await IMPL[probe](rowsQ(client), { kind: t.kind, ids: t.ids, S: cfg.schoolId, now });
    const miss = res.finding === "not-found" || res.finding === "ambiguous";
    return say({ ok: !miss, ...head, ...res }, miss ? 1 : 0);
  } catch (e) {
    const code = /^[0-9A-Z]{5}$/.test(e?.code || "") ? e.code : undefined;
    return say({ ok: false, ...head, error: "db-error", ...(code ? { code } : {}) }, 1);
  } finally {
    if (client) { try { await client.query("ROLLBACK"); } catch {} try { await client.end(); } catch {} }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run(process.argv.slice(2));
}
