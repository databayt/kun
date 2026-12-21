// node --test .claude/scripts/learn-prompts.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildDictionary, fold, tokenize, buildVocab, hasSecret, sanitize } from "./learn-prompts.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const packs = {
  tech: { name: "tech", title_ar: "التقنية", keywords: { en: ["tech", "engineering"], ar: [] }, items: ["skill:build"], repos: ["kun"] },
  sales: { name: "sales", title_ar: "المبيعات", keywords: { en: ["sales", "leads", "crm"], ar: ["مبيعات"] }, items: ["skill:funnel"], repos: ["kun"] },
  video: { name: "video", title_ar: "الفيديو", keywords: { en: ["video"], ar: [] }, items: [], repos: ["kun"] },
};
let ts = 1_700_000_000_000;
const h = (display, session = "s1", project = "/Users/x/kun") => ({ display, pastedContents: { a: "SECRET-PASTE" }, timestamp: (ts += 1000), project, sessionId: session });

test("fold matches the app's normWord", () => {
  assert.equal(fold("Hogwarts"), "hogwarts");
  assert.equal(fold("أحمد"), "احمد");
  assert.equal(fold("مدرسة"), "مدرسه");
  assert.equal(fold("على"), "علي");
  assert.equal(fold("بِالْقَلَم"), "بالقلم");
  assert.equal(fold("المدرسة"), "مدرسه"); // leading ال dropped when length > 4
  assert.equal(fold("الله"), "الله"); // length 4: kept
  assert.equal(fold("مـدرسة"), "مدرسه"); // tatweel
});

test("tokenize splits on non-letters and folds", () => {
  assert.deepEqual(tokenize("Fix the Admission-form, في المدرسة!"), ["fix", "the", "admission", "form", "في", "مدرسه"]);
});

test("secret-shaped prompts are dropped, never written", () => {
  const bad = [
    "use sk-ant-api03-abcdefghijklmnop to call it",
    "token ghp_abcdefghijklmnopqrstuvwx here",
    "slack xoxb-1234567890-abcdefgh",
    "aws AKIAIOSFODNN7EXAMPLE key",
    "google AIzaSyA1234567890abcdefghijk",
    "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk",
    "db postgres://user:hunter2@host/db please",
    "-----BEGIN RSA PRIVATE KEY----- stuff",
    "STRIPE_SECRET_KEY=whsec_12345678 set it",
  ];
  for (const b of bad) assert.ok(hasSecret(b), b);
  const lines = [...bad.map((b) => h(`${b} deploy the leads crm`)), ...Array.from({ length: 4 }, (_, i) => h("deploy the leads crm now", `s${i}`))];
  const v = buildVocab(lines, packs);
  assert.equal(v.source.history, 4);
  const json = JSON.stringify(v);
  assert.ok(!hasSecret(json));
  assert.ok(!json.includes("SECRET-PASTE")); // pastedContents is never read
  assert.ok(!json.includes("hunter2"));
});

test("phrases: dominant department, multi-session, weight formula", () => {
  const lines = [];
  for (let i = 0; i < 8; i++) lines.push(h("check the leads crm funnel today", `a${i}`));
  for (let i = 0; i < 6; i++) lines.push(h("render the video intro scene", `b${i}`));
  for (let i = 0; i < 6; i++) lines.push(h("refactor the build config please", `c${i}`));
  for (let i = 0; i < 8; i++) lines.push(h("one pasted snippet banner header", "same"));
  const v = buildVocab(lines, packs);
  const get = (p) => v.phrases.find((x) => x.phrase === p);
  assert.equal(get("leads crm")?.dept, "sales");
  assert.equal(get("leads crm")?.count, 8);
  assert.ok(Math.abs(get("leads crm").weight - Math.round(Math.log2(9) * 100) / 100) < 0.011);
  assert.equal(get("video intro")?.dept, "video");
  assert.equal(get("banner header"), undefined); // one session only
  assert.ok(v.phrases.length <= 3000);
  assert.equal(v.version, 1);
  for (const k of ["generatedAt", "source", "dictionary", "phrases", "misroutes", "intents", "hotwords"]) assert.ok(k in v, k);
});

