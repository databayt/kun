// node --test .claude/scripts/harvest/backstop.test.mjs — the neuron backstop's switch-off / switch-on rules.
import assert from "node:assert/strict";
import { test } from "node:test";
import { backstopStep } from "./backstop.mjs";

const now = Date.parse("2026-12-09T15:00:00Z");
const record = { switched_off_at: "2026-12-09T14:00:00.000Z", until: "2026-12-10T00:00:00.000Z", neurons: 9100 };

test("below the threshold, or an unknown count: nothing happens", () => {
  assert.deepEqual(backstopStep({ now, neurons: 8999, stop: 9000, active: true, record: null }), { action: null, record: null });
  assert.deepEqual(backstopStep({ now, neurons: null, stop: 9000, active: true, record: null }), { action: null, record: null });
});

test("at the threshold: switch off, record that we did it and until 00:00 UTC", () => {
  const s = backstopStep({ now, neurons: 9000, stop: 9000, active: true, record: null });
  assert.equal(s.action, "off");
  assert.equal(s.record.until, "2026-12-10T00:00:00.000Z");
  assert.equal(s.record.by, "harvest");
});

test("a connection a person switched off is never touched, over the threshold or not", () => {
  assert.deepEqual(backstopStep({ now, neurons: 20000, stop: 9000, active: false, record: null }), { action: null, record: null });
  assert.deepEqual(backstopStep({ now: Date.parse("2026-12-11T00:00:00Z"), neurons: 0, stop: 9000, active: false, record: null }), { action: null, record: null });
});

test("while the window stands the record is kept and nothing is flipped", () => {
  assert.deepEqual(backstopStep({ now, neurons: 9500, stop: 9000, active: false, record }), { action: null, record });
});

test("after 00:00 UTC what we switched off comes back on, once", () => {
  const later = Date.parse("2026-12-10T00:00:01Z");
  assert.deepEqual(backstopStep({ now: later, neurons: 0, stop: 9000, active: false, record }), { action: "on", record: null });
  assert.deepEqual(backstopStep({ now: later, neurons: 0, stop: 9000, active: true, record }), { action: null, record: null });
});

test("a person who switches it back on inside the window is obeyed, and it does not trip again that day", () => {
  const s = backstopStep({ now, neurons: 9500, stop: 9000, active: true, record });
  assert.equal(s.action, null);
  assert.equal(s.record.overridden, true);
  assert.equal(backstopStep({ now, neurons: 9900, stop: 9000, active: true, record: s.record }).action, null);
});
