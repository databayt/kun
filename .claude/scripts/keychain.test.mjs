import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs, resolveService, escapeForSecurityI, buildWinScript, parseRef, parseDump, shellQuote } from "./keychain.mjs";

test("parseArgs: command, names, service, refs, rest", () => {
  const a = parseArgs(["env", "A,B", "--service", "acme", "--ref", "privateemail-imap/hi@x.org=IMAP_PASSWORD", "--", "node", "-e", "1"]);
  assert.equal(a.cmd, "env");
  assert.deepEqual(a.names, ["A", "B"]);
  assert.equal(a.service, "acme");
  assert.deepEqual(a.refs, ["privateemail-imap/hi@x.org=IMAP_PASSWORD"]);
  assert.deepEqual(a.rest, ["node", "-e", "1"]);
});

test("parseRef keeps @ and picks the env name", () => {
  assert.deepEqual(parseRef("privateemail-imap/hi@x.org=IMAP_PASSWORD"), { service: "privateemail-imap", account: "hi@x.org", env: "IMAP_PASSWORD" });
  assert.throws(() => parseRef("nonsense"));
});

test("resolveService precedence", () => {
  assert.equal(resolveService({ service: "s" }, { keychainService: "k", slug: "g" }), "s");
  assert.equal(resolveService({}, { keychainService: "k", slug: "g" }), "k");
  assert.equal(resolveService({}, { slug: "g" }), "g");
  assert.equal(resolveService({}, {}), "kun");
});

test("escapeForSecurityI escapes backslash then quote", () => {
  assert.equal(escapeForSecurityI('a"b\\c'), 'a\\"b\\\\c');
  assert.equal(escapeForSecurityI("plain"), "plain");
});

test("shellQuote survives single quotes", () => assert.equal(shellQuote("a'b"), `'a'\\''b'`));

test("buildWinScript targets the credential and never embeds the value", () => {
  const w = buildWinScript("write", "acme/KEY");
  assert.match(w, /CredWrite/); assert.match(w, /CredRead/); assert.match(w, /CredDelete/);
  assert.match(w, /\[KC\]::Write\('acme\/KEY'/);
  assert.match(w, /\[Console\]::In\.ReadToEnd\(\)/);
  assert.throws(() => buildWinScript("bogus", "x"));
  assert.match(buildWinScript("read", "it's/K"), /'it''s\/K'/);
});

test("parseDump returns acct names for one service only", () => {
  const dump = `keychain: "/a"\nattributes:\n    "acct"<blob>="ONE"\n    "svce"<blob>="acme"\nkeychain: "/a"\nattributes:\n    "acct"<blob>="TWO"\n    "svce"<blob>="other"\nkeychain: "/a"\nattributes:\n    "acct"<blob>="THREE"\n    "svce"<blob>="acme"\n`;
  assert.deepEqual(parseDump(dump, "acme"), ["ONE", "THREE"]);
});

test("has on a missing name exits 1 and prints nothing", () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("./keychain.mjs", import.meta.url)), "--service", "kun-test-nonexistent", "has", "NOPE_NOT_HERE"], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "");
});
