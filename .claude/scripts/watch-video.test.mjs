import assert from "node:assert/strict"
import test from "node:test"
import { changesOf, choose, clock, layout, report, seconds, wordsOf } from "./watch-video.mjs"

test("times read and print", () => {
  assert.equal(seconds("1:15"), 75); assert.equal(seconds("0:01:15.5"), 75.5); assert.equal(clock(75), "1:15.0")
  assert.throws(() => seconds("soon"))
})
test("a still video is covered evenly", () => assert.deepEqual(choose([], 0, 8, 4), [0, 2, 4, 6]))
test("a strong change is always looked at, inside the budget", () => {
  const t = choose([{ at: 7.3, score: 0.9 }, { at: 2, score: 0.1 }], 0, 60, 6)
  assert.ok(t.includes(7.3)); assert.equal(t.length, 6)
})
test("many cuts never take the whole budget", () => {
  const t = choose([...Array(200)].map((_, i) => ({ at: i / 20, score: 0.5 })), 0, 100, 20)
  assert.equal(t.length, 20); assert.ok(t.some((x) => x > 50))
})
test("ffmpeg's scores are read with the start added", () => {
  assert.deepEqual(changesOf("frame:0 pts:0 pts_time:0\nlavfi.scene_score=0.000\nframe:1 pts:1 pts_time:1.5\nlavfi.scene_score=0.41\n", 10), [{ at: 11.5, score: 0.41 }])
})
test("silence notes and repeats are dropped", () => {
  const s = (from, text) => ({ offsets: { from }, text })
  assert.deepEqual(wordsOf({ transcription: [s(0, "[MUSIC]"), s(1000, " hi"), s(2000, "hi")] }, 5), [{ at: 6, text: "hi" }])
})
test("fewer pictures are larger", () => assert.ok(layout(1).width > layout(4).width && layout(4).width > layout(9).width))
test("a video with no words says why", () => assert.match(report({ length: 1, from: 0, to: 1, size: "1x1", sheets: [], step: 0, words: { note: "the video has no sound" } }), /no sound/))