test("dictionary: rare token near a frequent one, length >= 4, ratio >= 10", () => {
  const lines = [];
  for (let i = 0; i < 40; i++) lines.push(h("deploy the section carefully", `s${i}`));
  lines.push(h("deploy the sction carefully", "t1"));
  lines.push(h("fix the sections", "t2"));
  const v = buildVocab(lines, packs);
  assert.equal(v.dictionary.sction, "section");
  assert.equal(v.dictionary.sections, undefined); // an inflection is not a typo
  for (const [k, f] of Object.entries(v.dictionary)) assert.ok(k.length >= 4 && f.length >= 4);
});

test("intents are redacted and bounded; slash-only and short lines are skipped", () => {
  const lines = [h("/ship"), h("ok"), ...Array.from({ length: 5 }, (_, i) => h(`what is the status of the leads crm, mail me at a@b.com ${"x".repeat(300)}`, `s${i}`))];
  const v = buildVocab(lines, packs);
  assert.equal(v.source.history, 5);
  assert.ok(v.intents.length >= 1);
  for (const it of v.intents) {
    assert.ok(it.text.length <= 200);
    assert.ok(!it.text.includes("a@b.com"));
  }
});

test("ledger: a re-send with a different dept is a misroute; fallback with a pack word too", () => {
  const lines = [];
  for (let i = 0; i < 6; i++) lines.push(h("check the leads crm funnel today", `a${i}`));
  for (let i = 0; i < 20; i++) lines.push(h("refactor the build config please", `c${i}`));
  const t = ts + 10_000;
  lines.push({ id: "1", ts: t, raw: "show me the leads crm numbers", dept: "tech", lane: "build", outcome: "ok", sessionId: "z" });
  lines.push({ id: "2", ts: t + 60_000, raw: "show me the leads crm numbers", dept: "sales", outcome: "ok", sessionId: "z" });
  const v = buildVocab(lines, packs);
  assert.equal(v.source.ledger, 2);
  assert.ok(v.misroutes.some((m) => m.phrase.includes("crm") && m.from === "tech" && m.to === "sales"), JSON.stringify(v.misroutes));
});

test("sanitize drops secret-shaped entries", () => {
  const v = sanitize({ dictionary: {}, phrases: [{ phrase: "sk-abcdefghijkl", dept: "tech", weight: 1, count: 3 }], misroutes: [], intents: [], hotwords: ["ok"] });
  assert.equal(v.phrases.length, 0);
});

test("CLI: --dry-run writes nothing; --out writes the contract; 20k lines under 10 s", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "learn-prompts-"));
  const hist = path.join(dir, "history.jsonl");
  const out = path.join(dir, "vocab.json");
  const rows = [];
  for (let i = 0; i < 20000; i++) rows.push(JSON.stringify(h(`task ${i % 50} fix the leads crm funnel section ${i % 7}`, `s${i % 40}`)));
  fs.writeFileSync(hist, rows.join("\n"));
  const t0 = Date.now();
  execFileSync("node", [path.join(HERE, "learn-prompts.mjs"), "--history", hist, "--ledger", path.join(dir, "none.jsonl"), "--out", out, "--dry-run"]);
  assert.ok(!fs.existsSync(out));
  execFileSync("node", [path.join(HERE, "learn-prompts.mjs"), "--history", hist, "--ledger", path.join(dir, "none.jsonl"), "--out", out]);
  assert.ok(Date.now() - t0 < 10_000, `took ${Date.now() - t0} ms`);
  const v = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(v.version, 1);
  assert.equal(v.source.history, 20000);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("resolve: a lane word inside a learned phrase of another department is not a lane signal", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "learn-prompts-"));
  const fx = path.join(dir, "vocab.json");
  fs.writeFileSync(fx, JSON.stringify({ version: 1, phrases: [{ phrase: "prompt pipeline", dept: "tech", weight: 2.5, count: 14 }], misroutes: [], dictionary: {}, intents: [], hotwords: [] }));
  const hook = (prompt, vocab) => execFileSync("node", [path.join(HERE, "resolve.mjs"), "--hook"], { input: JSON.stringify({ prompt }), env: { ...process.env, KUN_GATE_VOCAB: vocab }, encoding: "utf8" });
  assert.ok(!/lane crm/.test(hook("design the prompt pipeline for the main gate", fx)));
  assert.ok(/lane crm/.test(hook("check the sales pipeline", fx)));
  assert.ok(/lane crm/.test(hook("design the prompt pipeline for the main gate", path.join(dir, "missing.json")))); // no vocab → unchanged
  fs.writeFileSync(fx, "{not json");
  assert.ok(/lane crm/.test(hook("design the prompt pipeline for the main gate", fx))); // invalid → silent, unchanged
  fs.rmSync(dir, { recursive: true, force: true });
});

