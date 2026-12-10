// seats — the public databayt brief, compiled into text for the web chat "seats" (chatgpt, claude, ...).
// Writes, per seat, ~/.kun/seats/<id>/{instructions.txt, context.md, marker}. Nothing here is applied to a
// website: the Machine app pastes these into each seat and records what it applied in
// ~/.kun/machine/seats/<id>.json (applied.marker). In --check mode a differing marker is DRIFT; a missing
// cache file is not (that is readiness's job).
// Public by construction: brief.md is hand-written and every output passes the public guard + hasSecret.
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Plan, read, parseFrontmatter } from "./lib.mjs";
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

// `projects` (the per-project digest) is appended only when a seat has projects, so other seats' markers stay put.
export const markerFor = (brief, template, seat, projects = "") =>
  "kun:" + createHash("sha256").update(brief + "\u0000" + template + "\u0000" + JSON.stringify(seat) + (projects ? "\u0000" + projects : "")).digest("hex").slice(0, 8);

// ── per-repo Projects ──────────────────────────────────────────────────────────────────────────
// Seats that get ~/.kun/seats/<id>/projects/<repo>.md + index.json. Add "grok" / "perplexity" here to extend
// (seats.json already marks them project:true; their apply task does not exist yet).
export const PROJECT_SEATS = ["chatgpt", "claude"];
// A repo gets a project when it is ACTIVE (registry status) and PUBLIC: the registry's `visibility`
// (copied from GitHub) says "public". Unset is NOT public.
const ACTIVE = new Set(["live-product", "active"]);
export const PROJECT_DISTILL_MAX = 6 * 1024; // bytes of distilled conventions
export const PROJECT_MAX = 7800; // bytes of a whole project file; Machine refuses over 8 KB
const CONVENTION_FILES = ["CLAUDE.md", ".claude/CLAUDE.md", "AGENTS.md", "README.md"];
const WORKFLOW_SKILLS = ["idea", "spec", "plan"];

const bytes = (s) => Buffer.byteLength(s);
function clipBytes(text, max) {
  if (bytes(text) <= max) return text;
  const lines = text.split("\n");
  while (lines.length && bytes(lines.join("\n")) > max) lines.pop();
  return lines.join("\n").replace(/\s+$/, "");
}

