import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { judged, runInbox, schoolOf } from "./inbox.mjs";
import { rawFile } from "./lib.mjs";

const SID = JSON.parse(fs.readFileSync(new URL("./schools/alabidae.json", import.meta.url), "utf8")).schoolId;
const item = (o = {}) => ({ id: "in1", schoolId: SID, schoolDomain: "alabidae.balqalam.com", door: "chatbot", senderRole: "TEACHER", lang: "ar", text: "ما قادر ادخل بكلمة السر", attachments: [], status: "new", caseId: null, issueNumber: null, sourceRef: null, createdAt: "2026-12-05T10:00:00.000Z", updatedAt: "2026-12-05T10:00:00.000Z", ...o });
const okScrub = (_s, texts) => ({ ok: true, results: texts.map(() => ({ ok: true, hits: [] })) });
const blockScrub = (_s, texts) => ({ ok: false, results: texts.map(() => ({ ok: false, hits: [{ kind: "name" }] })) });
function setup(items) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inbox-"));
  fs.writeFileSync(path.join(dir, "cases-meta.json"), JSON.stringify({ "x-1": { note: "keep" } }));
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET", body: init.body, auth: init.headers?.Authorization });
    return { ok: true, status: 200, json: async () => (init.method === "PATCH" ? { ok: true } : { items, cursor: "CUR1" }) };
  };
  return { dir, calls, fetch };
}
const run = (s, o = {}) => runInbox({ fetch: s.fetch, scrub: okScrub, stateDir: s.dir, token: "tok", base: "https://x.test", now: () => new Date("2026-12-05T11:00:00.000Z"), cacheRoot: path.join(s.dir, "cache"), ...o });
const read = (s, f) => JSON.parse(fs.readFileSync(path.join(s.dir, f), "utf8"));

test("new item becomes a case with door, senderRole, inboxId; patched read; cursor kept beside other meta", async () => {
  const s = setup([item()]);
  await run(s);
  const [c] = read(s, "cases.json").cases;
  assert.match(c.id, /^alabidae-\d{8}-001$/);
  assert.equal(c.school, "alabidae"); assert.equal(c.door, "chatbot"); assert.equal(c.senderRole, "TEACHER"); assert.equal(c.inboxId, "in1");
  assert.equal(c.stage, "ingest"); assert.equal(c.topic, "login"); assert.match(c.title, /^\[login\] /);
  assert.equal(new Date(c.slaDueAt) - new Date(c.openedAt), 30 * 60000);
  const patch = s.calls.find((x) => x.method === "PATCH");
  assert.deepEqual(JSON.parse(patch.body), { id: "in1", status: "read", caseId: c.id });
  assert.equal(patch.auth, "Bearer tok");
  const meta = read(s, "cases-meta.json");
  assert.equal(meta.inboxCursor, "CUR1"); assert.equal(meta["x-1"].note, "keep");
});

test("repeat run: no duplicate; status change touches only updatedAt", async () => {
  const s = setup([item()]);
  await run(s);
  const before = read(s, "cases.json").cases[0];
  const s2 = { ...s, calls: [], fetch: setup([item({ status: "done" })]).fetch };
  const later = () => new Date("2026-12-05T12:00:00.000Z");
  await run(s2, { now: later });
  const { cases } = read(s, "cases.json");
  assert.equal(cases.length, 1);
  assert.deepEqual({ ...cases[0], updatedAt: 0 }, { ...before, updatedAt: 0 });
  assert.equal(cases[0].updatedAt, "2026-12-05T12:00:00.000Z");
});

test("scrub-blocked item: redacted title, no text stored, still patched read", async () => {
  const s = setup([item({ text: "اسم الطالب محمد 0912345678" })]);
  await run(s, { scrub: blockScrub });
  const [c] = read(s, "cases.json").cases;
  assert.equal(c.title, "[blocked by scrub]");
  assert.ok(!JSON.stringify(read(s, "cases.json")).includes("0912345678"));
  assert.equal(s.calls.filter((x) => x.method === "PATCH").length, 1);
});

test("dry-run: no file writes, no PATCH", async () => {
  const s = setup([item()]);
  await run(s, { dryRun: true });
  assert.ok(!fs.existsSync(path.join(s.dir, "cases.json")));
  assert.equal(s.calls.filter((x) => x.method === "PATCH").length, 0);
  assert.equal(read(s, "cases-meta.json").inboxCursor, undefined);
});

