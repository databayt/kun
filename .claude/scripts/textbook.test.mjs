import assert from "node:assert/strict"
import { test } from "node:test"
import { approveArgs, fromIndex, parseId, reviewOf, stepOf, toolPath, withFirst } from "./textbook.mjs"

test("only a real book id passes", () => {
  assert.deepEqual(parseId("sd-g12-arabic-grammar"), { cur: "sd", grade: "g12", subject: "arabic-grammar" })
  for (const bad of ["", null, "sd-g12-", "sd-g12-x;rm", "../sd-g12-x", "sd-g12-x --force", "sd-12-x"]) assert.equal(parseId(bad), null, String(bad))
})
test("a step starts only where no person is needed", () => {
  const step = (next, study = []) => stepOf({ id: "sd-g12-biology", next }, study)
  assert.deepEqual(step("verify"), { can: true, mode: "tick" })
  assert.equal(step("edition").why, "person")
  assert.equal(step("study").why, "study-not-open", "a new subject's lesson packs need a person's word")
  assert.equal(step("study", ["sd-g12-biology"]).mode, "study")
  assert.equal(step(null).why, "finished")
  const found = (materials, materialsWaiting) => stepOf({ id: "sd-g12-biology", next: "materials", facts: { lessons: 5, materials, materialsWaiting } }, ["sd-g12-biology"])
  assert.equal(found(1, 2).mode, "study", "two lessons still have to be searched")
  assert.equal(found(2, 3).why, "approve", "all searched: only a person is missing")
})
test("the published index gives gates as stages", () => {
  const s = { id: "sd-g12-biology", subject: "biology", title: {}, assets: { textbook: true }, gates: { book: true, structure: true, twin: false, assessment: false } }
  const [b] = fromIndex({ curricula: [{ id: "sd", grades: [{ id: "g12", subjects: [s] }] }] }, "sd")
  assert.equal(b.next, "transcribe")
  assert.deepEqual(fromIndex({ curricula: [] }, "sd"), [])
})
test("first is a queue without repeats", () => assert.deepEqual(withFirst(["a", "b"], "a"), ["b", "a"]))
test("an approval names one chapter and real link ids", () => {
  assert.deepEqual(approveArgs("c3", undefined), ["c3"])
  assert.deepEqual(approveArgs("c3", "sd-g12-biology-c3-l4-m1"), ["c3", "--drop", "sd-g12-biology-c3-l4-m1"])
  for (const [c, d] of [["", undefined], ["3"], ["c3/../x"], ["c3", "a b"], ["c3", "--apply;"], ["c3", "a,"]]) assert.throws(() => approveArgs(c, d), `${c} ${d}`)
})
test("the scripts it starts can find their tools from the app", () => {
  assert.equal(toolPath("/usr/bin:/bin", "/Users/x"), "/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/Users/x/.local/bin")
})
test("a person is asked only when unreadable print is all that holds a book back", () => {
  const gate = ["twin: 15 of 143 pages are unreadable, over 5 % — a person reviews the scan first"]
  assert.deepEqual(reviewOf({ unresolved: [], unreadable: [19, 22] }, gate), { open: [], unreadable: [19, 22], ask: true })
  assert.equal(reviewOf({ unresolved: [58], unreadable: [19] }, gate).ask, false, "a dispute is settled first")
  assert.equal(reviewOf({ unresolved: [], unreadable: [19] }, ["publish failed"]).ask, false)
  assert.equal(reviewOf({ unresolved: [], unreadable: [] }, gate), null)
  assert.equal(reviewOf(null, gate), null, "a book with no run on disk")
})
