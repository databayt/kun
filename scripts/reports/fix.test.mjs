import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { byUrgency, clean, copyOf, cramped, failing, free, handled, land, landedText, lastJson, newFailures, remembered, startable, suite, tapFailures, wholeFiles } from "./fix.mjs";
import { appOf } from "./apps.mjs";
import { fenced } from "./gate.mjs";
import { inScope, repoDir } from "./lib.mjs";

test("a model's words are one clean short line before they are printed", () => {
  assert.equal(clean("Students see the exam.\n\nCloses #1 @everyone `rm -rf`"), "Students see the exam. Closes 1 everyone rm -rf");
  assert.equal(clean("يظهر الامتحان للطالب!"), "يظهر الامتحان للطالب");
  assert.equal(clean("x".repeat(99)).length, 60);
  assert.equal(clean(undefined), "");
});

test("the answer is the last JSON object, nested braces and prose around it", () => {
  assert.deepEqual(lastJson('I read {a} file.\n{"reproduced":true,"why":"the query {where} drops it","files":["src/a.ts"]}\n'), { reproduced: true, why: "the query {where} drops it", files: ["src/a.ts"] });
  assert.equal(lastJson("no json here"), null);
  assert.equal(lastJson("{broken"), null);
});

test("the most urgent first, then the oldest; no priority counts as P2", () => {
  const i = (number, label, createdAt) => ({ number, createdAt, labels: label ? [{ name: label }] : [] });
  assert.deepEqual(byUrgency([i(1, "P3", "a"), i(2, null, "b"), i(3, "P0", "d"), i(4, "P2", "a")]).map((x) => x.number), [3, 4, 2, 1]);
});

test("only a failure that was not there before counts", () => assert.deepEqual(newFailures(["a", "b"], ["b", "c"]), ["c"]));

test("a run that was killed or broke is started again, twice; a decided one never", () => {
  assert.equal(startable(null), true);
  for (const stage of ["investigating", "fixing", "failed"]) {
    assert.equal(startable({ stage, tries: 2 }), true, stage);
    assert.equal(startable({ stage, tries: 3 }), false, stage);
  }
  for (const stage of ["held", "tonight", "shipped"]) assert.equal(startable({ stage, tries: 1 }), false, stage);
});

test("an issue a person is on is left alone; one of our own broken runs is not", () => {
  assert.equal(free(["accepted", "P1"], null), true);
  assert.equal(free(["accepted", "status:in-progress"], null), false);
  assert.equal(free(["accepted", "status:in-progress"], { stage: "investigating", tries: 1 }), true);
  for (const l of ["support", "status:review"]) assert.equal(free(["accepted", l], { stage: "investigating" }), false, l);
});

test("no fix starts on a Mac with no memory or disk left", () => {
  assert.equal(cramped({ pressure: 2, freeGb: 6 }), null);
  assert.match(cramped({ pressure: 4, freeGb: 60 }), /memory/);
  assert.match(cramped({ pressure: 1, freeGb: 1.26 }), /1\.3 GB/);
});

test("old type errors are remembered for the same commit and one day only", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "reports-")), "types.json");
  assert.equal(remembered(f, "abc"), null);
  fs.writeFileSync(f, JSON.stringify({ key: "abc", at: 1000, errors: ["a.ts: error TS1"] }));
  assert.deepEqual(remembered(f, "abc", 2000), ["a.ts: error TS1"]);
  assert.equal(remembered(f, "abd", 2000), null);
  assert.equal(remembered(f, "abc", 1000 + 86_400_000), null);
  fs.writeFileSync(f, "{broken");
  assert.equal(remembered(f, "abc"), null);
});

test("an issue from before the cutoff is out, and with no cutoff nothing is in", () => {
  const since = "2026-12-15T00:00:00+02:00";
  assert.equal(inScope("2026-12-14T21:59:59Z", since), false);
  assert.equal(inScope("2026-12-14T22:00:00Z", since), true);
  assert.equal(inScope("2026-12-15T12:49:02Z", undefined), false);
  assert.equal(inScope("2026-12-15T12:49:02Z", "soon"), false);
});

