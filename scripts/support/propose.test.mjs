// propose.mjs with a fake picker and a fake probe: no model, no database, invented text only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { propose, fixFile, probeLine } from "./propose.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "propose-"));
let n = 0;
async function go({ playbook, who = "[STUDENT_1]", held, probe = {}, chat = "admin" }) {
  const c = { id: "case-" + ++n, school: "alabidae" }, probes = [], shadow = [];
  const r = await propose("alabidae", c, { text: "سؤال مخترع", chat, sender: "x" }, { root, record: (d) => shadow.push(d), pick: async () => ({ playbook, who, sure: true, keyword: "unknown", held }), probeLine: async (a) => (probes.push(a), probe) });
  const f = fixFile("alabidae", c.id, root);
  return { r, probes, shadow, file: fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null, f };
}

test("a pick alone proposes nothing: the probe must find the cause", async () => {
  const ok = await go({ playbook: "empty-timetable", probe: { ok: true, finding: "no-section" } });
  assert.deepEqual(ok.file, { v: 1, playbook: "empty-timetable", verb: "place-student", args: { who: "[STUDENT_1]" }, finding: "no-section" });
  assert.equal(fs.statSync(ok.f).mode & 0o777, 0o600);
  assert.deepEqual(ok.probes[0].slice(0, 2), ["alabidae", "student-placement"]);
  for (const probe of [{ ok: true, finding: "placed" }, { ok: false, finding: "ambiguous" }, { ok: false, finding: "no-section" }, { ok: false, error: "db-error" }, { ok: true, finding: "constructor" }, {}])
    assert.equal((await go({ playbook: "empty-timetable", probe })).file, null, JSON.stringify(probe));
});

test("held, unknown, no person, or a playbook without a rule: no proposal, and no probe without a person", async () => {
  for (const x of [{ playbook: "unknown", held: "mask: list" }, { playbook: "unknown" }, { playbook: "empty-timetable", who: null }]) { const g = await go({ ...x, probe: { ok: true, finding: "no-section" } }); assert.equal(g.file, null); assert.equal(g.probes.length, 0); assert.equal(g.shadow.length, 1); }
  assert.equal((await go({ playbook: "sign-in", probe: { ok: true, finding: "no-login" } })).file, null);
});

test("make-admin is proposed only from the admin group and only for a teacher", async () => {
  const t = { playbook: "make-admin", who: "[TEACHER_1]" };
  assert.deepEqual((await go({ ...t, probe: { ok: true, finding: "has-classes", role: "TEACHER" } })).file.args, { who: "[TEACHER_1]", role: "ADMIN" });
  assert.equal((await go({ ...t, chat: "teachers", probe: { ok: true, finding: "has-classes", role: "TEACHER" } })).file, null);
  assert.equal((await go({ ...t, probe: { ok: true, finding: "has-classes", role: "ADMIN" } })).file, null);
});

test("an older proposal is removed when the new answer proposes nothing; probeLine reads the one line", async () => {
  const f = fixFile("alabidae", "case-old", root); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, "{}");
  await propose("alabidae", { id: "case-old" }, { text: "x", chat: "admin" }, { root, record: () => {}, pick: async () => ({ playbook: "unknown", who: null }) });
  assert.equal(fs.existsSync(f), false);
  assert.deepEqual(await probeLine([], async (_a, d) => d.out('{"ok":true,"finding":"placed"}')), { ok: true, finding: "placed" });
  assert.equal((await probeLine([], async () => {})).ok, false);
});
