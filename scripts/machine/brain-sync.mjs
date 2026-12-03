#!/usr/bin/env node
// Mac side of the company brain: writes the facts teammates proposed and a lead accepted into .claude/memory/facts/, commits them, and reports the commit.
//
//   node scripts/machine/brain-sync.mjs [--dry-run] [--login <login>] [--api <url>]
//
// 1. GET  /api/machine/brain/proposals?status=accepted → each is written to facts/<slug>.md (frontmatter name/description/type, the body, a
//    "_Proposed by …_" line); an existing file gets a `## Update <date>` section appended instead; facts/MEMORY.md gets the index line.
// 2. `node .claude/scripts/memory/memory.mjs sync` once (pull, commit the memory paths, push), then `git rev-parse HEAD`.
// 3. POST /api/machine/brain/applied {id, sha} for each. A failure leaves it accepted, retried next run.
// Token: KUN_MACHINE_TOKEN, else the keychain (service org.databayt.kun.machine, account <login>/KUN_MACHINE_TOKEN). Needs engine rights.
// --dry-run prints what it would write and writes, commits and posts nothing.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const DRY = flag("dry-run");
const login = opt("login") || process.env.KUN_LOGIN || "abdout";
const api = (opt("api") || process.env.KUN_API || "https://kun.databayt.org").replace(/\/+$/, "");
const REPO = resolve(process.env.KUN_REPO || join(dirname(fileURLToPath(import.meta.url)), "../.."));
const FACTS = join(REPO, ".claude/memory/facts");
const INDEX = join(FACTS, "MEMORY.md");
const validSlug = (s) => typeof s === "string" && s.length <= 64 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s);
const TYPES = ["user", "feedback", "project", "reference"];
const validLogin = (s) => typeof s === "string" && /^[a-z0-9][a-z0-9_-]{0,39}$/.test(s);

function token() {
  const env = (process.env.KUN_MACHINE_TOKEN || "").trim();
  if (env) return env;
  try {
    return execFileSync("/usr/bin/security", ["find-generic-password", "-s", "org.databayt.kun.machine", "-a", `${login}/KUN_MACHINE_TOKEN`, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

const tok = token();
if (!tok) {
  console.error(`brain-sync: no machine token (set KUN_MACHINE_TOKEN or store it in the keychain: org.databayt.kun.machine / ${login}/KUN_MACHINE_TOKEN)`);
  process.exit(2);
}

async function call(method, path, body) {
  const res = await fetch(`${api}${path}`, {
    method,
    headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}

const day = (iso) => (iso || new Date().toISOString()).slice(0, 10);
const oneLine = (s) => s.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
/** One line on a single line: no newline can smuggle a second frontmatter key. */
const single = (s) => oneLine(String(s));
const firstLine = (body) => oneLine(body.split("\n").find((l) => l.trim()) || "");

/** The fact file's text: new, or the existing one with an update section. */
function factText(p, existing) {
  const credit = `_Proposed by ${p.author}, accepted by ${p.decidedBy}, ${day(p.decidedAt)}._`;
  if (existing !== null) return `${existing.replace(/\s+$/, "")}\n\n## Update ${day(p.decidedAt)}\n\n${p.body.trim()}\n\n${credit}\n`;
  return `---\nname: ${p.slug}\ndescription: ${single(p.title)}\ntype: ${p.type}\n---\n\n${p.body.trim()}\n\n${credit}\n`;
}

/** The index text with the line for this fact added or replaced; the placeholder goes. */
function indexText(index, p) {
  const line = `- [${single(p.title)}](${p.slug}.md) — ${firstLine(p.body)}`;
  const lines = index.split("\n").filter((l) => l.trim() !== "(no facts yet)");
  const at = lines.findIndex((l) => l.includes(`](${p.slug}.md)`));
  if (at >= 0) lines[at] = line;
  else {
    while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
    lines.push("", line);
    // keep the index list contiguous: drop the blank line when the previous line is already a list item
    if (/^- \[/.test(lines[lines.length - 3] ?? "")) lines.splice(lines.length - 2, 1);
  }
  return `${lines.join("\n").replace(/\s+$/, "")}\n`;
}

async function main() {
  const { proposals = [] } = await call("GET", "/api/machine/brain/proposals?status=accepted");
  const todo = proposals.filter((p) => {
    const good = p && p.status === "accepted" && validSlug(p.slug) && TYPES.includes(p.type) && validLogin(p.author) && validLogin(p.decidedBy) && typeof p.body === "string" && typeof p.title === "string";
    if (!good) console.error(`skip: malformed proposal ${JSON.stringify(p?.id ?? p).slice(0, 80)}`);
    return good;
  });
  if (!todo.length) return console.log("brain: nothing accepted waiting");
  const written = [];
  for (const p of todo) {
    const file = join(FACTS, `${p.slug}.md`);
    const exists = existsSync(file);
    if (DRY) {
      console.log(`dry-run: would ${exists ? "append an update to" : "write"} facts/${p.slug}.md (${p.type}) "${p.title}" from ${p.author}, accepted by ${p.decidedBy}`);
      continue;
    }
    mkdirSync(FACTS, { recursive: true });
    writeFileSync(file, factText(p, exists ? readFileSync(file, "utf8") : null));
    writeFileSync(INDEX, indexText(existsSync(INDEX) ? readFileSync(INDEX, "utf8") : "# Org Facts Index\n\n", p));
    written.push(p);
    console.log(`wrote facts/${p.slug}.md`);
  }
  if (DRY || !written.length) return;
  execFileSync("node", [join(REPO, ".claude/scripts/memory/memory.mjs"), "sync"], { cwd: REPO, stdio: "inherit" });
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim();
  let failed = 0;
  for (const p of written) {
    try {
      await call("POST", "/api/machine/brain/applied", { id: p.id, sha });
      console.log(`applied ${p.slug} at ${sha.slice(0, 9)}`);
    } catch (e) {
      failed++;
      console.error(`applied ${p.slug} not reported, left accepted: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`brain-sync: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
