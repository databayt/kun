// Fix shipped -> KB entry: pull and ingest move a change/both case whose issue closed. Subprocess tests of loop.mjs with a temp HOME,
// npx stubbed (scrub gate passes), and either SUPPORT_GH_FIXTURE (pull) or a logging `gh` stub on PATH (ingest: counts the gh calls).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const LOOP = new URL("./loop.mjs", import.meta.url).pathname;
const mk = (n) => "alabidae-20261205-00" + n;

function env(cases) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ship-"));
  const home = path.join(root, "home"), kun = path.join(root, "kun"), hog = path.join(root, "hog"), bin = path.join(root, "bin");
  for (const d of [home, bin, path.join(kun, ".claude"), path.join(hog, "src/components/chatbot")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(kun, ".claude/engine.json"), JSON.stringify({ jobs: { $support: { live: false, trial: false, kbAuto: true }, $lanes: { "support:kb": "hermes" } } }));
  fs.writeFileSync(path.join(hog, "src/components/chatbot/support-index.json"), "[]");
  fs.writeFileSync(path.join(bin, "npx"), `#!/usr/bin/env node
const t = JSON.parse(require("fs").readFileSync(0, "utf8")).texts; console.log(JSON.stringify({ ok: true, results: t.map(() => ({ ok: true, hits: [] })) }));
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "sqlite3"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 }); // WhatsApp store: no messages (a failed read now fails ingest)
  const state = path.join(home, ".claude/state/support"), cache = path.join(home, ".cache/support/alabidae");
  fs.mkdirSync(state, { recursive: true }); fs.mkdirSync(path.join(cache, "cases"), { recursive: true });
  fs.writeFileSync(path.join(state, "cases.json"), JSON.stringify({ cases: cases.map((c, n) => ({ id: mk(n + 1), school: "alabidae", title: "[login] t", topic: "login", stage: "diagnose", lane: "claude", tier: 2, openedAt: "2026-12-05T10:00:00.000Z", slaDueAt: "x", waitingOn: "agent", door: "report", updatedAt: "x", ...c })) }));
  cases.forEach((_, n) => fs.writeFileSync(path.join(cache, "cases", mk(n + 1) + ".json"), JSON.stringify({ id: mk(n + 1), school: "alabidae", text: "RAW", scrubbedText: "cannot login" })));
  const ghLog = path.join(root, "gh.log");
  const run = (args, { gh, fixture } = {}) => {
    if (gh) fs.writeFileSync(path.join(bin, "gh"), `#!/usr/bin/env node
require("fs").appendFileSync(${JSON.stringify(ghLog)}, JSON.stringify(process.argv.slice(2)) + "\\n"); console.log(${JSON.stringify(JSON.stringify(gh))});
`, { mode: 0o755 });
    const e = { ...process.env, HOME: home, KUN_DIR: kun, HOGWARTS_DIR: hog, PATH: bin + path.delimiter + process.env.PATH };
    if (fixture) { const f = path.join(root, "fixture.json"); fs.writeFileSync(f, JSON.stringify({ issues: fixture })); e.SUPPORT_GH_FIXTURE = f; }
    return spawnSync("node", [LOOP, ...args], { encoding: "utf8", timeout: 60000, env: e });
  };
  const read = () => JSON.parse(fs.readFileSync(path.join(state, "cases.json"), "utf8")).cases;
  const raw = (n) => JSON.parse(fs.readFileSync(path.join(cache, "cases", mk(n) + ".json"), "utf8"));
  const meta = () => JSON.parse(fs.readFileSync(path.join(state, "cases-meta.json"), "utf8"));
  const ghCalls = () => (fs.existsSync(ghLog) ? fs.readFileSync(ghLog, "utf8").trim().split("\n").length : 0);
  return { run, read, raw, meta, ghCalls };
}
const issue = (number, state, reason, closedAt = null) => ({ number, title: "[login] teacher cannot sign in", body: "<!-- case:alabidae/20261205/00" + number % 10 + " -->", labels: [{ name: "support" }, { name: "tier:2" }], state, stateReason: reason, url: "https://github.com/databayt/hogwarts/issues/" + number, createdAt: "2026-12-05T09:00:00Z", closedAt, comments: [] });

test("pull: change case closed as completed -> stage kb, waiting on the agent, reply note from the issue", () => {
  const e = env([{ kind: "change", issue: 301 }]);
  const r = e.run(["pull"], { fixture: [issue(301, "CLOSED", "COMPLETED", "2026-12-04T08:00:00Z")] });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const [c] = e.read();
  assert.equal(c.stage, "kb"); assert.equal(c.waitingOn, "agent"); assert.equal(c.lane, "hermes");
  assert.equal(e.raw(1).reply, "[login] teacher cannot sign in - fixed on 2026-12-04");
  assert.equal(e.raw(1).scrubbedReply, e.raw(1).reply);
  assert.equal(JSON.parse(r.stdout).fixShipped[0], mk(1));
  // a second pull changes nothing (handled once)
  e.run(["pull"], { fixture: [issue(301, "CLOSED", "COMPLETED", "2026-12-04T08:00:00Z")] });
  assert.equal(e.read()[0].stage, "kb");
});

test("pull: closed as not planned -> done with a meta note, no KB reply", () => {
  const e = env([{ kind: "both", issue: 302 }]);
  const r = e.run(["pull"], { fixture: [issue(302, "CLOSED", "NOT_PLANNED", "2026-12-04T08:00:00Z")] });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const [c] = e.read();
  assert.equal(c.stage, "done");
  assert.match(e.meta()[mk(1)].note, /not planned/);
  assert.equal(e.raw(1).reply, undefined);
});

test("pull: guide cases, open issues and human-closed cases are not touched", () => {
  const e = env([{ kind: "guide", issue: 303 }, { kind: "change", issue: 304 }, { kind: "change", issue: 305, closedBy: "ali" }]);
  e.run(["pull"], { fixture: [issue(303, "CLOSED", "COMPLETED"), issue(304, "OPEN", null), issue(305, "CLOSED", "COMPLETED")] });
  const cs = e.read();
  assert.equal(cs[0].stage, "done");           // the existing pull rule: a closed issue with no outcome is done
  assert.equal(cs[1].stage, "diagnose");
  assert.notEqual(cs[2].stage, "kb");
});

test("ingest ship: one gh call moves every closed change case, completed to kb and not planned to done", () => {
  const e = env([{ kind: "change", issue: 311 }, { kind: "both", issue: 312 }, { kind: "change", issue: 313 }, { kind: "guide", issue: 314 }]);
  const gh = [issue(311, "CLOSED", "COMPLETED", "2026-12-04T08:00:00Z"), issue(312, "CLOSED", "NOT_PLANNED", "2026-12-04T08:00:00Z"), issue(313, "CLOSED", "COMPLETED", "2026-12-03T08:00:00Z"), issue(314, "OPEN", null)];
  const r = e.run(["ingest", "--no-inbox", "--no-advance", "--school", "alabidae"], { gh });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(e.ghCalls(), 1, "one gh call for the whole tick");
  const [a, b, c, d] = e.read();
  assert.deepEqual([a.stage, b.stage, c.stage, d.stage], ["kb", "done", "kb", "diagnose"]);
  assert.match(e.raw(3).reply, /fixed on 2026-12-03$/);
});

test("ingest ship: no change case with an open issue -> no gh call at all", () => {
  const e = env([{ kind: "guide", issue: 321 }, { kind: "change", issue: null }]);
  const r = e.run(["ingest", "--no-inbox", "--no-advance", "--school", "alabidae"], { gh: [] });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(e.ghCalls(), 0);
});