test("unknown school is still ingested; --school filters", async () => {
  assert.equal(schoolOf({ schoolDomain: "demo.balqalam.com" }), "demo.balqalam.com");
  assert.equal(schoolOf({}), "unknown");
  const s = setup([item(), item({ id: "in2", schoolId: "zzz", schoolDomain: "demo.balqalam.com" })]);
  await run(s, { school: "alabidae" });
  assert.equal(read(s, "cases.json").cases.length, 1);
  const s2 = setup([item({ id: "in2", schoolId: "zzz", schoolDomain: "demo.balqalam.com" })]);
  await run(s2);
  assert.equal(read(s2, "cases.json").cases[0].school, "demo.balqalam.com");
});

test("creates the private raw case file (0600) at the path rawFile gives: unscrubbed text, scrubbed text, door, ids", async () => {
  const s = setup([item({ sourceRef: "ref-1", issueNumber: 7 })]);
  await run(s);
  const [c] = read(s, "cases.json").cases;
  const f = rawFile("alabidae", c.id, path.join(s.dir, "cache"));
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  const raw = JSON.parse(fs.readFileSync(f, "utf8"));
  assert.equal(raw.text, "ما قادر ادخل بكلمة السر"); assert.equal(raw.scrubbedText, "ما قادر ادخل بكلمة السر");
  assert.equal(raw.chat, "door:chatbot"); assert.equal(raw.door, "chatbot"); assert.equal(raw.senderRole, "TEACHER"); assert.equal(raw.lang, "ar");
  assert.equal(raw.inboxId, "in1"); assert.equal(raw.sourceRef, "ref-1"); assert.equal(raw.issueNumber, 7);
  assert.ok(!JSON.stringify(read(s, "cases.json")).includes("ما قادر ادخل بكلمة السر".repeat(2)));
});

test("blocked text: raw file keeps the text on this Mac, scrubbedText null; dry-run writes no raw file", async () => {
  const s = setup([item({ text: "اسم الطالب محمد" })]);
  await run(s, { scrub: blockScrub });
  const [c] = read(s, "cases.json").cases;
  const raw = JSON.parse(fs.readFileSync(rawFile("alabidae", c.id, path.join(s.dir, "cache")), "utf8"));
  assert.equal(raw.text, "اسم الطالب محمد"); assert.equal(raw.scrubbedText, null);
  const s2 = setup([item()]);
  await run(s2, { dryRun: true });
  assert.ok(!fs.existsSync(path.join(s2.dir, "cache")));
});

test("a report waits for the judge: no second decision, and support still reaches the desk", async () => {
  const at = "2026-12-05T10:30:00.000Z";
  const s = setup([item({ door: "report", issueNumber: 7, updatedAt: at })]);
  const open = (...l) => () => ({ state: "OPEN", labels: l.map((name) => ({ name })) });
  await run(s, { issueOf: open("report") });
  assert.equal(read(s, "cases.json").cases.length, 0);
  assert.deepEqual(read(s, "cases-meta.json").inboxWaiting, { in1: at });
  assert.ok(!JSON.stringify(read(s, "cases-meta.json")).includes("كلمة السر"), "its text is not kept");
  assert.equal(s.calls.filter((c) => c.method === "PATCH").length, 0);
  // judged support: the next read starts before it, and it becomes a case
  fs.writeFileSync(path.join(s.dir, "cases-meta.json"), JSON.stringify({ inboxCursor: "2026-12-05T10:50:00.000Z", inboxWaiting: { in1: at } }));
  await run(s, { issueOf: open("report", "support") });
  assert.equal(new URL(s.calls.filter((c) => c.method === "GET").pop().url).searchParams.get("since"), "2026-12-05T10:29:59.999Z");
  assert.equal(read(s, "cases.json").cases.length, 1);
  assert.deepEqual(read(s, "cases-meta.json").inboxWaiting, {});
});

test("taken, held and closed reports are not the desk's; a silent GitHub means ask again", () => {
  const i = (state, ...l) => ({ state, labels: l.map((name) => ({ name })) });
  assert.equal(judged(i("OPEN", "accepted")), "other");
  assert.equal(judged(i("OPEN", "needs-human")), "other");
  assert.equal(judged(i("CLOSED", "report")), "other");
  assert.equal(judged(i("OPEN", "needs-human", "support")), "support");
  assert.equal(judged(null), "waiting");
});
