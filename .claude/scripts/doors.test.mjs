// doors.test.mjs — run: node --test .claude/scripts/doors.test.mjs   (pure: no network, no files)
import assert from "node:assert/strict"
import { test } from "node:test"
import { doorAlerts, shutDoors } from "./lib/doors.mjs"
import { realErr, runWhy } from "./lib/run-why.mjs"

const now = Date.parse("2026-12-30T12:00:00Z")
const ago = (h) => now - h * 36e5
const trust = "Ignoring 16 permissions.allow entries from .claude/settings.json and .claude/settings.local.json: this workspace has not been trusted. Run Claude Code interactively here once."

test("a door shut for two days warns and names every blocker; a younger one does not", () => {
  const f = (h) => ({ sprint: { go: false, why: "waiting: on battery", blockers: ["on battery", "low disk (3 GB free)"], lastRun: new Date(ago(h)).toISOString() } })
  assert.deepEqual(doorAlerts(shutDoors(f(72), [], now), now), { "door_shut:sprint": "Sprint tasks, 3 d: on battery, low disk (3 GB free)" })
  assert.deepEqual(doorAlerts(shutDoors(f(47), [], now), now), {})
})
test("an open door, a door that is off and an empty one say nothing", () => {
  assert.deepEqual(shutDoors({ sprint: { go: true }, pool: { on: false, blocked: { why: "x", since: 0 } }, fixes: { waiting: [] }, mkan: { parked: null } }, [], now), [])
  assert.deepEqual(shutDoors({ sprint: null, pool: { on: true, blocked: null } }, [], now), [])
})
test("pool, release and mkan each say what holds them; mkan keeps the day it was first seen", () => {
  const facts = { pool: { on: true, blocked: { why: "less than 20 GB free", since: ago(100) } }, fixes: { waiting: [new Date(ago(360)).toISOString(), new Date(ago(50)).toISOString()], shipOn: false }, mkan: { parked: "guard files changed" } }
  const first = shutDoors(facts, [], now)
  assert.equal(first.find((d) => d.id === "mkan").since, now)
  const a = doorAlerts(shutDoors(facts, [{ id: "mkan", since: ago(49) }], now), now)
  assert.deepEqual(a, { "door_shut:pool": "Free pool, 4 d: less than 20 GB free", "door_shut:release": "2 report fixes not live, 15 d: nightly release is off", "door_shut:mkan": "mkan sprints, 2 d: guard files changed" })
})
test("a run's real reason is never replaced by the trust warning", () => {
  assert.equal(runWhy({ err: trust, timedOut: true, minutes: 30 }), "stopped at the 30-minute budget")
  assert.equal(runWhy({ out: { subtype: "error_max_turns", num_turns: 41 }, err: trust, code: 1, turns: "40" }), "stopped at the 40-turn budget")
  assert.equal(runWhy({ err: `${trust}\nAPI Error: 500`, code: 1 }), "API Error: 500")
  assert.equal(runWhy({ err: trust, code: 1 }), "no output (exit 1)")
  assert.equal(runWhy({ out: { result: "done" }, err: "x" }), "done")
  assert.equal(realErr(trust), "")
})
