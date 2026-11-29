// example-move-classes-1125.mjs — the 2026-11-25 «move a class set to another teacher» recipe, parametrised.
//   node example-move-classes-1125.mjs <school> --from <teacherId> --to <teacherId> --sections <id,id> \
//        [--session <liveClassSessionId>] [--expect <timetables>/<subjectTeachers>/<sessions>] [apply]
// Dry run by default: takes the backup, prints the counts. "apply" (Abdout's word) additionally requires
// --expect to equal the dry-run counts (the original hard-coded 9/2/1) and the target to exist in the school.
// Moves timetables + subject_teachers for those sections, and the named session if it is still 'scheduled'.
// One transaction; any count mismatch rolls back. Backup: ~/.cache/support/<school>/backups/ (outside the repo).
// Run order: backup → counts → (apply) update → verify. Creating the target's login is issue-login.mjs, separately.
import fs from "node:fs";
import path from "node:path";
import { school, dbUrl, hogwartsRequire, privateDir } from "./lib.mjs";

const a = process.argv.slice(2), sname = a[0];
const opt = (k) => { const i = a.indexOf("--" + k); return i < 0 ? undefined : a[i + 1]; };
const APPLY = a.includes("apply");
const F = opt("from"), T = opt("to"), SECS = (opt("sections") || "").split(",").filter(Boolean), SESSION = opt("session"), EXPECT = opt("expect");
if (!sname || !F || !T || !SECS.length) { console.log("usage: example-move-classes-1125.mjs <school> --from <id> --to <id> --sections a,b [--session id] [--expect N/M/K] [apply]"); process.exit(2); }
const S = school(sname).schoolId, pg = hogwartsRequire()("pg");
const c = new pg.Client({ connectionString: dbUrl({ write: APPLY }) }); await c.connect();
const q = (s, p) => c.query(s, p).then((r) => r.rows);
const target = await q(`select * from teachers where id=$1 and "schoolId"=$2`, [T, S]);
if (target.length !== 1) { console.log("target teacher not in this school — stop"); process.exit(1); }
const backup = {
  teacher: target,
  timetables: await q(`select * from timetables where "schoolId"=$1 and "teacherId"=$2 and "sectionId" = any($3)`, [S, F, SECS]),
  subjectTeachers: await q(`select * from subject_teachers where "teacherId"=$1 and "sectionId" = any($2)`, [F, SECS]),
  session: SESSION ? await q(`select * from live_class_sessions where id=$1 and "schoolId"=$2`, [SESSION, S]) : [],
};
const counts = [backup.timetables.length, backup.subjectTeachers.length, backup.session.length].join("/");
console.log("timetables/subject_teachers/sessions =", counts);
const bf = path.join(privateDir(sname, "backups"), "move-classes-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json");
fs.writeFileSync(bf, JSON.stringify(backup, null, 1), { mode: 0o600 });
console.log("backup:", bf);
if (!APPLY) { console.log("dry run ok"); await c.end(); process.exit(0); }
if (EXPECT !== counts) { console.log("apply needs --expect " + counts + " (got " + EXPECT + ") — stop"); process.exit(1); }
await c.query("begin");
try {
  const tt = await c.query(`update timetables set "teacherId"=$1, "updatedAt"=now() where "schoolId"=$2 and "teacherId"=$3 and "sectionId" = any($4)`, [T, S, F, SECS]);
  const st = await c.query(`update subject_teachers set "teacherId"=$1, "updatedAt"=now() where "teacherId"=$2 and "sectionId" = any($3)`, [T, F, SECS]);
  const se = SESSION ? await c.query(`update live_class_sessions set "teacherId"=$1, "updatedAt"=now() where id=$2 and "schoolId"=$3 and status='scheduled'`, [T, SESSION, S]) : { rowCount: 0 };
  const got = [tt.rowCount, st.rowCount, se.rowCount].join("/");
  if (got !== counts) throw new Error("counts " + got + " != " + counts);
  await c.query("commit");
  console.log("APPLIED", got);
} catch (e) { await c.query("rollback"); console.log("ROLLED BACK", e.message); process.exit(1); }
await c.end();
