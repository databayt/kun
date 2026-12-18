// The gateway probe is asked again before "down" is written: a harvest that lands in a restart would
// otherwise keep the pool out of every fallback for 30 minutes (databayt/kun#481).
import assert from "node:assert/strict";
import { test } from "node:test";
import { settledStatus } from "./gateway.mjs";

const script = (answers) => {
  const calls = { probes: 0, waits: [] };
  return { calls, probe: () => answers[Math.min(calls.probes++, answers.length - 1)], wait: async (ms) => void calls.waits.push(ms) };
};

test("ok is taken at once, with no wait", async () => {
  const s = script(["ok"]);
  assert.equal(await settledStatus(s.probe, { wait: s.wait }), "ok");
  assert.deepEqual([s.calls.probes, s.calls.waits], [1, []]);
});

test("missing is taken at once: nothing is installed, so waiting cannot help", async () => {
  const s = script(["missing"]);
  assert.equal(await settledStatus(s.probe, { wait: s.wait }), "missing");
  assert.equal(s.calls.probes, 1);
});

test("a restart is waited out: down, down, ok reads ok", async () => {
  const s = script(["down", "down", "ok"]);
  assert.equal(await settledStatus(s.probe, { tries: 4, delayMs: 10, wait: s.wait }), "ok");
  assert.deepEqual([s.calls.probes, s.calls.waits], [3, [10, 10]]);
});

test("a gateway that stays down is down after `tries` probes, with no wait after the last", async () => {
  const s = script(["down"]);
  assert.equal(await settledStatus(s.probe, { tries: 4, delayMs: 10, wait: s.wait }), "down");
  assert.deepEqual([s.calls.probes, s.calls.waits], [4, [10, 10, 10]]);
});

test("the defaults wait long enough for OmniRoute to start (at least 30 s in all)", async () => {
  const s = script(["down"]);
  await settledStatus(s.probe, { wait: s.wait });
  assert.ok(s.calls.waits.reduce((a, b) => a + b, 0) >= 30_000);
});
