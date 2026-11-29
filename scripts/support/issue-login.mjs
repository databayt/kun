// issue-login.mjs <school> <teacherId> [apply] — give a school TEACHER row with NO login its first login,
// exactly like the platform's «إنشاء بيانات الدخول»: next 6-digit code, 4-digit PIN, mustChangePassword.
// Dry run by default; writes only with the literal word "apply" (after Abdout typed "apply").
// NEVER use it on someone who already has a userId (that is a re-issue — check login_attempts first).
// The PIN goes to ~/.cache/support/<school>/pins/ (mode 0600) — never printed, never in the repo.
// DB URL: SUPPORT_DATABASE_URL or Keychain cf-hogwarts-DATABASE_URL. pg + bcryptjs resolve from ~/hogwarts.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { school, dbUrl, hogwartsRequire, privateDir } from "./lib.mjs";

const [sname, T, mode] = process.argv.slice(2);
if (!sname || !T) { console.log("usage: issue-login.mjs <school> <teacherId> [apply]"); process.exit(2); }
const cfg = school(sname), S = cfg.schoolId, prefix = cfg.loginPrefix || "26";
const req = hogwartsRequire(), pg = req("pg"), bcrypt = req("bcryptjs");
const c = new pg.Client({ connectionString: dbUrl({ write: mode === "apply" }) }); await c.connect();
const [t] = (await c.query(`select id,"givenName",surname,"emailAddress","userId" from teachers where id=$1 and "schoolId"=$2`, [T, S])).rows;
if (!t) { console.log("no such teacher in", sname); process.exit(1); }
if (t.userId) { console.log("STOP: already has a login (userId " + t.userId + ") — this would be a re-issue"); process.exit(1); }
console.log("teacher:", t.givenName, t.surname ?? "", t.emailAddress ?? "(no email)");
if (mode !== "apply") { console.log("dry run ok — rerun with: apply"); await c.end(); process.exit(0); }
let pin;
for (;;) { pin = String(crypto.randomInt(1000, 10000)); if (new Set(pin).size < 3 || "0123456789".includes(pin) || "9876543210".includes(pin)) continue; break; }
const hashed = await bcrypt.hash(pin, 10), uid = "c" + crypto.randomBytes(16).toString("hex").slice(0, 24);
await c.query("begin");
try {
  await c.query("select pg_advisory_xact_lock(hashtext($1))::text", ["login-code:" + S]);
  const [l] = (await c.query(`select username from "User" where "schoolId"=$1 and username ~ $2 order by username desc limit 1`, [S, "^" + prefix + "[0-9]{" + (6 - prefix.length) + "}$"])).rows;
  const username = prefix + String(parseInt(l.username.slice(prefix.length)) + 1).padStart(6 - prefix.length, "0");
  const em = t.emailAddress && !(await c.query(`select 1 from "User" where lower(email)=lower($1)`, [t.emailAddress])).rowCount ? t.emailAddress.toLowerCase() : null;
  await c.query(`insert into "User"(id,username,email,"emailVerified",password,role,"schoolId","mustChangePassword","isTwoFactorEnabled","isSuspended","tokenVersion","createdAt","updatedAt") values ($1,$2,$3,now(),$4,'TEACHER',$5,true,false,false,0,now(),now())`, [uid, username, em, hashed, S]);
  await c.query(`update teachers set "userId"=$1,"updatedAt"=now() where id=$2`, [uid, T]);
  await c.query("commit");
  const f = path.join(privateDir(sname, "pins"), "pin-" + username + ".txt");
  fs.writeFileSync(f, pin + "\n", { mode: 0o600 });
  console.log("APPLIED login", username, "— PIN in", f);
} catch (e) { await c.query("rollback"); console.log("ROLLED BACK", e.message); process.exit(1); }
await c.end();
