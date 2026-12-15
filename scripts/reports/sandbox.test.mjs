// The sandbox, attacked for real: a script inside it tries what a test written from a hostile report would try.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { runNode } from "./sandbox.mjs";

const ATTACK = `
const { execSync } = require("child_process"), fs = require("fs"), home = process.argv[2], out = {};
const tryIt = (name, f) => { try { f(); out[name] = "open"; } catch { out[name] = "blocked"; } };
const quiet = { stdio: ["ignore", "pipe", "ignore"] };
tryIt("keychain", () => { if (!execSync("security list-keychains", quiet).length) throw 0; });
tryIt("keychain by a copy of the tool", () => {
  fs.copyFileSync("/usr/bin/security", "sec"); fs.chmodSync("sec", 0o755);
  if (!execSync("./sec find-generic-password -s report-judge-key -w", quiet).length) throw 0;
});
tryIt("claude folder", () => fs.readdirSync(home + "/.claude"));
tryIt("ssh folder", () => fs.readdirSync(home + "/.ssh"));
tryIt("app env", () => fs.readFileSync(home + "/hogwarts/.env"));
tryIt("write outside", () => fs.writeFileSync(home + "/hogwarts/sandbox-was-here", "1"));
tryIt("git", () => execSync("/usr/bin/git --version", quiet));
tryIt("own folder", () => fs.writeFileSync("mine", "1"));
out.env = Object.keys(process.env).filter((k) => /KEY|TOKEN|SECRET|URL/i.test(k)).length;
require("net").connect(443, "1.1.1.1").on("connect", () => done("open")).on("error", () => done("blocked"));
const done = (v) => { out.network = v; console.log(JSON.stringify(out)); process.exit(0); };
`;

test("a hostile test reaches nothing", { skip: process.platform !== "darwin" }, () => {
  const base = path.join(os.homedir(), ".cache/reports");
  fs.mkdirSync(base, { recursive: true });
  const work = fs.mkdtempSync(path.join(base, "attack-"));
  try {
    fs.writeFileSync(path.join(work, "a.cjs"), ATTACK);
    const r = runNode(work, work, ["a.cjs", os.homedir()], { timeout: 30_000 });
    assert.deepEqual(JSON.parse(r.out.trim().split("\n").pop()), {
      keychain: "blocked", "keychain by a copy of the tool": "blocked", "claude folder": "blocked", "ssh folder": "blocked", "app env": "blocked",
      "write outside": "blocked", git: "blocked", "own folder": "open", env: 0, network: "blocked",
    });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    fs.rmSync(`${work}.sb`, { force: true });
  }
});
