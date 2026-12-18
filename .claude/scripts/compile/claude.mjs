// claude — Claude Code (~/.claude). The install itself is setup.sh (copy agents/rules/skills/hooks/bin, register MCP);
// this adapter encapsulates it: --check compares installed vs source for agents, rules, skills, hooks, settings and MCP servers; writing runs
// `setup.sh --quiet`. It also owns one marked block in ~/.claude/CLAUDE.md (the org-memory pointer) — the rest of
// that personal file is never touched.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GEN, MEMORY_POINTER, Plan, agentHome, blockMarkers, read, target, walk, withBlock, KUN_ROOT } from "./lib.mjs";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { engineSettings, mcpHere } from "../lib/setup-json.mjs";

export const transforms = { "setup-sh": 1, "memory-pointer-block": 1 };
const M = blockMarkers("memory", "<!--");
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");

/** Names the control room turned off (~/.kun/machine/disabled.json) — setup.sh removes them, so they are not drift. */
export function disabledIds(ctx) {
  try { const d = JSON.parse(read(join(ctx.state, "machine/disabled.json"))); return new Set([...Object.keys(d.disabled || {}), ...(d.removed || [])]); } catch { return new Set(); }
}
/** Installed-vs-source drift for agents, rules, skills, hooks, settings and MCP servers. Returns a list of strings. */
export function installDrift(ctx) {
  const home = agentHome(ctx, "claude"); const off = disabledIds(ctx); const bad = [];
  const cmp = (src, dst, label) => { if (!existsSync(dst)) bad.push(`${label} missing`); else if (sha(src) !== sha(dst)) bad.push(`${label} differs`); };
  const flat = (srcDir, dstDir, kind) => {
    if (!existsSync(srcDir)) return;
    for (const f of walk(srcDir).filter((f) => f.endsWith(".md") && !f.includes("/"))) if (!off.has(`${kind}:${f.slice(0, -3)}`)) cmp(join(srcDir, f), join(dstDir, f), `${kind} ${f}`);
  };
  flat(join(ctx.kun, ".claude/agents"), join(home, "agents"), "agent");
  flat(join(ctx.kun, ".claude/rules-global"), join(home, "rules"), "rule");
  // Domain folders (next-16/, rust/, ...): every rule file but the _templates, at the same relative path.
  const rg = join(ctx.kun, ".claude/rules-global");
  if (existsSync(rg)) for (const f of walk(rg).filter((f) => f.endsWith(".md") && f.includes("/") && !f.split("/").pop().startsWith("_"))) cmp(join(rg, f), join(home, "rules", f), `rule ${f}`);
  const sdir = join(ctx.kun, ".claude/skills");
  if (existsSync(sdir)) for (const s of walk(sdir)) { const id = s.split("/")[0]; if (!off.has(`skill:${id}`)) cmp(join(sdir, s), join(home, "skills", s), `skill ${s}`); }
  // Without these a hook fix or new wiring reached a computer only when some skill happened to change too.
  const hooks = join(ctx.kun, ".claude/hooks");
  if (existsSync(hooks)) for (const f of walk(hooks).filter((f) => f.endsWith(".sh") && !f.endsWith(".test.sh") && !f.includes("/"))) cmp(join(hooks, f), join(home, "hooks", f), `hook ${f}`);
  const json = (p) => { try { return JSON.parse(read(p)); } catch { return null; } };
  const src = join(ctx.kun, ".claude/settings.json");
  if (existsSync(src)) {
    const have = json(join(home, "settings.json")) ?? {};
    const off = Object.entries(engineSettings(src)).filter(([k, v]) => !isDeepStrictEqual(v, have[k])).map(([k]) => k);
    if (off.length) bad.push(`settings ${off.join(", ")} differ`);
  }
  const catalog = join(ctx.kun, ".claude/mcp.json");
  if (existsSync(catalog) && !isDeepStrictEqual(mcpHere(json(catalog) ?? {}), json(join(home, "mcp.json")))) bad.push("mcp.json differs");
  return bad;
}

export function plan(ctx, { fromSetup = false } = {}) {
  const p = new Plan("claude");
  const cm = target(ctx, "claude", "instructions").path;
  const cur = read(cm);
  if (cur !== null) p.file(cm, withBlock(cur, M, `${MEMORY_POINTER}`));
  else p.notice("~/.claude/CLAUDE.md missing — setup.sh installs it from the template");
  p.skipPrune = true;
  if (!fromSetup && ctx.kun === KUN_ROOT) {
    const setup = join(ctx.kun, ".claude/scripts/setup.sh");
    p.run("install (setup.sh --quiet)", () => { const d = installDrift(ctx); return d.length ? `${d.length} drifted: ${d.slice(0, 3).join(", ")}${d.length > 3 ? " …" : ""}` : null; }, "bash", [setup, "--quiet"]);
  }
  void GEN;
  return p;
}
