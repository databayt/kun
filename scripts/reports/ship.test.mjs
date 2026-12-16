import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { afterFailure, blocked, notNow, pick, recovery, releaseCommit, unhealthy } from "./ship.mjs";

const ready = { paused: null, enabled: true, drill: false, fixes: 1, mains: true, freeGb: 30, minFreeGb: 20, live: "abc123def", known: true };

test("every condition can stop the night, and says why", () => {
  assert.equal(blocked(ready), null);
  assert.match(blocked({ ...ready, paused: { why: "rolled back" } }), /paused: rolled back/);
  assert.match(blocked({ ...ready, enabled: false }), /off/);
  assert.match(blocked({ ...ready, fixes: 0 }), /no fix/);
  assert.match(blocked({ ...ready, mains: false }), /battery/);
  assert.match(blocked({ ...ready, freeGb: 9.6 }), /9 GB free, 20 needed/);
  assert.match(blocked({ ...ready, live: null }), /does not say/);
  assert.match(blocked({ ...ready, live: "abc123def-dirty" }), /not one commit/);
  assert.match(blocked({ ...ready, known: false }), /not in this clone/);
  // the drill runs before the switch is on and with no fix waiting, but never on battery
  assert.equal(blocked({ ...ready, drill: true, enabled: false, fixes: 0 }), null);
  assert.match(blocked({ ...ready, drill: true, mains: false }), /battery/);
});

test("the oldest proved fixes first, and only this repo's", () => {
  const c = "a".repeat(40), w = (number, stage, updatedAt, repo = "hogwarts", commit = c) => ({ repo, number, stage, updatedAt, commit });
  assert.deepEqual(pick([w(1, "tonight", "3"), w(2, "held", "1"), w(3, "tonight", "1"), w(4, "tonight", "2"), w(5, "tonight", "0", "mkan"), w(6, "tonight", "0", "hogwarts", null)], "hogwarts", 2).map((x) => x.number), [3, 4]);
});

test("healthy means the new commit answers, every check and every page", () => {
  const h = { status: "healthy", commit: "new", checks: { database: { status: "pass" } } }, ok = [{ path: "/ar", status: 200 }, { path: "/dashboard", status: 307 }];
  assert.equal(unhealthy(h, "new", ok), null);
  assert.match(unhealthy(null, "new", ok), /silent/);
  assert.match(unhealthy({ ...h, commit: "old" }, "new", ok), /still runs old/);
  assert.match(unhealthy({ ...h, checks: { livekit: { status: "fail" } } }, "new", ok), /livekit/);
  assert.match(unhealthy(h, "new", [...ok, { path: "/x", status: 500 }]), /\/x answers 500/);
  assert.match(unhealthy(h, "new", [{ path: "/x", status: 0 }]), /nothing/);
});

test("the release is the live commit plus the fixes: not main's other work, and not a fix that needs it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-"));
  const git = (...a) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.hooksPath=/dev/null", ...a], { encoding: "utf8" }).trim();
  const save = (file, text, msg) => { fs.writeFileSync(path.join(dir, file), text); git("add", "-A"); git("commit", "-q", "-m", msg); return git("rev-parse", "HEAD"); };
  const env = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  const old = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    git("init", "-q", "-b", "main");
    const live = save("a.txt", "one\ntwo\nthree\n", "live");
    save("half.txt", "unfinished\n", "someone's half work");
    const good = save("a.txt", "one\nTWO\nthree\n", "fix");
    const needs = save("half.txt", "finished\n", "fix on the half work");
    fs.writeFileSync(path.join(dir, "a.txt"), "someone is editing\n");
    const r = releaseCommit(dir, live, [{ repo: "x", number: 1, commit: good }, { repo: "x", number: 2, commit: needs }]);
    assert.deepEqual([r.took.map((f) => f.number), r.left.map((f) => f.number)], [[1], [2]]);
    assert.deepEqual(r.there, []);
    // the next normal deploy has the first fix: it is neither shipped again nor left waiting for good
    const later = releaseCommit(dir, good, [{ repo: "x", number: 1, commit: good }]);
    assert.deepEqual([later.took, later.left, later.there.map((f) => f.number)], [[], [], [1]]);
    assert.equal(git("show", `${r.commit}:a.txt`), "one\nTWO\nthree");
    assert.equal(git("ls-tree", "--name-only", r.commit), "a.txt");
    assert.equal(git("rev-parse", `${r.commit}^`), live);
    assert.equal(git("rev-parse", "HEAD"), needs);
    assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "someone is editing\n");
    assert.equal(git("diff", "--cached", "--name-only"), "");
  } finally {
    for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a release that died is forgotten, finished or undone", () => {
  const open = { sent: true, short: "new", live: "old" };
  assert.equal(recovery({ ...open, sent: false }, null, "old"), "forget");
  assert.equal(recovery(open, null, "new"), "finish");
  assert.equal(recovery(open, "health is silent", undefined), "back");
  assert.equal(recovery(open, "the site still runs old", "old"), "back");
  // a colleague's deploy after the crash is theirs: never rolled back
  assert.equal(recovery(open, "the site still runs theirs", "theirs"), "forget");
});

test("a fix waits out a build that failed, three nights; one taken back from production waits for a person", () => {
  assert.equal(afterFailure({}, false, "colima failed").stage, "tonight");
  assert.equal(afterFailure({ nights: 2 }, false, "colima failed").stage, "held");
  assert.equal(afterFailure({}, true, "/ar answers 500").stage, "held");
});

test("production is not restarted over a class, on battery, or blind", () => {
  const ok = { mains: true, classes: { live: 0, soon: 0 } };
  assert.equal(notNow(ok), null);
  assert.match(notNow({ ...ok, classes: { live: 2, soon: 0 } }), /running: 2/);
  assert.match(notNow({ ...ok, classes: { live: 0, soon: 24 } }), /about to start: 24/);
  assert.match(notNow({ ...ok, classes: null }), /could not be read/);
  assert.match(notNow({ ...ok, mains: false }), /battery/);
});
