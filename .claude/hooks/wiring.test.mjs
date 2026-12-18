// Every hook wired in settings.json, fired the way Claude Code fires it: the command string, in bash, with the
// event's JSON on stdin. Runs on the Mac and on Windows CI (Git Bash), where nothing proved it before 2026-12-18.
// Run: node --test .claude/hooks/wiring.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const HOOKS = path.dirname(fileURLToPath(import.meta.url));
const KUN = path.resolve(HOOKS, "../..");
const settings = JSON.parse(fs.readFileSync(path.join(KUN, ".claude/settings.json"), "utf8"));
const slash = (p) => p.replaceAll("\\", "/");

// A teammate's computer: the hooks in ~/.claude/hooks, a project that has none of its own. The space is on purpose.
const root = fs.mkdtempSync(path.join(os.tmpdir(), "kun hooks "));
const home = path.join(root, "home");
const project = path.join(root, "project");
fs.mkdirSync(path.join(home, ".claude/hooks"), { recursive: true });
fs.mkdirSync(project);
for (const f of fs.readdirSync(HOOKS).filter((f) => f.endsWith(".sh") && !f.endsWith(".test.sh")))
  fs.copyFileSync(path.join(HOOKS, f), path.join(home, ".claude/hooks", f));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const env = { ...process.env, HOME: slash(home), USERPROFILE: home, CLAUDE_PROJECT_DIR: slash(project), KUN_DIR: slash(KUN), GH_TOKEN: "", GITHUB_TOKEN: "" };
delete env.KUN_HEADLESS;

function fire(command, payload, extra = {}) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const c = spawn("bash", ["-c", command], { env: { ...env, ...extra }, cwd: project });
    let out = "";
    let err = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (err += d));
    c.stdin.on("error", () => {}); // a hook that does not read its input closes it early
    c.on("close", (code) => resolve({ code, out, err, ms: Date.now() - t0 }));
    c.stdin.end(JSON.stringify(payload));
  });
}

const base = { session_id: "wiring-test", transcript_path: "", cwd: slash(project) };
const shell = (tool, command) => ({ ...base, hook_event_name: "PreToolUse", tool_name: tool, tool_input: { command } });
const PAYLOAD = {
  SessionStart: { ...base, hook_event_name: "SessionStart", source: "startup" },
  UserPromptSubmit: { ...base, hook_event_name: "UserPromptSubmit", prompt: "fix the admission block in hogwarts" },
  ConfigChange: { ...base, hook_event_name: "ConfigChange" },
  Stop: { ...base, hook_event_name: "Stop", stop_hook_active: false },
};
const payloadFor = (event, matcher) =>
  PAYLOAD[event] ?? {
    ...base,
    hook_event_name: event,
    tool_name: matcher.split("|")[0],
    tool_input: { command: "git status", file_path: slash(path.join(project, "a.md")), prompt: "look", subagent_type: "Explore", description: "look" },
    tool_response: {},
  };

const wired = Object.entries(settings.hooks).flatMap(([event, groups]) =>
  groups.flatMap((g) => g.hooks.map((h) => ({ event, matcher: g.matcher ?? "*", command: h.command }))),
);
const nameOf = (h) => h.command.match(/hooks\/([a-z-]+)\.sh/)?.[1] ?? h.command.slice(0, 40);

test("every wired hook runs here and lets harmless work through", async (t) => {
  const runs = await Promise.all(wired.map(async (h) => ({ h, r: await fire(h.command, payloadFor(h.event, h.matcher)) })));
  for (const { h, r } of runs) {
    t.diagnostic(`${h.event} ${nameOf(h)}: exit ${r.code}, ${r.ms} ms`);
    assert.equal(r.code, 0, `${nameOf(h)}: exit ${r.code}\n${r.err}`);
    assert.doesNotMatch(r.err, /command not found|No such file|syntax error|SyntaxError|Traceback/, nameOf(h));
  }
});

test("a guard on shell commands covers the PowerShell tool as well as Bash", () => {
  for (const groups of Object.values(settings.hooks))
    for (const g of groups) {
      const tools = g.matcher?.split("|") ?? [];
      if (tools.includes("Bash")) assert.ok(tools.includes("PowerShell"), g.hooks[0].command);
    }
});

const guard = (name) => wired.find((h) => nameOf(h) === name).command;

test("destructive commands are blocked in both shells, and close cousins are not", async () => {
  const blocked = [
    ["Bash", "rm -rf ~"],
    ["Bash", "git reset --hard"],
    ["Bash", "git push --force origin main"],
    ["Bash", "npx prisma migrate reset"],
    ["PowerShell", "Remove-Item -Recurse -Force C:\\"],
    ["PowerShell", "Remove-Item $HOME -Recurse"],
    ["PowerShell", "Remove-Item -Path $env:USERPROFILE -Recurse -Force"],
    ["PowerShell", "rm -r -fo *"],
    ["PowerShell", "git clean -fd"],
  ];
  const allowed = [
    ["Bash", "rm -rf node_modules"],
    ["Bash", "rm -rf .next"],
    ["Bash", "git push origin main"],
    ["Bash", "rm -r ./dist"],
    ["PowerShell", "Remove-Item -Recurse -Force node_modules"],
    ["PowerShell", "Remove-Item C:\\work\\app\\.next -Recurse"],
    ["PowerShell", "Get-ChildItem -Recurse ."],
    ["PowerShell", "Remove-Item .\\out -Recurse -Force"],
  ];
  const all = [...blocked, ...allowed];
  const codes = await Promise.all(all.map(async ([tool, c]) => (await fire(guard("block-destructive-bash"), shell(tool, c))).code));
  all.forEach(([tool, c], i) => assert.equal(codes[i], i < blocked.length ? 2 : 0, `${tool}: ${c}`));
});

test("the router reads a prompt", async () => {
  // No index in this throwaway home, so the fallback answers; it must be quiet and clean in a project without blocks.
  const r = await fire(guard("block-context"), PAYLOAD.UserPromptSubmit);
  assert.equal(r.code, 0);
  assert.equal(r.err, "");
});

test("a Kun terminal tab starts knowing the sprint, and a free model is never given it", async () => {
  const file = path.join(root, "session.md");
  fs.writeFileSync(file, "Company context: sprint 4\n");
  const start = (extra) => fire(guard("session-aware"), PAYLOAD.SessionStart, { KUN_SESSION_BRIEF: slash(file), ANTHROPIC_BASE_URL: "", ...extra });
  const [own, free, headless] = await Promise.all([start({}), start({ ANTHROPIC_BASE_URL: "http://127.0.0.1:1" }), start({ KUN_HEADLESS: "1" })]);
  assert.match(own.out, /sprint 4/);
  assert.doesNotMatch(free.out + headless.out, /sprint 4/);
});
