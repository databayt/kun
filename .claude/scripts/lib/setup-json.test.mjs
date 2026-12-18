// node --test .claude/scripts/lib/setup-json.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mcpHere, merge } from "./setup-json.mjs";

const HELPER = path.join(path.dirname(fileURLToPath(import.meta.url)), "setup-json.mjs");
const run = (...args) => spawnSync(process.execPath, [HELPER, ...args], { encoding: "utf8" });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "setup-json-"));
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const exists = (p) => fs.existsSync(p);

// ── merge ──
test("merge keeps personal top-level keys and the engine's keys win", () => {
  const d = tmp();
  put(path.join(d, "src.json"), JSON.stringify({ hooks: { a: 1 }, env: { X: "engine" } }));
  put(path.join(d, "settings.json"), JSON.stringify({ model: "opus", voice: true, env: { X: "mine", Y: "2" } }));
  const r = run("merge", path.join(d, "src.json"), path.join(d, "settings.json"));
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(fs.readFileSync(path.join(d, "settings.json"), "utf8"));
  assert.deepEqual(out, { hooks: { a: 1 }, env: { X: "engine" }, model: "opus", voice: true });
  assert.deepEqual(Object.keys(out), ["hooks", "env", "model", "voice"], "engine keys first, personal keys after");
  assert.ok(!exists(path.join(d, "settings.json.tmp")), "no temp file left");
  assert.equal(fs.readdirSync(d).filter((f) => f.includes(".bak-")).length, 0, "a readable file needs no backup");
});

test("merge creates settings.json when none exists, ASCII-escaped with a trailing newline", () => {
  const d = tmp();
  put(path.join(d, "src.json"), JSON.stringify({ greeting: "مرحبا é" }));
  assert.equal(run("merge", path.join(d, "src.json"), path.join(d, "settings.json")).status, 0);
  assert.equal(
    fs.readFileSync(path.join(d, "settings.json"), "utf8"),
    '{\n  "greeting": "\\u0645\\u0631\\u062d\\u0628\\u0627 \\u00e9"\n}\n',
  );
});

test("merge backs up unreadable old settings, then the engine copy wins", () => {
  const d = tmp();
  put(path.join(d, "src.json"), JSON.stringify({ hooks: {} }));
  put(path.join(d, "settings.json"), "{ not json, my own notes");
  const r = run("merge", path.join(d, "src.json"), path.join(d, "settings.json"));
  assert.equal(r.status, 0, r.stderr);
  const baks = fs.readdirSync(d).filter((f) => f.startsWith("settings.json.bak-"));
  assert.equal(baks.length, 1);
  assert.equal(fs.readFileSync(path.join(d, baks[0]), "utf8"), "{ not json, my own notes");
  assert.match(r.stdout, /^backup .*settings\.json\.bak-/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, "settings.json"), "utf8")), { hooks: {} });
});

test("merge: a second unreadable file in the same second gets its own backup", () => {
  const d = tmp();
  put(path.join(d, "src.json"), "{}");
  for (let i = 0; i < 2; i++) {
    put(path.join(d, "settings.json"), `broken ${i}`);
    assert.equal(run("merge", path.join(d, "src.json"), path.join(d, "settings.json")).status, 0);
  }
  assert.equal(fs.readdirSync(d).filter((f) => f.includes(".bak-")).length, 2);
});

test("merge reads a settings.json with a UTF-8 BOM as valid, keeping its personal keys", () => {
  const d = tmp();
  put(path.join(d, "src.json"), JSON.stringify({ hooks: {} }));
  put(path.join(d, "settings.json"), "\ufeff" + JSON.stringify({ model: "opus" }));
  assert.equal(run("merge", path.join(d, "src.json"), path.join(d, "settings.json")).status, 0);
  assert.equal(fs.readdirSync(d).filter((f) => f.includes(".bak-")).length, 0);
  const text = fs.readFileSync(path.join(d, "settings.json"), "utf8");
  assert.ok(!text.startsWith("\ufeff"));
  assert.deepEqual(JSON.parse(text), { hooks: {}, model: "opus" });
});

