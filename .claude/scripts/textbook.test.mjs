import assert from "node:assert/strict"
import { test } from "node:test"
import { fromIndex, parseId, stepOf, withFirst } from "./textbook.mjs"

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
})
test("the published index gives gates as stages", () => {
  const s = { id: "sd-g12-biology", subject: "biology", title: {}, assets: { textbook: true }, gates: { book: true, structure: true, twin: false, assessment: false } }
  const [b] = fromIndex({ curricula: [{ id: "sd", grades: [{ id: "g12", subjects: [s] }] }] }, "sd")
  assert.equal(b.next, "transcribe")
  assert.deepEqual(fromIndex({ curricula: [] }, "sd"), [])
})
test("first is a queue without repeats", () => assert.deepEqual(withFirst(["a", "b"], "a"), ["b", "a"]))
