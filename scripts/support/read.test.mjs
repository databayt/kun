import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runRead, MAX_BYTES, MAX_TRIES } from "./read.mjs";
import { runInbox } from "./inbox.mjs";

const SID = JSON.parse(fs.readFileSync(new URL("./schools/alabidae.json", import.meta.url), "utf8")).schoolId;
const okScrub = (_s, t) => ({ ok: true, results: t.map(() => ({ ok: true, hits: [] })) });
const AT = { audio: { kind: "audio", key: "k/a", mime: "audio/ogg", size: 4 }, image: { kind: "image", key: "k/i", mime: "image/png", size: 4 } };

function setup(atts, { urls = true, caseExtra = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "read-"));
  const stateDir = path.join(root, "state"), cacheRoot = path.join(root, "cache");
  const id = "alabidae-20261205-001", mdir = path.join(cacheRoot, "alabidae", "media", id);
  fs.mkdirSync(mdir, { recursive: true }); fs.mkdirSync(stateDir);
  fs.writeFileSync(path.join(mdir, "attachments.json"), JSON.stringify({ inboxId: "in1", createdAt: "2026-12-05T10:00:00.000Z", lang: "ar", attachments: atts }));
  fs.writeFileSync(path.join(stateDir, "cases.json"), JSON.stringify({ cases: [{ id, school: "alabidae", inboxId: "in1", openedAt: "2026-12-05T10:00:00.000Z", media: { image: 0, video: 0, audio: 0, file: 0 }, readAt: null, ...caseExtra }] }));
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    if (url.includes("/api/support/inbox")) return { ok: true, status: 200, json: async () => ({ items: [{ id: "in1", attachments: atts.map((a) => ({ ...a, url: urls ? "https://s3.test/" + a.key : "" })) }, { id: "other", attachments: [] }] }) };
    return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer };
  };
  const execs = [];
  const exec = (cmd, args) => {
    execs.push([cmd, ...args]);
    if (cmd === "mlx_whisper") fs.writeFileSync(path.join(args[args.indexOf("--output-dir") + 1], path.basename(args[0]).replace(/\.wav$/, ".txt")), "ما قادر ادخل\n");
    return { status: 0, stderr: "" };
  };
  const laneCalls = [];
  const lane = (l, prompt, o) => { laneCalls.push({ l, prompt, o }); return { ok: true, text: "Login page, error: كلمة السر خاطئة" }; };
  const run = (o = {}) => runRead({ fetch, exec, lane, scrub: okScrub, stateDir, cacheRoot, token: "tok", base: "https://x.test", now: () => new Date("2026-12-05T11:00:00.000Z"), flags: { intake: true, live: false }, ...o });
  const cases = () => JSON.parse(fs.readFileSync(path.join(stateDir, "cases.json"), "utf8")).cases;
  return { root, calls, execs, laneCalls, run, cases, id, reading: () => path.join(cacheRoot, "alabidae", "readings", id + ".md") };
}

