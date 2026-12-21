// node --test scripts/machine/sales-sync-out.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOut, readOut } from "./sales-sync.mjs";

const run = (r) => () => r;

test("parseOut keeps one JSON object and nothing else", () => {
  assert.deepEqual(parseOut('{"asOf":"t","lanes":[]}\n'), { asOf: "t", lanes: [] });
  for (const bad of ["", "[]", "null", "42", "log line\n{}", "{nope", undefined]) assert.equal(parseOut(bad), null, String(bad));
});

test("readOut: the object when the script succeeds", () => {
  assert.deepEqual(readOut(run({ status: 0, stdout: '{"lanes":[{"lane":"schools"}]}' }), "/h"), { lanes: [{ lane: "schools" }] });
});

test("readOut: a failure, a timeout, a missing pnpm or garbage is null and never throws", () => {
  assert.equal(readOut(run({ status: 1, stdout: "{}" }), "/h"), null);
  assert.equal(readOut(run({ status: null, error: new Error("ETIMEDOUT"), stdout: "" }), "/h"), null);
  assert.equal(readOut(run({ status: 0, stdout: "not json" }), "/h"), null);
  assert.equal(readOut(() => { throw new Error("spawn"); }, "/h"), null);
});

test("readOut: runs hogwarts' script with --json, no shell, a 60 s timeout", () => {
  let seen;
  readOut((cmd, args, opts) => { seen = { cmd, args, opts }; return { status: 0, stdout: "{}" }; }, "/h");
  assert.equal(seen.cmd, "pnpm");
  assert.deepEqual(seen.args, ["--dir", "/h", "exec", "tsx", "scripts/funnel/out-today.ts", "--json"]);
  assert.equal(seen.opts.timeout, 60_000);
  assert.equal(seen.opts.shell, undefined);
});
