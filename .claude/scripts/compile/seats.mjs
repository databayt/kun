// seats — the public databayt brief, compiled into text for the web chat "seats" (chatgpt, claude, ...).
// Writes, per seat, ~/.kun/seats/<id>/{instructions.txt, context.md, marker}. Nothing here is applied to a
// website: the Machine app pastes these into each seat and records what it applied in
// ~/.kun/machine/seats/<id>.json (applied.marker). In --check mode a differing marker is DRIFT; a missing
// cache file is not (that is readiness's job).
// Public by construction: brief.md is hand-written and every output passes the public guard + hasSecret.
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Plan, read } from "./lib.mjs";
import { refusePublic } from "../lib/public-guard.mjs";
import { hasSecret } from "../learn-prompts.mjs";

export const transforms = { "seat-files": 1 };

const ROLES = {
  research: "research",
  brainstorm: "brainstorming",
  critique: "critique",
  second: "second-opinion",
};

/** The text under "## Summary" in the brief (up to the next heading). */
export function briefSummary(brief) {
  const i = brief.indexOf("## Summary\n");
  if (i < 0) return "";
  const rest = brief.slice(i + 11);
  const j = rest.search(/^## /m);
  return (j < 0 ? rest : rest.slice(0, j)).trim();
}

export function render(template, vars) {
  return template.replace(/\{(role|brief_summary|marker)\}/g, (_, k) => vars[k]);
}

export const markerFor = (brief, template, seat) =>
  "kun:" + createHash("sha256").update(brief + "\u0000" + template + "\u0000" + JSON.stringify(seat)).digest("hex").slice(0, 8);

function guard(what, text) {
  const why = refusePublic({ title: what, body: text });
  if (why) throw new Error(`seats: ${what} is not public-safe — ${why}`);
  if (hasSecret(text)) throw new Error(`seats: ${what} looks like it contains a secret`);
}

export function plan(ctx) {
  const p = new Plan("seats");
  const dir = join(ctx.kun, ".claude/seats");
  const brief = read(join(dir, "brief.md"));
  const template = read(join(dir, "instructions.md"));
  const cfgRaw = read(join(dir, "seats.json"));
  if (brief == null || template == null || cfgRaw == null) throw new Error("seats: .claude/seats/{brief.md,instructions.md,seats.json} are required");
  const seats = JSON.parse(cfgRaw).seats;
  guard("brief.md", brief);
  guard("instructions.md", template);
  const summary = briefSummary(brief);
  if (!summary) throw new Error("seats: brief.md needs a '## Summary' section");

  const root = join(ctx.state, "seats");
  const cacheDir = process.env.KUN_SEAT_CACHE || join(ctx.state, "machine/seats");
  for (const [id, seat] of Object.entries(seats)) {
    const marker = markerFor(brief, template, seat);
    const limit = seat.fields?.instructions?.limit ?? 1500;
    const text = render(template, { role: ROLES[seat.role] || seat.role, brief_summary: summary, marker }).replace(/\s+$/, "") + "\n";
    if (text.trimEnd().length > limit) throw new Error(`seats: ${id} instructions are ${text.trimEnd().length} chars, over the ${limit} limit`);
    if (!text.includes(marker)) throw new Error(`seats: ${id} instructions lost the marker`);
    guard(`${id}/instructions.txt`, text);
    p.file(join(root, id, "instructions.txt"), text);
    p.file(join(root, id, "context.md"), brief);
    p.file(join(root, id, "marker"), marker + "\n");
    if (ctx.check) {
      p.run(`seat ${id}: applied marker`, () => {
        const f = join(cacheDir, `${id}.json`);
        if (!existsSync(f)) return null;
        let applied;
        try { applied = JSON.parse(readFileSync(f, "utf8"))?.applied?.marker; } catch { return null; }
        if (!applied || applied === marker) return null;
        return "seat config out of date: re-apply in Machine";
      }, "true");
    }
  }
  return p;
}
