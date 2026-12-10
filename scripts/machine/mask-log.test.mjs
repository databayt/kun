// node --test scripts/machine/mask-log.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLog, maskLine } from "./mask-log.mjs";

test("phone numbers: 9+ digits, with spaces, dashes or a leading +", () => {
  assert.equal(maskLine("call +249 912 345 678 now"), "call ••• now");
  assert.equal(maskLine("wa 0912-345-678"), "wa •••");
  assert.equal(maskLine("id 249912345678"), "id •••");
  assert.equal(maskLine("only 12345678 here"), "only 12345678 here");
});

test("dates and clock times survive", () => {
  assert.equal(maskLine("**Run Time:** 2026-12-10 07:00:19"), "**Run Time:** 2026-12-10 07:00:19");
  assert.equal(maskLine("2026-12-10T07:00:19.123 sent to +249912345678"), "2026-12-10T07:00:19.123 sent to •••");
});

test("emails", () => {
  assert.equal(maskLine("to sara.k+x@mail.example.com, ok"), "to •••@•••, ok");
});

test("tokens and secrets", () => {
  assert.equal(maskLine("Authorization: Bearer abc.DEF-123_xyz"), "Authorization: Bearer •••");
  assert.equal(maskLine("used sk-ant-api03-AbCdEf12345 ok"), "used ••• ok");
  assert.equal(maskLine("pushed with ghp_" + "a".repeat(30)), "pushed with •••");
  assert.equal(maskLine("slack xoxb-1234-abcdefgh-IJKL"), "slack •••");
  assert.equal(maskLine("key=abc123 token=zzz password=hunter2"), "key=••• token=••• password=•••");
  assert.equal(maskLine('{"token": "s3cret"}'), '{"token": "•••"}');
});

test("job wording is kept", () => {
  assert.equal(maskLine("**Status:** silent (empty output)"), "**Status:** silent (empty output)");
  assert.equal(maskLine("# Cron Job: mkan-tiktok-post"), "# Cron Job: mkan-tiktok-post");
});

test("buildLog: last 40 lines, 200 chars, masked before the cut, home shortened", () => {
  const lines = Array.from({ length: 50 }, (_, i) => `line ${i}`);
  lines[49] = `${"x".repeat(190)} +249912345678`;
  const log = buildLog({ path: "/Users/me/.hermes/out.md", lines, at: "2026-12-10T07:00:00.000Z" }, "/Users/me");
  assert.equal(log.lines.length, 40);
  assert.equal(log.lines[0], "line 10");
  assert.equal(log.lines[39], `${"x".repeat(190)} •••`);
  assert.ok(log.lines.every((l) => l.length <= 200));
  assert.equal(log.path, "~/.hermes/out.md");
  assert.equal(buildLog({ lines: "no" }), null);
});
