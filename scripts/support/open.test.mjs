// Tests of open.mjs: the free-pool lane against a fake gateway child process (gateway-stub.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { runOpen, isOpenModel } from "./open.mjs";
import { runLane } from "./lib.mjs";

const STUB = new URL("./gateway-stub.mjs", import.meta.url).pathname;
const OPEN = new URL("./open.mjs", import.meta.url).pathname;

async function gateway(cfg) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "open-"));
  const cf = path.join(dir, "cfg.json"), lf = path.join(dir, "log.jsonl");
  fs.writeFileSync(cf, JSON.stringify(cfg)); fs.writeFileSync(lf, "");
  const child = spawn(process.execPath, [STUB, cf, lf], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise((res) => child.stdout.on("data", (d) => { const m = /PORT (\d+)/.exec(String(d)); if (m) res(Number(m[1])); }));
  const log = () => fs.readFileSync(lf, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { url: "http://127.0.0.1:" + port, dir, log, set: (c) => fs.writeFileSync(cf, JSON.stringify(c)), stop: () => child.kill() };
}

test("falls through on 429, an empty answer and a reasoning-only answer, and sends no tools field", async () => {
  const g = await gateway({ "a/m1": { status: 429 }, "a/m2": { content: "   " }, "a/m3": { content: null, reasoning: "thinking..." }, "a/m4": { content: "<think>x</think>تمام" } });
  const state = path.join(g.dir, "state"); process.env.SUPPORT_STATE_DIR = state;
  try {
    const r = await runOpen("نص تجريبي مخترع", { stage: "draft", models: ["a/m1", "a/m2", "a/m3", "a/m4"], url: g.url, key: "k-test", timeout: 5000 });
    assert.equal(r.ok, true); assert.equal(r.model, "a/m4"); assert.equal(r.text, "تمام");
    assert.deepEqual(r.tried.map((x) => x.status), [429, "empty", "empty", 200]);
    const log = g.log();
    assert.equal(log.length, 4);
    for (const l of log) { assert.equal(l.hasTools, false); assert.deepEqual(l.keys.sort(), ["max_tokens", "messages", "model", "stream", "temperature"]); assert.equal(l.auth, true); assert.equal(l.path, "/v1/chat/completions"); }
    const use = fs.readFileSync(path.join(state, "open-usage.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(use.length, 4); assert.equal(use[3].model, "a/m4"); assert.equal(use[3].stage, "draft"); assert.deepEqual(use[3].tokens, { prompt: 11, completion: 7 });
    assert.ok(!JSON.stringify(use).includes("تجريبي") && !JSON.stringify(use).includes("k-test"), "usage holds no text and no key");
  } finally { g.stop(); delete process.env.SUPPORT_STATE_DIR; }
});

test("a timeout moves on to the next model; all failing returns ok:false with every model named", async () => {
  const g = await gateway({ "a/slow": { delayMs: 1500, content: "late" }, "a/ok": { content: "fine" } });
  process.env.SUPPORT_STATE_DIR = path.join(g.dir, "state");
  try {
    const r = await runOpen("p", { models: ["a/slow", "a/ok"], url: g.url, key: "k", timeout: 300 });
    assert.equal(r.model, "a/ok"); assert.equal(r.tried[0].status, "timeout");
    g.set({ "*": { status: 500 } });
    const bad = await runOpen("p", { models: ["a/x", "a/y"], url: g.url, key: "k", timeout: 2000 });
    assert.equal(bad.ok, false); assert.match(bad.error, /every open model failed \(x 500, y 500\)/);
  } finally { g.stop(); delete process.env.SUPPORT_STATE_DIR; }
});

test("gemini, dva, claude, auto and combo ids are refused before any request", async () => {
  for (const id of ["gemini/gemini-2.5-flash", "dva/claude-opus-5-high", "auto/best-free", "code", "anthropic/claude-sonnet"]) assert.equal(isOpenModel(id), false, id);
  assert.equal(isOpenModel("openrouter/google/gemma-4-31b-it:free"), true);
  assert.equal(isOpenModel("cloudflare-ai/@cf/qwen/qwen2.5-coder-32b-instruct"), true);
  const g = await gateway({ "*": { content: "x" } });
  try {
    const r = await runOpen("p", { models: ["gemini/gemini-2.5-flash", "code"], url: g.url, key: "k" });
    assert.equal(r.ok, false); assert.match(r.error, /no open-weight model/); assert.equal(g.log().length, 0);
  } finally { g.stop(); }
});

test("no key and no list are clean failures", async () => {
  const old = process.env.KUN_POOL_KEY; process.env.KUN_POOL_KEY = "";
  try { assert.equal((await runOpen("p", { models: ["a/m"], key: "" })).ok, false); } finally { if (old === undefined) delete process.env.KUN_POOL_KEY; else process.env.KUN_POOL_KEY = old; }
});

test("runLane('open') is the one door: off in engine.json = nothing is sent; on = open.mjs runs and returns the model", async () => {
  const g = await gateway({ "a/m1": { status: 429 }, "a/m2": { content: "رد مخترع" } });
  const kun = path.join(g.dir, "kun"); fs.mkdirSync(path.join(kun, ".claude"), { recursive: true });
  const call = (open, models) => {
    fs.writeFileSync(path.join(kun, ".claude/engine.json"), JSON.stringify({ jobs: { $support: { ...(open === undefined ? {} : { open }) } } }));
    const code = `const { runLane } = await import(${JSON.stringify(new URL("./lib.mjs", import.meta.url).href)}); console.log(JSON.stringify(runLane("open", "سؤال مخترع", { stage: "draft", models: ${JSON.stringify(models)}, timeout: 20000 })));`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env: { ...process.env, KUN_DIR: kun, KUN_POOL_URL: g.url, KUN_POOL_KEY: "k-test", SUPPORT_STATE_DIR: path.join(g.dir, "state") } });
    return JSON.parse(r.stdout.trim().split("\n").pop());
  };
  try {
    for (const off of [undefined, false]) { const r = call(off, ["a/m2"]); assert.equal(r.ok, false); assert.match(r.error, /open models are off/); }
    assert.equal(g.log().length, 0, "nothing reached the pool while off");
    const r = call(true, ["a/m1", "a/m2"]);
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.model, "a/m2"); assert.equal(r.text, "رد مخترع");
    assert.equal(call(true, ["gemini/x"]).ok, false);
    assert.ok(g.log().every((l) => !l.hasTools));
  } finally { g.stop(); }
});