test("a fix lands on main as one commit, past another machine's push, and touches nobody's files", () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), "land-"));
  const run = (dir, ...a) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.hooksPath=/dev/null", ...a], { encoding: "utf8" }).trim();
  const names = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  const old = Object.fromEntries(Object.keys(names).map((k) => [k, process.env[k]]));
  Object.assign(process.env, names);
  try {
    const bare = path.join(top, "origin.git"), here = path.join(top, "here"), there = path.join(top, "there");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
    execFileSync("git", ["clone", "-q", bare, here], { stdio: "ignore" });
    fs.writeFileSync(path.join(here, "a.txt"), "one\ntwo\n\n");
    run(here, "add", "-A"); run(here, "commit", "-q", "-m", "base"); run(here, "push", "-q", "origin", "HEAD:refs/heads/main");
    execFileSync("git", ["clone", "-q", bare, there]);
    // an issue a commit on main names is somebody's already; the same number in another repo, or a longer number, is not
    run(there, "commit", "-q", "--allow-empty", "-m", "fix: x\n\nRefs databayt/hogwarts#62\nRefs #7\nRefs databayt/kun#9"); run(there, "push", "-q", "origin", "HEAD:refs/heads/main"); run(here, "fetch", "-q");
    assert.deepEqual([62, 7, 9, 6, 2].map((n) => handled(here, "hogwarts", n)), [true, true, false, false, false]);
    fs.writeFileSync(path.join(here, "a.txt"), "one\nTWO\n\n");
    const patch = path.join(top, "fix.patch");
    run(here, "diff", `--output=${patch}`);
    // the fixer's clone: somebody is editing the same file and has a commit of their own that is not pushed
    fs.writeFileSync(path.join(here, "a.txt"), "half an edit\n");
    fs.writeFileSync(path.join(here, "mine.txt"), "not ready\n");
    run(here, "add", "mine.txt"); run(here, "commit", "-q", "-m", "unpushed");
    const head = run(here, "rev-parse", "HEAD");
    // another machine pushes first
    fs.writeFileSync(path.join(there, "b.txt"), "theirs\n");
    run(there, "add", "-A"); run(there, "commit", "-q", "-m", "theirs"); run(there, "push", "-q", "origin", "HEAD:refs/heads/main");
    const c = land(here, patch, "fix: it");
    assert.equal(run(bare, "rev-parse", "main"), c);
    assert.equal(run(bare, "ls-tree", "--name-only", "main"), "a.txt\nb.txt"); // not mine.txt
    assert.equal(execFileSync("git", ["-C", bare, "show", "main:a.txt"], { encoding: "utf8" }), "one\nTWO\n\n");
    assert.equal(fs.readFileSync(path.join(here, "a.txt"), "utf8"), "half an edit\n");
    assert.equal(run(here, "rev-parse", "HEAD"), head);
    assert.throws(() => land(here, patch, "again"), /main moved/);
  } finally {
    for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(top, { recursive: true, force: true });
  }
});

test("the reviewer gets the changed files in full, and a cut one says so", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "whole-"));
  try {
    fs.writeFileSync(path.join(root, "a.ts"), "register()\n");
    fs.writeFileSync(path.join(root, "b.ts"), "x".repeat(50));
    const out = wholeFiles(root, ["a.ts", "gone.ts", "b.ts"], 20);
    assert.match(out, /<file path="a.ts">\nregister\(\)/);
    assert.match(out, /x{20}\n\[cut here: the file goes on\]/);
    assert.ok(!out.includes("gone.ts"), "a deleted file has no text to show");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("a reporter is promised a night only while the nightly release is on", () => {
  assert.match(landedText(true), /next nightly release[\s\S]*الليلة القادمة/);
  for (const off of [false, undefined]) { assert.doesNotMatch(landedText(off), /nightly|الليلة/); assert.match(landedText(off), /not live yet[\s\S]*لم تُنشر بعد/); }
});

test("an app the fixer does not know is never fixed; nmbd's doors and its report form are fenced", () => {
  assert.throws(() => appOf("mkan"));
  assert.throws(() => appOf("constructor"));
  const { fence } = appOf("nmbd");
  for (const f of ["src/lib/roles.ts", "src/components/machine/tasks/access.ts", "src/components/machine/members/actions.ts", "src/components/auth/actions/login.ts", "src/components/report-issue/report-issue.tsx"]) assert.equal(fenced([f], fence), f);
  assert.equal(fenced(["src/components/onboarding/mobile/flow.tsx"], fence), null);
});

test("node's own failures are read by name", () => {
  assert.deepEqual(tapFailures("ok 1 - fine\nnot ok 2 - a person sees it\n    not ok 1 - inner\n"), ["a person sees it", "inner"]);
  assert.deepEqual(failing({ testResults: [{ name: "/a/b.test.ts", status: "failed", assertionResults: [] }] }), ["b.test.ts did not load"]);
});

// The real thing, in the sandbox, for each app on this machine: a wrong runner or a path the sandbox hides shows here and nowhere else.
for (const [repo, file] of [["nmbd", "src/lib/roles.ts"], ["hogwarts", "src/lib/utils.ts"]])
  test(`${repo}'s own tests run in the sandbox`, { skip: !process.env.REPORTS_SLOW || !fs.existsSync(path.join(repoDir(repo), "node_modules")) }, () => {
    const w = copyOf(repo, "selftest");
    try { const bad = suite(w, appOf(repo), [file]); console.log(`${repo}: ${bad.length} failing`, bad.slice(0, 5)); assert.ok(Array.isArray(bad)); } finally { w.remove(); }
  });
