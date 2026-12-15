import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { byUrgency, clean, cramped, lastJson, newFailures, remembered, startable } from "./fix.mjs";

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