test("merge fails (and touches nothing) when the engine file is unreadable", () => {
  const d = tmp();
  put(path.join(d, "src.json"), "nope");
  put(path.join(d, "settings.json"), '{"model":"opus"}');
  assert.notEqual(run("merge", path.join(d, "src.json"), path.join(d, "settings.json")).status, 0);
  assert.equal(fs.readFileSync(path.join(d, "settings.json"), "utf8"), '{"model":"opus"}');
});

// ── valid ──
test("valid: true for JSON and for a BOM file, false for broken or empty files", () => {
  const d = tmp();
  put(path.join(d, "ok.json"), '{"a":1}');
  put(path.join(d, "bom.json"), "\ufeff[1,2]");
  put(path.join(d, "bad.json"), '{"a":');
  put(path.join(d, "empty.json"), "");
  assert.equal(run("valid", path.join(d, "ok.json")).status, 0);
  assert.equal(run("valid", path.join(d, "bom.json")).status, 0);
  assert.equal(run("valid", path.join(d, "bad.json")).status, 1);
  assert.equal(run("valid", path.join(d, "empty.json")).status, 1);
  assert.equal(run("valid", path.join(d, "missing.json")).status, 1);
});

// ── prune ──
function pruneFixture() {
  const kun = tmp();
  const claude = tmp();
  put(path.join(kun, ".claude/skills/keep/SKILL.md"), "k");
  put(path.join(kun, ".claude/agents/a.md"), "a");
  put(path.join(kun, ".claude/agents/_index.md"), "i");
  put(path.join(kun, ".claude/workflows/w.js"), "w");
  put(path.join(kun, ".claude/rules-global/r.md"), "r");
  put(path.join(claude, "skills/keep/SKILL.md"), "k");
  put(path.join(claude, "skills/gone/SKILL.md"), "g");
  put(path.join(claude, "skills/personal/SKILL.md"), "p");
  put(path.join(claude, "agents/old.md"), "o");
  put(path.join(claude, "agents/mine.md"), "m");
  put(path.join(claude, "rules/old-rule.md"), "r");
  put(path.join(claude, "workflows/old.js"), "w");
  return { kun, claude, manifest: path.join(claude, ".kun-manifest.json") };
}

test("prune removes only manifest-listed items that left the source, and writes the manifest", () => {
  const { kun, claude, manifest } = pruneFixture();
  put(manifest, JSON.stringify({ skills: ["keep", "gone"], agents: ["old.md", "a.md"], workflows: ["old.js"], rules: ["old-rule.md"] }));
  const r = run("prune", kun, claude, manifest);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), ["4", "skills/gone", "agents/old.md", "workflows/old.js", "rules/old-rule.md"]);
  assert.ok(exists(path.join(claude, "skills/keep")));
  assert.ok(exists(path.join(claude, "skills/personal")), "personal skill is not in the manifest");
  assert.ok(exists(path.join(claude, "agents/mine.md")));
  assert.ok(!exists(path.join(claude, "skills/gone")));
  assert.ok(!exists(path.join(claude, "agents/old.md")));
  const m = JSON.parse(fs.readFileSync(manifest, "utf8"));
  assert.equal(m.schema, 1);
  assert.match(m.ts, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.deepEqual(m.skills, ["keep"]);
  assert.deepEqual(m.agents, ["_index.md", "a.md"]);
  assert.deepEqual(m.workflows, ["w.js"]);
  assert.deepEqual(m.rules, ["r.md"]);
  assert.ok(!exists(manifest + ".tmp"));
});

test("prune drops a domain-rule folder that left rules-global and records the ones still shipped", () => {
  const { kun, claude, manifest } = pruneFixture();
  put(path.join(kun, ".claude/rules-global/next-16/a.md"), "a");
  put(path.join(claude, "rules/next-16/a.md"), "a");
  put(path.join(claude, "rules/gone-domain/b.md"), "b");
  put(path.join(claude, "rules/my-domain/c.md"), "c");
  put(manifest, JSON.stringify({ rule_dirs: ["next-16", "gone-domain"] }));
  const r = run("prune", kun, claude, manifest);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), ["1", "rules/gone-domain"]);
  assert.ok(exists(path.join(claude, "rules/next-16/a.md")));
  assert.ok(exists(path.join(claude, "rules/my-domain/c.md")), "a personal folder is not in the manifest");
  assert.deepEqual(JSON.parse(fs.readFileSync(manifest, "utf8")).rule_dirs, ["next-16"]);
});

