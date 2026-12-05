// hogwarts-support MCP: handlers called directly (exported) plus one stdio round trip. A temp HOME and HOGWARTS_DIR; nothing real is read.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-"));
const home = path.join(root, "home"), hog = path.join(root, "hog"), cache = path.join(root, "cache");
const state = path.join(home, ".claude/state/support");
const MCP = new URL("./mcp.mjs", import.meta.url).pathname;
const ID = "alabidae-20261205-001";
const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };

w(path.join(hog, "src/components/chatbot/support-index.json"), JSON.stringify([
  { slug: "login", title: { en: "Login" }, keywords: ["login", "password reset", "تسجيل الدخول"], answer: { ar: "افتح صفحة الدخول", en: "Open the login page" } },
  { slug: "timetable", title: { en: "Timetable" }, keywords: ["timetable", "schedule"], answer: { ar: "x", en: "Open the timetable" } },
]));
w(path.join(hog, "src/components/chatbot/support-routes.json"), JSON.stringify([{ slug: "add-teacher", routes: ["/teachers"], title: { en: "Add a teacher" } }]));
w(path.join(hog, "src/app/page.tsx"), "export const needle = 'findme_visible';\n");
w(path.join(hog, ".env"), "findme_secret=1\n");
w(path.join(hog, "src/.env.local"), "findme_secret_two=1\n");
w(path.join(hog, "src/lib/.env"), "findme_secret_three=1\n");
w(path.join(hog, "outside.ts"), "findme_outside\n");
w(path.join(cache, "_shared/cache/kb-list.json"), JSON.stringify({ at: new Date().toISOString(), entries: [
  { id: "kb1", status: "LIVE", school: "alabidae", guideSlug: "login", createdAt: "2026-12-01", symptom: "teacher cannot sign in after password reset" },
  { id: "kb2", status: "RETIRED", school: "alabidae", guideSlug: "login", createdAt: "2026-12-01", symptom: "teacher cannot sign in after password reset" },
] }));
w(path.join(state, "cases.json"), JSON.stringify({ cases: [
  { id: ID, school: "alabidae", issue: 12, stage: "kb", topic: "login", kind: "change", door: "report", tier: 2, lane: "hermes", waitingOn: "agent", openedAt: "2026-12-05T10:00:00Z", updatedAt: "x", title: "[login] call 0501234567" },
  { id: "alabidae-20261205-002", school: "alabidae", stage: "draft", topic: "app", kind: "guide", door: "chatbot", tier: 1, waitingOn: "agent", openedAt: "2026-12-05T11:00:00Z" },
] }));
w(path.join(cache, "alabidae/cases", ID + ".json"), JSON.stringify({ id: ID, door: "report", text: "RAWTEXT call me on 0501234567", scrubbedText: "SCRUBBEDTEXT", reply: "r", lang: "ar" }));
w(path.join(cache, "alabidae/readings", ID + ".md"), "Voice: please call +249 91 234 5678 about login\n");
w(path.join(cache, "alabidae/prompts", ID + ".md"), "# formula\nlogin trouble\n");

let m;
before(async () => {
  Object.assign(process.env, { HOME: home, HOGWARTS_DIR: hog, SUPPORT_CACHE_ROOT: cache });
  m = await import("./mcp.mjs");
});
const body = (r) => JSON.parse(r.content[0].text);

test("search_kb ranks LIVE entries and guides, skips retired ones", () => {
  const r = body(m.searchKb({ query: "teacher cannot sign in after password reset login" }));
  assert.deepEqual(r.kb.map((x) => x.id), ["kb1"]);
  assert.equal(r.kb[0].guideSlug, "login"); assert.equal(r.kb[0].answer.en, "Open the login page");
  assert.equal(r.guides[0].guideSlug, "login");
  assert.equal(body(m.searchKb({ query: "xyz nothing" })).kb.length, 0);
  assert.equal(body(m.searchKb({ query: "teacher cannot sign in", school: "alabidae" })).kb.length, 1);
  assert.equal(body(m.searchKb({ query: "teacher cannot sign in", school: "other" })).kb.length, 0); // another school's entry is not shown
});

