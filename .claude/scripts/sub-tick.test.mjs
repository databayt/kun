// sub-tick.test.mjs — run: node --test .claude/scripts/sub-tick.test.mjs  (runs the golden cases of sub-tick.mjs --test)
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

test("sub-tick.mjs --test passes", () => {
  const r = spawnSync("node", [join(dirname(fileURLToPath(import.meta.url)), "sub-tick.mjs"), "--test"], { encoding: "utf8" })
  assert.equal(r.status, 0, r.stdout + r.stderr)
})
