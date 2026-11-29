#!/usr/bin/env node
// kb.mjs <add|list|retire|promoted> [args] — thin wrapper over the hogwarts support knowledge-base script.
// Runs in ~/hogwarts (HOGWARTS_DIR): npx tsx -r dotenv/config -r ./scripts/_server-only-shim.cjs scripts/support/kb.ts <args>
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
const cwd = process.env.HOGWARTS_DIR || path.join(os.homedir(), "hogwarts");
const args = process.argv.slice(2);
if (!["add", "list", "retire", "promoted"].includes(args[0])) { console.error("usage: kb.mjs <add|list|retire|promoted> [args]"); process.exit(2); }
const r = spawnSync("npx", ["tsx", "-r", "dotenv/config", "-r", "./scripts/_server-only-shim.cjs", "scripts/support/kb.ts", ...args], { cwd, stdio: "inherit" });
process.exit(r.status ?? 1);