test("audio: ffmpeg + whisper (ar), transcript in readings md, readAt set", async () => {
  const s = setup([AT.audio]);
  const r = await s.run();
  assert.equal(r.read, 1);
  assert.match(fs.readFileSync(s.reading(), "utf8"), /## Voice[\s\S]*ما قادر ادخل/);
  assert.equal(s.cases()[0].readAt, "2026-12-05T11:00:00.000Z");
  assert.equal(s.cases()[0].readBlocked, false);
  const w = s.execs.find((e) => e[0] === "mlx_whisper");
  assert.equal(w[w.indexOf("--language") + 1], "ar");
  assert.ok(s.calls[0].includes("since=2026-12-05T09%3A59%3A59.999Z"));
  assert.equal(s.laneCalls.length, 0);
});

test("image: haiku lane called with the absolute path", async () => {
  const s = setup([AT.image]);
  await s.run();
  assert.equal(s.laneCalls.length, 1);
  assert.equal(s.laneCalls[0].l, "haiku"); assert.equal(s.laneCalls[0].o.stage, "read");
  assert.ok(s.laneCalls[0].prompt.includes(path.join(s.root, "cache", "alabidae", "media", s.id, "1.png")));
  assert.match(fs.readFileSync(s.reading(), "utf8"), /## Images[\s\S]*كلمة السر خاطئة/);
  assert.ok(s.cases()[0].readAt);
});

test("dry-run: nothing downloaded, written, or run", async () => {
  const s = setup([AT.audio]);
  const r = await s.run({ dryRun: true });
  assert.deepEqual(r.cases, [s.id]);
  assert.equal(s.calls.length, 0); assert.equal(s.execs.length, 0); assert.equal(s.laneCalls.length, 0);
  assert.ok(!fs.existsSync(s.reading())); assert.equal(s.cases()[0].readAt, null);
});

test("empty url: skipped, readAt stays null", async () => {
  const s = setup([AT.audio], { urls: false });
  await s.run();
  assert.equal(s.cases()[0].readAt, null); assert.equal(s.execs.length, 0);
  assert.ok(!fs.existsSync(s.reading()));
});

test("missing tool: skipped, readAt null; read case is skipped unless --case", async () => {
  const s = setup([AT.audio]);
  await s.run({ exec: () => ({ status: 127, missing: true, stderr: "" }) });
  assert.equal(s.cases()[0].readAt, null);
  const s2 = setup([AT.audio], { caseExtra: { readAt: "2026-12-05T10:30:00.000Z" } });
  assert.equal((await s2.run()).candidates, 0);
  assert.equal((await s2.run({ caseId: s2.id })).read, 1);
});

test("blocked reading: file still written, readBlocked true", async () => {
  const s = setup([AT.audio]);
  await s.run({ scrub: (_s, t) => ({ ok: false, results: t.map(() => ({ ok: false, hits: [{ kind: "name" }] })) }) });
  assert.ok(fs.existsSync(s.reading())); assert.equal(s.cases()[0].readBlocked, true); assert.ok(s.cases()[0].readAt);
});

test("size cap constant and inbox merge: attachments private, counts on row, no url in cases.json", async () => {
  assert.equal(MAX_BYTES, 100 * 1024 * 1024);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "inbox-m-")), cacheRoot = path.join(root, "cache");
  const items = [{ id: "in1", schoolId: SID, schoolDomain: "alabidae.balqalam.com", door: "chatbot", lang: "ar", text: "شاشة المشكلة", status: "new", createdAt: "2026-12-05T10:00:00.000Z", updatedAt: "2026-12-05T10:00:00.000Z", attachments: [{ ...AT.image, url: "https://secret.test/sig" }, { ...AT.audio, url: "https://secret.test/sig2" }] }, { id: "in2", schoolId: SID, schoolDomain: "alabidae.balqalam.com", text: "نص فقط", status: "new", createdAt: "2026-12-05T10:01:00.000Z", attachments: [] }];
  const fetch = async (u, init = {}) => ({ ok: true, status: 200, json: async () => (init.method === "PATCH" ? { ok: true } : { items, cursor: "C" }) });
  await runInbox({ fetch, scrub: okScrub, stateDir: path.join(root, "state"), cacheRoot, token: "t", base: "https://x.test" });
  const raw = fs.readFileSync(path.join(root, "state", "cases.json"), "utf8");
  const { cases } = JSON.parse(raw);
  assert.deepEqual(cases[0].media, { image: 1, video: 0, audio: 1, file: 0 }); assert.equal(cases[0].readAt, null);
  assert.equal(cases[1].media, null);
  assert.ok(!raw.includes("secret.test") && !raw.includes("k/i"));
  const saved = fs.readFileSync(path.join(cacheRoot, "alabidae", "media", cases[0].id, "attachments.json"), "utf8");
  assert.ok(saved.includes("k/i") && !saved.includes("secret.test"));
  assert.ok(!fs.existsSync(path.join(cacheRoot, "alabidae", "media", cases[1].id)));
});

test("a part already read is not read again; a failing case gives up after MAX_TRIES", async () => {
  const s = setup([AT.image, AT.audio]);
  // the audio fails every run (whisper writes nothing), the image succeeds once
  const exec = (cmd) => (cmd === "mlx_whisper" ? { status: 1, stderr: "boom" } : { status: 0, stderr: "" });
  for (let i = 0; i < MAX_TRIES + 2; i++) await s.run({ exec });
  assert.equal(s.laneCalls.length, 1, "the image is described once, then served from its part file");
  assert.equal(s.cases()[0].readAt, null);
  assert.equal(s.cases()[0].readTries, MAX_TRIES);
  const n = s.calls.length;
  await s.run({ exec });
  assert.equal(s.calls.length, n, "a case that gave up makes no more calls");
  await s.run({ exec, caseId: s.id });
  assert.ok(s.calls.length > n, "--case retries it by hand");
});

test("gated: with intake and live off, images wait (readAt null, no lane call, no try spent), audio still reads", async () => {
  const s = setup([AT.image]);
  const logs = [];
  const r = await s.run({ flags: { intake: false, live: false }, log: (x) => logs.push(x) });
  assert.equal(s.laneCalls.length, 0);
  assert.equal(s.cases()[0].readAt, null); assert.ok(!s.cases()[0].readTries);
  assert.equal(r.skipped, 1);
  assert.equal(logs.filter((x) => /intake and live are off/.test(x)).length, 1);
  const a = setup([AT.audio]);
  await a.run({ flags: { intake: false, live: false } });
  assert.ok(a.cases()[0].readAt);
  const live = setup([AT.image]);
  await live.run({ flags: { intake: false, live: true } });
  assert.equal(live.laneCalls.length, 1);
});
