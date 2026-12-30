// The readiness catalog, checked for mistakes that only show up on a teammate's computer.
// Run: node --test .claude/scripts/readiness-catalog.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const file = fileURLToPath(new URL("../machine/readiness.json", import.meta.url));
const catalog = JSON.parse(readFileSync(file, "utf8"));
const terminal = catalog.steps.filter((s) => s.fix?.kind === "terminal");

test("a Windows terminal fix is a line Windows PowerShell 5.1 can read", () => {
  // The window the app opens on Windows has no && and no ||, and no printf.
  const windows = terminal.filter((s) => (s.os || []).includes("windows"));
  assert.ok(windows.length > 0, "the catalog has Windows terminal fixes");
  for (const s of windows) assert.doesNotMatch(s.fix.cmd, /&&|\|\||\bprintf\b/, s.id);
});

test("a command that needs the person's own value marks it with a <placeholder>", () => {
  // The app runs a terminal fix as written. Without a placeholder, "Your Name" would become the git identity.
  for (const s of terminal) {
    const fixed = s.fix.cmd.replace(/<[^<>]+>/g, "");
    assert.doesNotMatch(fixed, /your name|you@|your[-_ ]?(email|token|key|id)\b/i, s.id);
  }
});

test("step ids are unique and every 'after' names a step", () => {
  const ids = catalog.steps.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, "a step id is used twice");
  const known = new Set(ids);
  for (const s of catalog.steps) for (const a of s.after || []) assert.ok(known.has(a), `${s.id} waits for ${a}, which is not a step`);
});

test("every step a person must act on has a kind, and every kind has a bilingual guide", () => {
  const KINDS = ["silent", "page", "request", "person"];
  const TASKS = ["github-device", "claude-login", "codex-device", "agy-login", "hermes-login", "openrouter-key", "nvidia-key", "aistudio-key"];
  const REQUESTS = ["github.invite", "slack.invite", "crm.user", "neon.member", "alias", "mailbox", "gist.share"];
  for (const s of catalog.steps) {
    if (s.human) assert.ok(s.kind && s.kind !== "silent", `${s.id}: a human step needs a non-silent kind`);
    if (s.fix && s.fix.kind !== "auto") assert.ok(s.kind, `${s.id}: a non-auto fix needs a kind`);
    if (!s.kind) continue;
    assert.ok(KINDS.includes(s.kind), `${s.id}: kind ${s.kind}`);
    assert.equal(s.human, s.kind !== "silent", `${s.id}: human flag disagrees with kind`);
    assert.ok(s.guide?.en?.trim() && s.guide?.ar?.trim(), `${s.id}: guide.en and guide.ar`);
    if (s.kind === "page") assert.ok(s.task || s.url, `${s.id}: page needs task or url`);
    for (const t of s.tasks || [s.task].filter(Boolean)) assert.ok(TASKS.includes(t) || /^seat\./.test(s.id) && t === `${s.id.split(".")[1]}-config`, `${s.id}: task ${t}`);
    if (s.kind === "request") {
      assert.ok(REQUESTS.includes(s.request?.type), `${s.id}: request type`);
      if (s.request.type === "crm.user") assert.ok(s.request.workspace, `${s.id}: crm.user needs a workspace`);
    }
    if (s.kind === "person") assert.ok(s.deeplink, `${s.id}: person needs a deeplink`);
    if (s.kind === "silent") assert.ok(s.fix?.cmd && s.fix.kind === "auto", `${s.id}: silent needs an auto command`);
  }
});

test("a step's recipe names an account recipe that exists", () => {
  const dir = fileURLToPath(new URL("../accounts/services/", import.meta.url));
  for (const s of catalog.steps) if (s.recipe !== undefined) assert.ok(existsSync(`${dir}${s.recipe}.json`), `${s.id}: recipe ${s.recipe}`);
});