test("CLI: --keep-misroutes refreshes the vocabulary but carries the misroute rules over unchanged", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "learn-prompts-"));
  const hist = path.join(dir, "history.jsonl");
  const ledger = path.join(dir, "prompts.jsonl");
  const out = path.join(dir, "vocab.json");
  const rows = [];
  for (let i = 0; i < 6; i++) rows.push(JSON.stringify(h("check the leads crm funnel today", `a${i}`)));
  fs.writeFileSync(hist, rows.join("\n"));
  const t = ts + 10_000;
  fs.writeFileSync(ledger, [
    JSON.stringify({ id: "1", ts: t, raw: "show me the leads crm numbers", dept: "tech", lane: "build", outcome: "ok", sessionId: "z" }),
    JSON.stringify({ id: "2", ts: t + 60_000, raw: "show me the leads crm numbers", dept: "sales", outcome: "ok", sessionId: "z" }),
  ].join("\n"));
  const kept = [{ phrase: "prompt pipeline", from: "sales", to: "tech" }];
  fs.writeFileSync(out, JSON.stringify({ version: 1, misroutes: kept, phrases: [] }));
  execFileSync("node", [path.join(HERE, "learn-prompts.mjs"), "--history", hist, "--ledger", ledger, "--out", out, "--keep-misroutes"]);
  const v = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(v.misroutes, kept);
  assert.equal(v.source.history, 6);
  // without the flag the misroutes are recomputed from the ledger, and the carried-over rule is not kept
  execFileSync("node", [path.join(HERE, "learn-prompts.mjs"), "--history", hist, "--ledger", ledger, "--out", out]);
  assert.ok(!JSON.parse(fs.readFileSync(out, "utf8")).misroutes.some((m) => m.phrase === "prompt pipeline"));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("corrections: edit pairs seen twice teach the dictionary and hotwords; a reject removes and blocks", () => {
  const edit = (heard, sent) => ({ k: "edit", at: 1, heard, sent, dept: "tech" });
  const base = [];
  for (let i = 0; i < 12; i++) base.push(h("please check the deployment status now", `d${i}`));
  base.push(h("deployent is stuck again", "dx"));
  const plain = buildVocab(base, packs);
  assert.equal(plain.dictionary.deployent, "deployment");
  // a reject of the autocorrect removes it
  const rej = buildVocab([...base, { k: "reject", at: 2, from: "deployent", to: "deployment", source: "typed" }], packs);
  assert.equal(rej.dictionary.deployent, undefined);
  // one edit is not enough; two are
  assert.equal(buildVocab([...base, edit("hog warts", "Hogwarts")], packs).dictionary["hog warts"], undefined);
  const two = buildVocab([...base, edit("hog warts", "Hogwarts"), edit("Hog Warts", "hogwarts")], packs);
  assert.equal(two.dictionary["hog warts"], "hogwarts");
  assert.ok(two.hotwords.includes("hogwarts"));
  // a rejected pair is never learned from edits; the legacy `kind` tag works too
  const blocked = buildVocab([{ kind: "reject", from: "hog warts", to: "hogwarts" }, edit("hog warts", "hogwarts"), edit("hog warts", "hogwarts")], packs);
  assert.equal(blocked.dictionary["hog warts"], undefined);
});

test("an inflected word is a real word, never a typo of a commoner one", { skip: !fs.existsSync("/usr/share/dict/words") }, () => {
  const freq = new Map([["ready", 90], ["reported", 90], ["lines", 90], ["starting", 90], ["deployment", 90], ["reads", 2], ["recorded", 2], ["lanes", 2], ["stating", 2], ["deployent", 2]]);
  assert.deepEqual(buildDictionary(freq), { deployent: "deployment" });
});
