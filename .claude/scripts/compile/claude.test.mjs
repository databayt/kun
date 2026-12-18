// The claude adapter's drift check. Run: node --test .claude/scripts/compile/claude.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { installDrift } from "./claude.mjs";

test("a changed hook, hook wiring or MCP server counts as drift; a personal key and a hook's test do not", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kun-drift-"));
  const kun = path.join(root, "kun"), home = path.join(root, "home/.claude");
  const put = (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
  const ctx = { kun, home: path.join(root, "home"), state: path.join(root, "state"), targets: { agents: { claude: { home } } } };
  for (const base of [path.join(kun, ".claude"), home]) {
    put(path.join(base, "hooks/guard.sh"), "v1");
    put(path.join(base, "settings.json"), JSON.stringify({ hooks: { Stop: [] } }));
    put(path.join(base, "mcp.json"), JSON.stringify({ mcpServers: { a: { type: "http", url: "u" } } }));
  }
  put(path.join(kun, ".claude/hooks/guard.test.sh"), "only in kun");
  put(path.join(home, "settings.json"), JSON.stringify({ hooks: { Stop: [] }, model: "mine" }));
  assert.deepEqual(installDrift(ctx), []);
  put(path.join(kun, ".claude/hooks/guard.sh"), "v2");
  put(path.join(kun, ".claude/settings.json"), JSON.stringify({ hooks: { Stop: [1] } }));
  put(path.join(kun, ".claude/mcp.json"), JSON.stringify({ mcpServers: {} }));
  assert.deepEqual(installDrift(ctx), ["hook guard.sh differs", "settings hooks differ", "mcp.json differs"]);
  fs.rmSync(root, { recursive: true });
});
