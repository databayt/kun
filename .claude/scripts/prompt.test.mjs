// prompt.test.mjs — run: node --test .claude/scripts/prompt.test.mjs  (runs the golden cases of prompt.mjs --test)
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

test("prompt.mjs --test passes", () => {
  const r = spawnSync("node", [join(dirname(fileURLToPath(import.meta.url)), "prompt.mjs"), "--test"], { encoding: "utf8" })
  assert.equal(r.status, 0, r.stdout + r.stderr)
})
