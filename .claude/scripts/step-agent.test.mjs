import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptanceOf, agentTask, answerOf, pickAgent, runAgent, verdictOf } from "./lib/step-agent.mjs";

test("only a step that reads may name another agent", () => {
  assert.deepEqual(pickAgent("Codex", "research"), { agent: "codex" });
  assert.deepEqual([pickAgent(null, "build"), pickAgent("claude", "build")], [{ agent: null }, { agent: null }]);
  assert.match(pickAgent("codex", "build").error, /may only read/);
  assert.match(pickAgent("hermes", "lookup").error, /unknown agent/);
  assert.match(pickAgent("constructor", "lookup").error, /unknown agent/);
});

test("the answer is what the agent said last, in either stream", () => {
  const codex = ['{"type":"item.completed","item":{"type":"agent_message","text":"looking"}}', "noise", '{"type":"item.completed","item":{"type":"command_execution","text":"x"}}', '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'].join("\n");
  assert.equal(answerOf("codex", codex), "done");
  assert.equal(answerOf("opencode", '{"type":"text","part":{"text":"yes"}}\n{"type":"step_finish","part":{}}'), "yes");
  assert.equal(answerOf("codex", ""), "");
});

test("the proof holds only when the last line says so", () => {
  assert.deepEqual(verdictOf("Safe.\n\nACCEPTANCE: met"), { met: true, text: "Safe." });
  assert.deepEqual(verdictOf("Safe.\n**ACCEPTANCE: met**\n"), { met: true, text: "Safe." });
  assert.equal(verdictOf("Safe.\nACCEPTANCE: not met, no test").met, false);
  assert.match(verdictOf("Safe.\nACCEPTANCE: not met, no test").text, /no test/);
  assert.equal(verdictOf("ACCEPTANCE: met\nbut then more").met, false);
  assert.equal(verdictOf("Safe.").met, false);
  assert.equal(acceptanceOf("x\n## Acceptance\n- [ ] a note\n"), "a note");
});

test("a run is read only, in the step's folder, and one that fails says why", () => {
  let seen;
  const say = (o) => (cmd, args, opts) => ((seen = { cmd, args, opts }), o);
  const good = { status: 0, stdout: '{"type":"item.completed","item":{"type":"agent_message","text":"ok\\nACCEPTANCE: met"}}' };
  assert.deepEqual(runAgent("codex", agentTask("Look", "a note"), "/repo", say(good)), { ok: true, result: "ok", met: true, models: ["Codex"] });
  assert.equal(seen.args[seen.args.indexOf("--sandbox") + 1], "read-only");
  assert.deepEqual([seen.opts.cwd, seen.opts.env.PWD], ["/repo", "/repo"]);
  runAgent("opencode", "-x", "/repo", say(good));
  assert.deepEqual(seen.args.slice(-4), ["--agent", "plan", "--", "-x"]);
  assert.match(runAgent("codex", "x", "/", say({ error: { code: "ENOENT" } })).why, /not installed/);
  assert.match(runAgent("codex", "x", "/", say({ status: 1, stdout: "" })).why, /no answer/);
});
