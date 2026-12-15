import assert from "node:assert/strict";
import { test } from "node:test";

import { goldOf, modelText, score } from "./replay.mjs";

test("gold: one class per number, `also` widens it", () => {
  const m = goldOf({ labels: { bug: [1], spam: [2] }, also: { 1: ["bug", "support"] } });
  assert.deepEqual([m.get(1), m.get(2)], [["bug", "support"], ["spam"]]);
});

test("the model text has words, path and role from both writers, no id", () => {
  for (const dash of ["", "- "]) {
    const t = modelText(`لا يعمل\n\n---\n\n${dash}**Page**: \`https://demo.balqalam.com/ar/exams?x=1\`\n${dash}**Reporter**: team · TEACHER (id:abc…)`);
    assert.equal(t, "لا يعمل\n\nPage: /ar/exams\nRole: TEACHER");
  }
});

test("score: a real report at spam 9 is the one that counts", () => {
  const s = score([
    { n: 1, want: ["bug"], got: "spam", confidence: 9 },
    { n: 2, want: ["spam"], got: "spam", confidence: 10 },
    { n: 3, want: ["support"], got: "question", confidence: 8 },
    { n: 4, want: ["bug"], got: "support", confidence: 7 },
    { n: 5, want: ["bug"], error: "x" },
  ]);
  assert.deepEqual([s.realRejected, s.spamCaught, s.supportRight, s.answered], [[1], 100, 50, 4]);
});
