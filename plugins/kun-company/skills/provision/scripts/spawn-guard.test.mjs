// Guard: a `detached: true` spawn on Windows opens a visible console for every grandchild.
// Any literal `detached: true` must sit in an options object that also sets windowsHide.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const CLAUDE = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function* walk(dir) {
  for (const n of readdirSync(dir)) {
    if (n === "node_modules") continue;
    const p = join(dir, n);
    const st = statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else if (n.endsWith(".mjs") && !n.endsWith(".test.mjs")) yield p;
  }
}

test("every detached: true spawn also sets windowsHide", () => {
  const files = [...walk(join(CLAUDE, "scripts"))];
  for (const s of readdirSync(join(CLAUDE, "skills"))) {
    const d = join(CLAUDE, "skills", s, "scripts");
    try { files.push(...walk(d)); } catch {}
  }
  const bad = [];
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/detached\s*:\s*true/g)) {
      const start = src.lastIndexOf("{", m.index);
      let end = src.indexOf("}", m.index);
      if (end < 0) end = src.length;
      if (!/windowsHide/.test(src.slice(start, end + 1))) {
        bad.push(`${f}:${src.slice(0, m.index).split("\n").length}`);
      }
    }
  }
  assert.deepEqual(bad, [], "detached: true without windowsHide");
});
