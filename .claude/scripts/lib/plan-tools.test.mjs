// node --test .claude/scripts/lib/plan-tools.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadTools, paidReady, pickTool, together, toolRule, toolsLine } from "./plan-tools.mjs";

const tools = loadTools(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../.."));
const none = () => false;
const all = () => true;

test("the video table is read, and the planner sees every name but the person's gate", () => {
  assert.ok(tools.video.shoot && tools.video.hyperframes);
  assert.match(toolsLine(tools), /video: .*shoot \(/);
  assert.doesNotMatch(toolsLine(tools), /person \(/);
  assert.equal(toolsLine({}), "");
});

test("a name outside the department's table is refused", () => {
  assert.match(pickTool("photoshop", "video", tools, all).error, /unknown tool "photoshop"/);
  assert.match(pickTool("shoot", "sales", tools, all).error, /sales has no tool table/);
  assert.match(pickTool("person", "video", tools, all).error, /unknown tool/);
  assert.match(pickTool("constructor", "video", tools, all).error, /unknown tool/);
  assert.deepEqual(pickTool(undefined, "sales", tools, all), { tool: null, note: null, owner: null });
});

test("a free tool is used as it is, and nothing is probed for it", () => {
  assert.deepEqual(pickTool("shoot", "video", tools, () => assert.fail("probed")), { tool: "shoot", note: null, owner: null });
});

test("a paid tool that is not set up gives way to the free one of the same work, and says so", () => {
  assert.deepEqual(pickTool("higgs", "video", tools, none), { tool: "gemini-web", note: "higgs is not set up here, gemini-web is used", owner: null });
  assert.equal(pickTool("epidemic", "video", tools, none).tool, null);
  assert.ok(pickTool("epidemic", "video", tools, none).owner);
});

test("spending and publishing wait for the owner", () => {
  assert.equal(pickTool("higgs", "video", tools, all).owner, "spend money");
  assert.equal(pickTool("publish", "video", tools, all).owner, "publish");
});

test("a paid tool is probed once", () => {
  let n = 0;
  const ready = paidReady("/x", () => (n++, { status: 0 }));
  assert.ok(ready("fal") && ready("fal"));
  assert.equal(n, 1);
});

test("the run is told its tool", () => {
  assert.match(toolRule("shoot", "video", tools), /Use the tool shoot: .*skill `shoot`/);
  assert.equal(toolRule(null, "video", tools), "");
});

test("side by side: both only read, or different repos", () => {
  const s = (lane, repo) => ({ lane, repo });
  assert.ok(together(s("research", "kun"), s("lookup", "kun")));
  assert.ok(together(s("build", "kun"), s("build", "mkan")));
  assert.ok(!together(s("build", "kun"), s("research", "kun")));
  assert.ok(!together(s("build", "kun"), s("build", null)));
});
