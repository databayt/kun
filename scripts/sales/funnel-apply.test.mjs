// node --test scripts/sales/funnel-apply.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyChanges, applyOpeners, changesByBrand, newestVersion, pull, resolvePath, run } from "./funnel-apply.mjs";

const doc = () => ({
  brand: "hogwarts",
  version: 2,
  placeholders: { school: "name", video: "url" },
  stages: [
    {
      id: "opener",
      ar: ["مرحبًا {school}", "", "الفيديو {video}"],
      en: ["Hello {school}", "", "Film {video}"],
      silence: { steps: [{ afterDays: 3, ar: ["أعود {school}"], en: "Back again {school}" }] },
      branches: [{ when: "Any reply", to: "reply" }, { when: "Price", to: "price", en: ["Price answer"] }],
    },
  ],
});
const change = (path, before, body, over = {}) => ({ id: path, path, before, body, ...over });

test("a path finds the stage text, a silence step and a branch reply; anything else is null", () => {
  const d = doc();
  assert.equal(resolvePath(d, "opener.en").lang, "en");
  assert.equal(resolvePath(d, "opener.silence.0.en").holder, d.stages[0].silence.steps[0]);
  assert.equal(resolvePath(d, "opener.branch.1.en").holder, d.stages[0].branches[1]);
  for (const p of ["opener.branch.0.en", "opener.silence.1.en", "nope.en", "opener.silence.x.en", "opener", "../x.en"]) assert.equal(resolvePath(d, p), null, p);
});

test("a list of lines stays a list, a string stays a string, and the version moves by one", () => {
  const r = applyChanges(doc(), [change("opener.en", "Hello {school}\n\nFilm {video}", "Hi {school}\nWatch {video}"), change("opener.silence.0.en", "Back again {school}", "Again {school}")]);
  assert.deepEqual(r.doc.stages[0].en, ["Hi {school}", "Watch {video}"]);
  assert.equal(r.doc.stages[0].silence.steps[0].en, "Again {school}");
  assert.equal(r.doc.version, 3);
});

test("refuses a changed before, a missing path and a blank the file does not allow", () => {
  const r = applyChanges(doc(), [change("opener.en", "old", "x"), change("opener.nope.en", "", "x"), change("opener.ar", "مرحبًا {school}\n\nالفيديو {video}", "مرحبًا {price}")]);
  assert.deepEqual(r.refused.map((x) => x.reason), ["before_changed", "no_such_path", "blank_not_allowed:price"]);
  assert.equal(r.doc, undefined);
});

test("a blank already in the text is allowed even when the file's list lacks it", () => {
  const d = doc();
  d.stages[0].en = ["Hello {name}"];
  assert.equal(applyChanges(d, [change("opener.en", "Hello {name}", "Dear {name}")]).doc.stages[0].en[0], "Dear {name}");
});

test("two changes to one path chain: the second sees the first", () => {
  const r = applyChanges(doc(), [change("opener.silence.0.en", "Back again {school}", "A"), change("opener.silence.0.en", "A", "B")]);
  assert.equal(r.doc.stages[0].silence.steps[0].en, "B");
});

test("only accepted funnel suggestions count, grouped by brand, oldest first", () => {
  const s = (id, state, kind, at) => ({ id, state, at, before: "b", body: "x", target: kind === "funnel" ? { kind, brand: "mkan", path: "opener.en" } : { kind, id: "e@1" } });
  const by = changesByBrand({ suggestions: [s("2", "accepted", "funnel", "2"), s("1", "accepted", "funnel", "1"), s("3", "waiting", "funnel", "3"), s("4", "accepted", "opener", "4")] });
  assert.deepEqual([...by.keys()], ["mkan"]);
  assert.deepEqual(by.get("mkan").map((c) => c.id), ["1", "2"]);
});

function folder() {
  const dir = mkdtempSync(join(tmpdir(), "funnel-"));
  mkdirSync(join(dir, "hogwarts"));
  writeFileSync(join(dir, "hogwarts", "v1.json"), "{}\n");
  writeFileSync(join(dir, "hogwarts", "v2.json"), `${JSON.stringify(doc(), null, 2)}\n`);
  return dir;
}
const accepted = (over = {}) => ({ id: "u", state: "accepted", at: "1", before: "Hello {school}\n\nFilm {video}", body: "Hi {school}", target: { kind: "funnel", brand: "hogwarts", path: "opener.en" }, ...over });

