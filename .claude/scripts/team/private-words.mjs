#!/usr/bin/env node
// Refresh ~/.claude/state/team/private-words.json: the client and lead names that make a task from the team group private.
// Read-only on the CRM; the names stay on this Mac (kun is public). Prints counts, never a name. A failed or empty read
// keeps the old file. Names added by hand in private-words.extra.json are kept.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { twentyGet, twentyKey } from "../../../scripts/lib/twenty-rest.mjs"

const dir = process.env.TEAM_STATE_DIR || path.join(os.homedir(), ".claude/state/team")
const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) } catch { return [] } }
// The words that say "a school", not which one. A name left with nothing else is dropped.
const GENERIC = /^(?:ال)?(?:مدرسة|مدارس|روضة|رياض|اكاديمية|أكاديمية|معهد|مجمع|مجموعة|خاصة|اهلية|أهلية|عالمية|دولية|نموذجية|ثانوية|ابتدائية|متوسطة|اساس|أساس|تعليمية|تعليم|بنين|بنات|للبنين|للبنات)$|^(?:the|school|schools|academy|international|private|primary|secondary|high|kindergarten|nursery|group|of|for|and|college|institute|education|kigali|khartoum|sudan)$/i

export function wordsOf(name) {
  const full = String(name ?? "").replace(/\s+/g, " ").trim()
  const core = full.split(/[\s\-–—|,،()/]+/).filter((w) => w && !GENERIC.test(w)).join(" ")
  // One common word ("Girls", «مدرسه», a city) would make every task private: single words are added by hand instead.
  return [full, core].filter((w) => w.includes(" ") && w.length >= 7 && w.split(" ").some((x) => !GENERIC.test(x)))
}

if (process.argv[1] && import.meta.url === new URL("file://" + path.resolve(process.argv[1])).href) {
  const key = twentyKey("hogwarts")
  if (!key) { console.error("private-words: no CRM key"); process.exit(1) }
  const names = []
  let cursor = null
  for (let page = 0; page < 100; page++) {
    const res = await twentyGet(`/rest/companies?limit=60&depth=0${cursor ? "&starting_after=" + encodeURIComponent(cursor) : ""}`, key)
    if (!res.ok) { console.error("private-words: CRM read failed " + res.status); process.exit(1) }
    const rows = res.body?.data?.companies ?? []
    names.push(...rows.map((r) => r.name))
    const info = res.body?.pageInfo
    if (!info?.hasNextPage || !info.endCursor) break
    cursor = info.endCursor
  }
  if (!names.length) { console.error("private-words: the CRM returned no names; old list kept"); process.exit(1) }
  const words = [...new Set([...names.flatMap(wordsOf), ...read("private-words.extra.json")])]
  const tmp = path.join(dir, "private-words.json.tmp")
  fs.writeFileSync(tmp, JSON.stringify(words) + "\n", { mode: 0o600 })
  fs.renameSync(tmp, path.join(dir, "private-words.json"))
  console.log(`private-words: ${names.length} names, ${words.length} words`)
}
