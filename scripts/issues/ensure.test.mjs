// The same key filed twice within seconds, against a stand-in `gh` whose search never shows the new issue (machine#342).
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const ENSURE = path.join(path.dirname(fileURLToPath(import.meta.url)), "ensure.mjs")

const GH = `#!/usr/bin/env node
const fs = require("fs"), path = require("path")
const a = process.argv.slice(2), dir = process.env.FAKE_GH, all = () => fs.readdirSync(dir).filter((f) => f.endsWith(".json"))
if (a[0] === "issue" && a[1] === "create") {
  const n = all().length + 1
  fs.writeFileSync(path.join(dir, n + ".json"), JSON.stringify({ number: n, url: "https://github.com/databayt/machine/issues/" + n, state: "OPEN", body: fs.readFileSync(0, "utf8") }))
  console.log("https://github.com/databayt/machine/issues/" + n)
} else if (a[0] === "issue" && a[1] === "view") console.log(fs.readFileSync(path.join(dir, a[2] + ".json"), "utf8"))
else console.log("[]")
`

test("a task filed twice in a row opens one issue, even while search does not show it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ensure-"))
  try {
    const bin = path.join(dir, "bin")
    const issues = path.join(dir, "issues")
    fs.mkdirSync(bin)
    fs.mkdirSync(issues)
    fs.writeFileSync(path.join(bin, "gh"), GH, { mode: 0o755 })
    const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH, FAKE_GH: issues, KUN_ISSUE_KEYS: path.join(dir, "keys") }
    const file = (key) => JSON.parse(execFileSync(process.execPath, [ENSURE, "--repo", "machine", "--title", "A task", "--for", "abdout", "--key", key, "--json"], { env, encoding: "utf8" }))
    const first = file("k-1")
    const again = file("k-1")
    assert.equal(first.created, true)
    assert.deepEqual([again.created, again.number], [false, first.number])
    assert.equal(file("k-2").created, true, "another key is another issue")
    assert.equal(fs.readdirSync(issues).length, 2)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
