// The readiness catalog, checked for mistakes that only show up on a teammate's computer.
// Run: node --test .claude/scripts/readiness-catalog.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
