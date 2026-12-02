// depts.mjs — the department tree (databayt/kun#214). The first line is the eight departments
// (.claude/issues.json → dept.values); each may hold sub-departments, declared in its own pack:
// departments/<parent>/pack.json → subs[{ name, title, title_ar, keywords }]. An issue of a sub
// carries dept:<parent> plus sub:<name>. A sub lead (team.json lead_of) accepts that sub only;
// the parent's leads accept the whole department, its subs included.
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")

// { <sub>: { parent, title, title_ar, keywords } } from every pack that declares subs.
export function subdepartments(root = ROOT) {
  const out = {}
  const dir = path.join(root, "departments")
  let names = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return out
  }
  for (const d of names) {
    let pack
    try {
      pack = JSON.parse(fs.readFileSync(path.join(dir, d, "pack.json"), "utf8"))
    } catch {
      continue
    }
    for (const s of pack.subs ?? []) if (s?.name) out[s.name] = { parent: pack.name ?? d, title: s.title ?? s.name, title_ar: s.title_ar ?? null, keywords: s.keywords ?? {} }
  }
  return out
}

// "copywriting" -> { dept: "marketing", sub: "copywriting" }; "marketing" -> { dept: "marketing", sub: null }; unknown -> null.
export function resolveDept(name, depts, subs) {
  if (!name) return null
  if (depts.includes(name)) return { dept: name, sub: null }
  if (subs[name]) return { dept: subs[name].parent, sub: name }
  return null
}

// The labels' department and sub: { dept, sub } (either may be null).
export function deptOfLabels(labels, deptPrefix = "dept:", subPrefix = "sub:") {
  const dept = (labels.find((l) => l.startsWith(deptPrefix)) || "").slice(deptPrefix.length) || null
  const sub = (labels.find((l) => l.startsWith(subPrefix)) || "").slice(subPrefix.length) || null
  return { dept, sub }
}
