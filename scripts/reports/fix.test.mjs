import assert from "node:assert/strict";
import { test } from "node:test";

import { byUrgency, clean, lastJson, newFailures } from "./fix.mjs";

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
