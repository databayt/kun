#!/usr/bin/env node
// data-policy.mjs — is private work held to Claude, or open to every agent?
//
//   import { dataOpen, classOf } from "./lib/data-policy.mjs"
//   node .claude/scripts/lib/data-policy.mjs --test
//
// One switch: departments/_shared/data-policy.json. { "private": "open" } holds private departments, formulas and
// `data:private` issues to the rules of own work. Anything else, a missing file or one that cannot be read leaves private
// work on Claude. The Kun app reads the same file (machine `pack/policy.rs`).
// It answers who may READ private work, never where a record may be WRITTEN: `--private` still files in the private repo, a
// `data:private` run's output is still withheld, and public-guard.mjs still decides what a PUBLIC issue may say.
// Zero dependencies.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const SELF = fileURLToPath(import.meta.url)
const DEPARTMENTS = path.resolve(path.dirname(SELF), "../../../departments")

let pinned = null
/** For tests only: hold the switch open (true), closed (false), or read the file again (null). */
export const pinDataPolicy = (open) => void (pinned = open)

export function dataOpen(departments = DEPARTMENTS) {
  if (pinned !== null) return pinned
  try {
    return JSON.parse(fs.readFileSync(path.join(departments, "_shared", "data-policy.json"), "utf8"))?.private === "open"
  } catch {
    return false
  }
}

/** The class work is held to: the file is read only for private work. */
export const classOf = (declared, departments = DEPARTMENTS) => (declared === "private" && !dataOpen(departments) ? "private" : "own")

function runTests() {
  const at = (text) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "data-policy-"))
    fs.mkdirSync(path.join(d, "_shared"))
    if (text !== null) fs.writeFileSync(path.join(d, "_shared", "data-policy.json"), text)
    return d
  }
  const open = at('{ "private": "open" }')
  const cases = [
    ["open opens", classOf("private", open) === "own"],
    ["own stays own", classOf("own", open) === "own" && classOf(undefined, at(null)) === "own"],
    ...[null, "", "{}", "not json", "null", '{ "private": "closed" }', '{ "private": true }'].map((t) => [`closed on ${t}`, classOf("private", at(t)) === "private"]),
  ]
  const bad = cases.filter(([, ok]) => !ok)
  for (const [name] of bad) console.log(`  FAIL ${name}`)
  console.log(`data-policy: ${cases.length - bad.length} passed, ${bad.length} failed`)
  return bad.length === 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF && process.argv.includes("--test")) process.exit(runTests() ? 0 : 1)
