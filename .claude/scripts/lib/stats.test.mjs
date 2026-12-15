import assert from "node:assert/strict"
import { test } from "node:test"
import { median, percentile, wilson } from "./stats.mjs"

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} is not ${b}`)

test("wilson matches the intervals the hogwarts funnel metrics file holds", () => {
  const two = wilson(2, 3)
  near(two.lo, 0.20765)
  near(two.hi, 0.93851)
  near(wilson(3, 3).lo, 0.43849)
  assert.equal(wilson(3, 3).hi, 1)
  near(wilson(0, 2).hi, 0.65763)
  assert.equal(wilson(0, 2).lo, 0)
})
test("wilson narrows as n grows, and no tries is null", () => {
  const width = (r) => r.hi - r.lo
  assert.ok(width(wilson(20, 100)) < width(wilson(2, 10)))
  assert.equal(wilson(0, 0), null)
})
test("wilson refuses impossible counts", () => {
  for (const [k, n] of [[3, 2], [-1, 2], [0.5, 2]]) assert.throws(() => wilson(k, n), RangeError)
})
test("median and percentile", () => {
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([4, 1, 2, 3]), 2.5)
  assert.equal(median([]), null)
  assert.equal(percentile([0, 10], 0.9), 9)
})