test("writes the next version beside the newest and leaves the old one alone; --dry writes nothing", () => {
  const dir = folder();
  try {
    const dry = run([accepted()], { dir, dry: true });
    assert.deepEqual([dry.ok, dry.written.map((w) => w.to)], [true, [3]]);
    assert.deepEqual(readdirSync(join(dir, "hogwarts")).sort(), ["v1.json", "v2.json"]);
    const before = readFileSync(join(dir, "hogwarts", "v2.json"), "utf8");
    const r = run([accepted()], { dir });
    assert.equal(r.written[0].file, join(dir, "hogwarts", "v3.json"));
    const v3 = JSON.parse(readFileSync(join(dir, "hogwarts", "v3.json"), "utf8"));
    assert.deepEqual([v3.version, v3.stages[0].en], [3, ["Hi {school}"]]);
    assert.equal(readFileSync(join(dir, "hogwarts", "v2.json"), "utf8"), before);
    assert.equal(newestVersion(join(dir, "hogwarts")).n, 3);
    // run again: the text already equals the body, so it is skipped and no v4 appears
    const again = run([accepted()], { dir });
    assert.deepEqual([again.ok, again.written, again.skipped.map((x) => x.reason)], [true, [], ["already_applied"]]);
    assert.equal(readdirSync(join(dir, "hogwarts")).length, 3);
    assert.match(r.nextSteps[0], /sales-words-data\.ts.*funnel_hogwarts.*hogwarts\/v3\.json/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("all or nothing: one stale suggestion stops the brand's file, and an unknown brand is refused", () => {
  const dir = folder();
  try {
    const r = run([accepted(), accepted({ id: "v", at: "2", before: "stale", target: { kind: "funnel", brand: "hogwarts", path: "opener.ar" } }), accepted({ id: "w", target: { kind: "funnel", brand: "zzz", path: "opener.en" } })], { dir });
    assert.deepEqual(r.refused.map((x) => x.reason).sort(), ["before_changed", "unknown_brand"]);
    assert.deepEqual(readdirSync(join(dir, "hogwarts")).sort(), ["v1.json", "v2.json"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the command line reads stdin and exits 1 when it refused", () => {
  const dir = folder();
  try {
    const script = join(import.meta.dirname, "funnel-apply.mjs");
    const ok = spawnSync(process.execPath, [script, "--dry", "--dir", dir], { input: JSON.stringify([accepted()]), encoding: "utf8" });
    assert.equal(ok.status, 0);
    assert.equal(JSON.parse(ok.stdout).written[0].to, 3);
    const bad = spawnSync(process.execPath, [script, "--dir", dir], { input: JSON.stringify([accepted({ before: "x" })]), encoding: "utf8" });
    assert.equal(bad.status, 1);
    assert.equal(JSON.parse(bad.stdout).refused[0].reason, "before_changed");
    assert.equal(spawnSync(process.execPath, [script, "--dir", dir], { input: "nope", encoding: "utf8" }).status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function openers() {
  const dir = mkdtempSync(join(tmpdir(), "openers-"));
  mkdirSync(join(dir, "funnel", "hogwarts"), { recursive: true });
  mkdirSync(join(dir, "openers", "mkan"), { recursive: true });
  writeFileSync(join(dir, "funnel", "hogwarts", "v1.json"), `${JSON.stringify(doc(), null, 2)}\n`);
  const lane = { brand: "mkan", lane: "hotels", status: "draft", messages: [{ id: "mkan-hotels-question-en@1", lang: "en", body: ["Hello {name},", "", "Rooms?"] }], followUps: [{ id: "mkan-hotels-f3-en@1", day: 3, lang: "en", body: ["Again {name}"] }] };
  writeFileSync(join(dir, "openers", "mkan", "hotels.json"), `${JSON.stringify(lane, null, 2)}\n`);
  return dir;
}
const op = (over = {}) => ({ id: "u1", state: "accepted", at: "1", before: "Hello {name},\n\nRooms?", body: "Hi {name},\n\nEmpty rooms?", target: { kind: "opener", id: "mkan-hotels-question-en@1" }, ...over });

test("a lane opener is edited in place, keeps its id and its list of lines; a follow-up too", () => {
  const dir = openers();
  try {
    const r = run([op(), op({ id: "u2", before: "Again {name}", body: "Once more {name}", target: { kind: "opener", id: "mkan-hotels-f3-en@1" } })], { dir: join(dir, "funnel") });
    assert.equal(r.ok, true);
    assert.deepEqual(r.openers[0].ids, ["mkan-hotels-question-en@1", "mkan-hotels-f3-en@1"]);
    const f = JSON.parse(readFileSync(join(dir, "openers", "mkan", "hotels.json"), "utf8"));
    assert.deepEqual(f.messages[0].body, ["Hi {name},", "", "Empty rooms?"]);
    assert.equal(f.messages[0].id, "mkan-hotels-question-en@1");
    assert.deepEqual(f.followUps[0].body, ["Once more {name}"]);
    // twice: already applied, nothing refused, nothing to write
    const again = run([op()], { dir: join(dir, "funnel") });
    assert.deepEqual([again.ok, again.openers, again.skipped[0].reason], [true, [], "already_applied"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an id not in the openers folder is a hogwarts variant: skipped, never refused", () => {
  const dir = openers();
  try {
    const r = run([op({ target: { kind: "opener", id: "email-ar@4" } })], { dir: join(dir, "funnel") });
    assert.deepEqual([r.ok, r.refused, r.skipped.map((x) => x.id)], [true, [], ["email-ar@4"]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a lane opener with a changed before, or a blank it does not allow, is refused and nothing is written", () => {
  const dir = openers();
  try {
    const file = join(dir, "openers", "mkan", "hotels.json");
    const was = readFileSync(file, "utf8");
    const r = run([op({ before: "old" }), op({ id: "u2", body: "Hi {ghost}", target: { kind: "opener", id: "mkan-hotels-f3-en@1" }, before: "Again {name}" })], { dir: join(dir, "funnel") });
    assert.deepEqual(r.refused.map((x) => x.reason), ["before_changed", "blank_not_allowed:ghost"]);
    assert.equal(readFileSync(file, "utf8"), was);
    assert.equal(applyOpeners([op({ body: "Hi {school} {video} {deck} {name}" })], join(dir, "openers")).refused.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--pull reads the accepted suggestions through an injected fetch with the token, and fails on an error answer", async () => {
  let seen;
  const f = async (url, init) => { seen = { url, auth: init.headers.authorization }; return { ok: true, status: 200, json: async () => ({ suggestions: [accepted()] }) }; };
  const got = await pull({ api: "https://example.test/", token: "tok", fetchFn: f });
  assert.deepEqual(seen, { url: "https://example.test/api/machine/sales/suggestions", auth: "Bearer tok" });
  assert.equal(got.suggestions.length, 1);
  await assert.rejects(pull({ api: "https://example.test", token: "t", fetchFn: async () => ({ ok: false, status: 403 }) }), /403/);
});
