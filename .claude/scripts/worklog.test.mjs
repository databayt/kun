import assert from "node:assert/strict"
import test from "node:test"
import { cause, close, localDay, makeSeen, take } from "./worklog.mjs"

const at = "2026-12-29T10:00:00.000Z", day = localDay(at)
const run = (lines, kun = [], ctx = {}) => {
  const days = {}, seen = makeSeen(), c = { sub: false, project: "machine", names: new Map(), entry: null, ...ctx }
  for (const l of lines) take({ timestamp: at, sessionId: "s1", entrypoint: "cli", ...l }, c, days, new Set([day]), new Set(kun), seen)
  return close(days[day] || {})
}
const say = (text, more = {}) => ({ type: "user", origin: { kind: "human" }, message: { content: text }, ...more })

test("a typed prompt counts, a notice and a meta line do not", () => {
  const d = run([say("fix it"), say("done", { origin: { kind: "task-notification" } }), say("x", { isMeta: true }), say("<command-name>")])
  assert.equal(d.terminal.prompts, 1)
})
test("a session Kun knows is Kun's, though it ran headless", () => {
  assert.deepEqual(Object.keys(run([say("hi", { entrypoint: "sdk-cli", origin: undefined })], ["s1"])), ["kun"])
})
test("a copied line counts once", () => assert.equal(run([say("hi", { uuid: "u" }), say("hi", { uuid: "u" })]).terminal.prompts, 1))
test("a message written in blocks counts its tokens once", () => {
  const m = (n) => ({ type: "assistant", message: { id: "m", usage: { output_tokens: n }, content: [] } })
  assert.equal(run([m(5), m(40), m(40)]).terminal.out_tokens, 40)
})
test("a failure is filed under its tool with a fixed label, never its text", () => {
  const d = run([
    { type: "assistant", message: { id: "m", content: [{ type: "tool_use", id: "t", name: "Bash", input: { command: "ffmpeg -i secret.mp4" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", is_error: true, content: "Exit code 1\nsecret.mp4" }] } },
  ])
  assert.deepEqual(d.terminal.errors, { Bash: { "command failed": 1 } })
  assert.equal(d.terminal.video_cmds, 1)
  assert.ok(!JSON.stringify(d).includes("secret"))
})
test("corrections, refusals and video prompts", () => {
  const d = run([say("No, wrong file"), say("لا هذا غلط"), say("watch demo.mp4"), { type: "user", toolDenialKind: "user-rejected", message: { content: [] } }])
  assert.deepEqual([d.terminal.corrections, d.terminal.video, d.terminal.refused], [2, 1, 1])
})
test("causes", () => {
  assert.equal(cause("Bash", "PreToolUse:Bash hook error"), "stopped by our hook")
  assert.equal(cause("Read", "File does not exist."), "path not found")
  assert.equal(cause("mcp__x__y", "boom"), "tool server error")
})
test("a line written before the session says where it runs is nobody's", () => {
  assert.deepEqual(run([{ type: "queue-operation", entrypoint: undefined }, say("hi")]), run([say("hi")]))
})
