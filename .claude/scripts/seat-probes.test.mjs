// Chat-seat readiness probes (kun#266). Run: node --test .claude/scripts/seat-probes.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const ready = join(root, ".claude/scripts/kun-ready");
const readiness = JSON.parse(readFileSync(join(root, ".claude/machine/readiness.json"), "utf8"));
const launchers = JSON.parse(readFileSync(join(root, ".claude/machine/launchers.json"), "utf8"));

function setup({ cache, marker }) {
  const home = mkdtempSync(join(tmpdir(), "seat-"));
  const dir = join(home, "cache");
  mkdirSync(dir, { recursive: true });
  if (cache) writeFileSync(join(dir, "chatgpt.json"), JSON.stringify(cache));
  if (marker) {
    mkdirSync(join(home, ".kun/seats/chatgpt"), { recursive: true });
    writeFileSync(join(home, ".kun/seats/chatgpt/marker"), marker + "\n");
  }
  return { home, dir };
}
function probe(env, id) {
  const r = spawnSync("bash", [ready, id], { encoding: "utf8", env: { ...process.env, HOME: env.home, KUN_HOME: join(env.home, ".kun"), KUN_SEAT_CACHE: env.dir } });
  return { code: r.status, out: r.stdout.trim() };
}
const now = () => new Date().toISOString();
const good = (over = {}) => ({
  via: "machine", checked_at: now(), signedIn: true, plan: "plus",
  features: { instructions: true, memory: true, projects: true },
  applied: { instructions: true, memory: true, project: true, marker: "kun:ab12cd34" },
  ...over,
});

test("missing cache fails (never n/a)", () => {
  for (const f of ["signin", "plan", "config"]) assert.equal(probe(setup({}), `seat.chatgpt.${f}`).code, 1);
});
test("stale cache fails", () => {
  const old = new Date(Date.now() - 30 * 86400e3).toISOString();
  const r = probe(setup({ cache: good({ checked_at: old }) }), "seat.chatgpt.signin");
  assert.equal(r.code, 1);
  assert.match(r.out, /refresh/);
});
test("signed in passes, signed out fails", () => {
  assert.equal(probe(setup({ cache: good() }), "seat.chatgpt.signin").code, 0);
  assert.equal(probe(setup({ cache: good({ signedIn: false }) }), "seat.chatgpt.signin").code, 1);
});
test("plan null fails, plan present passes", () => {
  assert.equal(probe(setup({ cache: good({ plan: null }) }), "seat.chatgpt.plan").code, 1);
  assert.equal(probe(setup({ cache: good() }), "seat.chatgpt.plan").code, 0);
});
test("config: marker match and all applied passes", () => {
  assert.equal(probe(setup({ cache: good(), marker: "kun:ab12cd34" }), "seat.chatgpt.config").code, 0);
});
test("config: no local marker fails", () => {
  assert.equal(probe(setup({ cache: good() }), "seat.chatgpt.config").code, 1);
});
test("config: marker mismatch fails", () => {
  const r = probe(setup({ cache: good(), marker: "kun:00000000" }), "seat.chatgpt.config");
  assert.equal(r.code, 1);
  assert.match(r.out, /brief changed/);
});
test("config: a feature the seat has but never got applied fails", () => {
  const c = good({ applied: { instructions: true, memory: false, project: true, marker: "kun:ab12cd34" } });
  const r = probe(setup({ cache: c, marker: "kun:ab12cd34" }), "seat.chatgpt.config");
  assert.equal(r.code, 1);
  assert.match(r.out, /memory/);
});
test("config: a feature the seat lacks is not required", () => {
  const c = good({ features: { instructions: true, memory: false, projects: false }, applied: { instructions: true, memory: false, project: false, marker: "kun:ab12cd34" } });
  assert.equal(probe(setup({ cache: c, marker: "kun:ab12cd34" }), "seat.chatgpt.config").code, 0);
});

test("every launcher ready id is a catalog step", () => {
  const ids = new Set(readiness.steps.map((s) => s.id));
  for (const l of launchers.launchers) for (const r of l.ready || []) assert.ok(ids.has(r), `${l.id}: ${r}`);
});
// Seat steps never gate the computer's level (the Terminal card dot shows them); a config step ships only with its task.
test("seat.* steps are ungated, and every config step has its <id>-config task", () => {
  const seats = readiness.steps.filter((s) => s.id.startsWith("seat."));
  assert.equal(seats.filter((s) => s.id.endsWith(".signin")).length, 12); // seven chats, five media sites
  const tasks = new Set(JSON.parse(readFileSync(join(root, "scripts/web/tasks/index.json"), "utf8")).map((t) => t.id));
  for (const s of seats) {
    const id = s.id.split(".")[1];
    assert.equal(s.gate, undefined, s.id);
    if (s.id.endsWith(".config")) {
      assert.equal(s.task, `${id}-config`);
      assert.ok(tasks.has(s.task), `${s.task} is in tasks/index.json`);
    }
  }
});