test("find_route matches the routes file and tolerates the code index being absent", () => {
  const r = body(m.findRoute({ what: "how to add teacher" }));
  assert.equal(r.matches[0].entry.slug, "add-teacher");
  assert.deepEqual(r.missing, ["support-code-index.json"]);
});

test("search_code finds src hits as file:line and never an .env file", () => {
  const r = body(m.searchCode({ query: "findme_visible" }));
  assert.equal(r.count, 1); assert.match(r.hits[0].at, /^src\/app\/page\.tsx:1$/);
  const s = body(m.searchCode({ query: "findme_secret" }));
  assert.equal(s.count, 0, JSON.stringify(s));
  assert.equal(body(m.searchCode({ query: "findme_outside" })).count, 0); // outside src
});

test("search_code refuses paths outside src, absolute globs and .env globs", () => {
  for (const glob of ["../*.ts", "/etc/*", "~/x", "**/.env*", ".env", "a/../../b"]) {
    const r = m.searchCode({ query: "findme", glob });
    assert.equal(r.isError, true, glob); assert.match(body(r).error, /refused/);
  }
  assert.equal(m.searchCode({ query: "" }).isError, true);
});

test("search_code caps at 30 hits and trims lines to 200 chars", () => {
  w(path.join(hog, "src/big.ts"), Array.from({ length: 50 }, () => "capme " + "x".repeat(400)).join("\n") + "\n");
  w(path.join(hog, "src/big2.ts"), Array.from({ length: 50 }, () => "capme").join("\n") + "\n");
  const r = body(m.searchCode({ query: "capme" }));
  assert.ok(r.count <= 30); assert.ok(r.hits.every((h) => h.line.length <= 200));
});

test("list_cases filters and returns metadata only", () => {
  const all = body(m.listCases({}));
  assert.equal(all.total, 2);
  assert.equal(body(m.listCases({ stage: "kb" })).cases[0].id, ID);
  assert.equal(body(m.listCases({ door: "chatbot" })).cases.length, 1);
  assert.equal(body(m.listCases({ kind: "change" })).cases.length, 1);
  assert.ok(!JSON.stringify(all).includes("0501234567"), "titles are not returned");
});

test("get_case returns reading + formula, masks numbers, and omits the raw case text", () => {
  const r = body(m.getCase({ id: ID }));
  const s = JSON.stringify(r);
  assert.equal(r.case.id, ID); assert.equal(r.raw.textOmitted, true);
  assert.match(r.reading, /login/); assert.match(r.formula, /formula/);
  for (const bad of ["RAWTEXT", "SCRUBBEDTEXT", "0501234567", "234 5678"]) assert.ok(!s.includes(bad), bad);
  assert.equal(m.getCase({ id: "../../etc/passwd" }).isError, true);
  assert.equal(m.getCase({ id: "alabidae-nope" }).isError, true);
});

test("no tool writes: the case store and raw file are unchanged after every call", () => {
  const before = [path.join(state, "cases.json"), path.join(cache, "alabidae/cases", ID + ".json")].map((f) => fs.readFileSync(f, "utf8"));
  m.listCases({}); m.getCase({ id: ID }); m.searchKb({ query: "login" });
  const after = [path.join(state, "cases.json"), path.join(cache, "alabidae/cases", ID + ".json")].map((f) => fs.readFileSync(f, "utf8"));
  assert.deepEqual(after, before);
});

test("stdio: initialize, tools/list and tools/call round trip", () => {
  const input = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_cases", arguments: { stage: "kb" } } },
    { jsonrpc: "2.0", id: 4, method: "nope" },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n";
  const r = spawnSync("node", [MCP], { input, encoding: "utf8", timeout: 30000, env: { ...process.env, HOME: home, HOGWARTS_DIR: hog, SUPPORT_CACHE_ROOT: cache } });
  const msgs = r.stdout.trim().split("\n").map((l) => JSON.parse(l)).sort((a, b) => a.id - b.id);
  assert.equal(msgs[0].result.serverInfo.name, "hogwarts-support");
  assert.deepEqual(msgs[1].result.tools.map((t) => t.name).sort(), ["find_route", "get_case", "list_cases", "search_code", "search_kb"]);
  assert.equal(JSON.parse(msgs[2].result.content[0].text).cases[0].id, ID);
  assert.equal(msgs[3].error.code, -32601);
});