/** Conventions from a repo's CLAUDE.md: prose and bullets only, with anything private scrubbed. */
export function distill(raw) {
  const out = [];
  let fence = false;
  // `next dev` writes a generic "This is NOT the Next.js you know" block into AGENTS.md/CLAUDE.md: it says nothing about the repo.
  const text = raw.replace(/<!-- BEGIN:nextjs-agent-rules -->[\s\S]*?<!-- END:nextjs-agent-rules -->/g, "").replace(/<!--[\s\S]*?-->/g, "");
  for (let line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence || /^\s*>/.test(line)) continue; // code blocks and quotes carry commands, chats and values
    line = line
      .replace(/(?:~|\/Users\/[^/\s`'")]+|\/home\/[^/\s`'")]+|[A-Za-z]:\\Users\\[^\\\s]+)(?:[/\\][^\s`'")]*)?/g, "<path>")
      .replace(/\b[A-Z][A-Z0-9_]{2,}=\S+/g, (m) => m.split("=")[0] + "=<value>")
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "<email>")
      .replace(/\+\d[\d\s().-]{6,}\d/g, "<phone>")
      .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "<redacted>")
      .replace(/\s+$/, "");
    if (/^# /.test(line) || hasSecret(line)) continue; // the H1 repeats the project title; a line that looks like a secret is dropped
    if (/^\s*$/.test(line) && /^\s*$/.test(out[out.length - 1] ?? "x")) continue;
    out.push(line);
  }
  return out.join("\n").trim();
}

function workflowText(ctx) {
  const stages = [];
  for (const n of WORKFLOW_SKILLS) {
    const t = read(join(ctx.kun, ".claude/skills", n, "SKILL.md")) ?? read(join(ctx.home, ".claude/skills", n, "SKILL.md"));
    const d = t && parseFrontmatter(t).data.description;
    if (d) stages.push(`- ${n}: ${d}`);
  }
  return [
    "## How to work with me",
    "",
    "I take work through three stages before any code: idea (a one-line story), spec (data model, file plan, acceptance criteria), plan (architecture, the pattern to mirror, risks).",
    ...(stages.length ? ["", ...stages] : []),
    "",
    "- Start with the idea: restate it as a user story and list what is unknown. Ask only the questions that change the answer.",
    "- Mirror what already exists in this repo; name the closest existing feature before inventing anything.",
    "- When I ask for the prompt, write a self-contained Claude Code prompt with these parts: goal, files in scope, the pattern to mirror, what is out of scope, and the done check (the command that proves it works).",
    "- Never include secrets, personal data or private paths in a prompt.",
  ].join("\n");
}

/** One project's text, or null when the repo is not eligible; throws when it cannot be made public-safe. */
function projectFor(ctx, repo, workflow) {
  const status = repo.status;
  const isPublic = repo.visibility === "public";
  if (!ACTIVE.has(status)) return { skip: `status ${status ?? "unknown"} is not active` };
  if (!isPublic) return { skip: `visibility ${repo.visibility ?? "unknown"} is not public` };
  const dir = repo.local || join(ctx.home, repo.id);
  let conv = "";
  for (const f of CONVENTION_FILES) {
    const t = read(join(dir, f));
    if (t && distill(t).length > conv.length && distill(t).length >= 200) { conv = distill(t); break; }
  }
  if (!conv) return { skip: "no CLAUDE.md / .claude/CLAUDE.md / AGENTS.md with conventions" };
  const purpose = String(repo.description || repo.name || repo.id).replace(/\s+/g, " ").trim();
  const head = [`# databayt · ${repo.id}`, "", `${purpose}.`.replace(/\.\.$/, "."), "", "## Conventions", ""].join("\n");
  const tail = "\n\n" + workflow + "\n";
  const room = Math.min(PROJECT_DISTILL_MAX, PROJECT_MAX - bytes(head) - bytes(tail));
  const text = head + clipBytes(conv, room) + tail;
  guard(`projects/${repo.id}.md`, text);
  return { text };
}

/** [{ name, file, marker, text }] for every eligible repo, and notices for the ones skipped. */
export function projects(ctx) {
  const raw = read(join(ctx.kun, ".claude/memory/repositories.json"));
  if (raw == null) return { list: [], notices: [] };
  const groups = JSON.parse(raw).repositories ?? {};
  const workflow = workflowText(ctx);
  const list = [], notices = [], seen = new Set();
  for (const repo of Object.values(groups).flat()) {
    if (!repo?.id || seen.has(repo.id) || !/^[a-z0-9][a-z0-9._-]*$/.test(repo.id)) continue;
    seen.add(repo.id);
    let r;
    try { r = projectFor(ctx, repo, workflow); } catch (e) { r = { skip: String(e.message).replace(/^seats: /, "") }; }
    if (r.skip) { notices.push(`project ${repo.id} skipped: ${r.skip}`); continue; }
    list.push({ name: `databayt · ${repo.id}`, file: `${repo.id}.md`, marker: "kun:" + createHash("sha256").update(r.text).digest("hex").slice(0, 8), text: r.text });
  }
  list.sort((a, b) => a.file.localeCompare(b.file));
  return { list, notices };
}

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

  const proj = projects(ctx);
  for (const n of proj.notices) p.notice(n);
  const projDigest = proj.list.map((x) => `${x.file}:${x.marker}`).join("\n");
  const root = join(ctx.state, "seats");
  const cacheDir = process.env.KUN_SEAT_CACHE || join(ctx.state, "machine/seats");
  for (const [id, seat] of Object.entries(seats)) {
    const withProjects = PROJECT_SEATS.includes(id) && proj.list.length > 0;
    const marker = markerFor(brief, template, seat, withProjects ? projDigest : "");
    const limit = seat.fields?.instructions?.limit ?? 1500;
    const text = render(template, { role: ROLES[seat.role] || seat.role, brief_summary: summary, marker }).replace(/\s+$/, "") + "\n";
    if (text.trimEnd().length > limit) throw new Error(`seats: ${id} instructions are ${text.trimEnd().length} chars, over the ${limit} limit`);
    if (!text.includes(marker)) throw new Error(`seats: ${id} instructions lost the marker`);
    guard(`${id}/instructions.txt`, text);
    p.file(join(root, id, "instructions.txt"), text);
    p.file(join(root, id, "context.md"), brief);
    p.file(join(root, id, "marker"), marker + "\n");
    if (withProjects) {
      for (const x of proj.list) p.file(join(root, id, "projects", x.file), x.text);
      p.file(join(root, id, "projects/index.json"), JSON.stringify(proj.list.map(({ name, file, marker: m }) => ({ name, file, marker: m })), null, 2) + "\n");
    }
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