test("prune on the first run (no manifest) removes nothing and writes one", () => {
  const { kun, claude, manifest } = pruneFixture();
  const r = run("prune", kun, claude, manifest);
  assert.equal(r.stdout.trim(), "0");
  assert.ok(exists(path.join(claude, "skills/gone")));
  assert.ok(exists(manifest));
});

test("prune with an unreadable manifest removes nothing", () => {
  const { kun, claude, manifest } = pruneFixture();
  put(manifest, "{broken");
  assert.equal(run("prune", kun, claude, manifest).stdout.trim(), "0");
  assert.ok(exists(path.join(claude, "skills/gone")));
});

test("prune never leaves the base folder, even if the manifest says so", () => {
  const { kun, claude, manifest } = pruneFixture();
  put(path.join(claude, "outside.md"), "x");
  put(manifest, JSON.stringify({ rules: ["../outside.md"] }));
  run("prune", kun, claude, manifest);
  assert.ok(exists(path.join(claude, "outside.md")));
});

// ── disabled ──
test("disabled removes the skill, agent and rule a person turned off", () => {
  const claude = tmp();
  put(path.join(claude, "skills/foo/SKILL.md"), "s");
  put(path.join(claude, "skills/bar/SKILL.md"), "s");
  put(path.join(claude, "agents/baz.md"), "a");
  put(path.join(claude, "rules/qux.md"), "r");
  put(path.join(claude, "skills/Upper/SKILL.md"), "s");
  const f = path.join(tmp(), "disabled.json");
  put(f, JSON.stringify({ disabled: { "skill:foo": true, "agent:baz": 1, "skill:Upper": 1, "tool:x": 1, nocolon: 1 }, removed: ["rule:qux", "skill:../etc", "skill:missing"] }));
  const r = run("disabled", f, claude);
  assert.equal(r.stdout.trim(), "3");
  assert.ok(!exists(path.join(claude, "skills/foo")));
  assert.ok(!exists(path.join(claude, "agents/baz.md")));
  assert.ok(!exists(path.join(claude, "rules/qux.md")));
  assert.ok(exists(path.join(claude, "skills/bar")), "not listed");
  assert.ok(exists(path.join(claude, "skills/Upper")), "ids are lower-case plain names only");
});

test("disabled with a missing or unreadable file prints 0 and changes nothing", () => {
  const claude = tmp();
  put(path.join(claude, "skills/foo/SKILL.md"), "s");
  const bad = path.join(tmp(), "disabled.json");
  put(bad, "{oops");
  assert.equal(run("disabled", bad, claude).stdout.trim(), "0");
  assert.equal(run("disabled", path.join(tmp(), "none.json"), claude).stdout.trim(), "0");
  assert.ok(exists(path.join(claude, "skills/foo")));
});

// ── uninstall ──
test("uninstall removes what the manifest lists, then the manifest, and leaves personal items", () => {
  const claude = tmp();
  put(path.join(claude, "skills/eng/SKILL.md"), "s");
  put(path.join(claude, "skills/mine/SKILL.md"), "s");
  put(path.join(claude, "agents/eng.md"), "a");
  put(path.join(claude, "agents/mine.md"), "a");
  put(path.join(claude, "workflows/w.js"), "w");
  put(path.join(claude, "rules/r.md"), "r");
  put(path.join(claude, "settings.json"), "{}");
  const manifest = path.join(claude, ".kun-manifest.json");
  put(path.join(claude, "rules/next-16/a.md"), "a");
  put(manifest, JSON.stringify({ skills: ["eng", "../x", "absent"], agents: ["eng.md"], workflows: ["w.js"], rules: ["r.md"], rule_dirs: ["next-16"] }));
  const r = run("uninstall", claude, manifest);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), ["5", "skills/eng", "agents/eng.md", "workflows/w.js", "rules/r.md", "rules/next-16"]);
  assert.ok(!exists(path.join(claude, "rules/next-16")));
  assert.ok(!exists(manifest));
  assert.ok(exists(path.join(claude, "skills/mine")));
  assert.ok(exists(path.join(claude, "agents/mine.md")));
  assert.ok(exists(path.join(claude, "settings.json")));
});

