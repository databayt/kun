// station.mjs draws the app's menus on every teammate's computer, on whatever Node it has. A name that an older `node:fs`
// does not export stops the script before its first line, and the app then shows an empty menu (kun#503).
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const HERE = path.dirname(fileURLToPath(import.meta.url))
/** Named exports `node:fs` gained in Node 22. */
const NEW_IN_22 = /\bglob(Sync)?\b/

/** Every file `file` loads through static relative imports and re-exports, itself included. */
function graph(file, seen = new Map()) {
  if (seen.has(file)) return seen
  const text = fs.readFileSync(file, "utf8")
  seen.set(file, text)
  for (const m of text.matchAll(/^(?:import|export)\b[^;'"]*?["'](\.{1,2}\/[^"']+)["']/gm)) graph(path.resolve(path.dirname(file), m[1]), seen)
  return seen
}
const offenders = (file) =>
  [...graph(file)]
    .filter(([, text]) => [...text.matchAll(/^import\s*\{([^}]*)\}\s*from\s*["'](?:node:)?fs(?:\/promises)?["']/gm)].some((m) => NEW_IN_22.test(m[1])))
    .map(([f]) => path.basename(f))

test("station.mjs loads nothing that needs Node 22's fs", () => {
  assert.ok(graph(path.join(HERE, "station.mjs")).size > 4, "the walk follows the imports")
  assert.deepEqual(offenders(path.join(HERE, "station.mjs")), [])
})

test("the walk does find one: jobs.mjs imports globSync", () => {
  assert.ok(offenders(path.join(HERE, "jobs.mjs")).includes("jobs.mjs"))
})