test("uninstall with an unreadable manifest reports ERR and keeps everything", () => {
  const claude = tmp();
  put(path.join(claude, "skills/eng/SKILL.md"), "s");
  const manifest = path.join(claude, ".kun-manifest.json");
  put(manifest, "{broken");
  const r = run("uninstall", claude, manifest);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), "ERR unreadable manifest");
  assert.ok(exists(manifest) && exists(path.join(claude, "skills/eng")));
});

// ── arguments ──
test("a path with a space and a colon-free argument list reach the helper intact", () => {
  const d = path.join(tmp(), "Test User");
  put(path.join(d, "src.json"), '{"a":1}');
  assert.equal(run("merge", path.join(d, "src.json"), path.join(d, "settings.json")).status, 0);
  assert.ok(exists(path.join(d, "settings.json")));
});

test("an unknown subcommand or missing arguments exit non-zero", () => {
  assert.notEqual(run("bogus").status, 0);
  assert.notEqual(run("merge", "only-one").status, 0);
});

const CATALOG = { mcpServers: {
  gh: { command: "npx", args: ["-y", "x"], description: "d" },
  chrome: { command: "/Users/abdout/.claude/bin/chrome-devtools-mcp.sh" },
  support: { command: "node", args: ["/Users/abdout/kun/scripts/support/mcp.mjs"] },
  memory: { command: "/Applications/Kun.app/Contents/MacOS/machine", args: ["--mcp", "memory"] },
  blender: { command: "/Users/abdout/kun/.claude/scripts/blender.sh", args: ["mcp"] },
  kun: { type: "http", url: "https://kun.databayt.org/api/mcp" },
} };

test("mcp: Windows gets commands it can start, and no server whose program is missing", () => {
  const env = { LOCALAPPDATA: "C:\\Users\\Test User\\AppData\\Local", ProgramFiles: "C:\\Program Files" };
  const here = (found) => mcpHere(CATALOG, { platform: "win32", home: "C:\\Users\\Test User", env, exists: (p) => found.some((f) => p.endsWith(f)) }).mcpServers;
  const s = here(["Git/bin/bash.exe", "Kun/machine.exe"]);
  assert.deepEqual([s.gh.command, ...s.gh.args], ["cmd", "/c", "npx", "-y", "x"]);
  assert.deepEqual([s.chrome.command, ...s.chrome.args], ["C:/Program Files/Git/bin/bash.exe", "C:/Users/Test User/.claude/bin/chrome-devtools-mcp.sh"]);
  assert.deepEqual(s.support.args, ["C:/Users/Test User/kun/scripts/support/mcp.mjs"]);
  assert.equal(s.memory.command, "C:/Users/Test User/AppData/Local/Kun/machine.exe");
  assert.equal(s.blender, undefined);
  assert.deepEqual(s.kun, CATALOG.mcpServers.kun);
  assert.equal(here([]).memory, undefined);
});

test("mcp: the owner's Mac gets the catalog unchanged, and the catalog itself is never edited", () => {
  const before = JSON.stringify(CATALOG);
  assert.deepEqual(mcpHere(CATALOG, { platform: "darwin", home: "/Users/abdout" }), CATALOG);
  mcpHere(CATALOG, { platform: "win32", home: "C:/u", env: {}, exists: () => true });
  assert.equal(JSON.stringify(CATALOG), before);
});

test("merge: a teammate gets their own folders and never the owner's GitHub name; the owner keeps both", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kun-home-"));
  const src = path.join(dir, "engine.json"), dst = path.join(dir, "settings.json");
  fs.writeFileSync(src, JSON.stringify({ env: { OSS_PATH: "/Users/abdout/oss", GITHUB_USER: "abdout", OTHER: "/Users/abdoutx/a" } }));
  merge(src, dst, () => {}, "C:\\Users\\Test User");
  assert.deepEqual(JSON.parse(fs.readFileSync(dst, "utf8")).env, { OSS_PATH: "C:/Users/Test User/oss", OTHER: "/Users/abdoutx/a" });
  merge(src, dst, () => {}, "/Users/abdout");
  assert.equal(JSON.parse(fs.readFileSync(dst, "utf8")).env.GITHUB_USER, "abdout");
  fs.rmSync(dir, { recursive: true });
});
