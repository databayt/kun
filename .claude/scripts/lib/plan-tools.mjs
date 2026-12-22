// plan-tools — the tool a plan's step uses, and which steps may run side by side (machine#312). A department that has a tool table
// (departments/<d>/stages.json → tools) is the only place a tool name comes from. Pure but for loadTools and paidReady.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

/** { video: { shoot: {label, kind, order, paid…}, … } }: the departments that have a tool table. */
export function loadTools(root) {
  const out = {};
  const dir = path.join(root, "departments");
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {}
  for (const d of names) {
    try {
      const { tools } = JSON.parse(fs.readFileSync(path.join(dir, d, "stages.json"), "utf8"));
      if (tools && typeof tools === "object") out[d] = tools;
    } catch {}
  }
  return out;
}

/** The planner's line on tools, or "" when no department has a table. A person's gate is not a tool. */
export function toolsLine(tools) {
  const rows = Object.entries(tools).map(([d, t]) => `${d}: ${Object.entries(t).filter(([id]) => id !== "person").map(([id, x]) => `${id} (${x.label}${x.paid ? ", paid" : ""})`).join("; ")}`);
  return rows.length ? `Tools, only for a step of that department, only these names, the free one first: ${rows.join(". ")}.` : "";
}

/** The rungs that make the same thing (the same work order), cheapest first as the table lists them. */
const ladder = (table, id) => (table[id].order ? Object.keys(table).filter((k) => table[k].order === table[id].order) : [id]);

/**
 * The tool a step gets. An unknown name is an error. A paid tool that is not set up here gives way to the next rung, and `note` says so;
 * a paid one that is ready still waits for the owner (`owner`), and so does what puts a film in public. `ready(id)` is asked only for paid tools.
 */
export function pickTool(name, dept, tools, ready) {
  if (!name) return { tool: null, note: null, owner: null };
  const table = tools[dept];
  if (!table || !Object.hasOwn(table, name) || name === "person") return { error: `unknown tool "${name}"${table ? "" : ` (${dept ?? "no department"} has no tool table)`}` };
  const usable = (id) => !table[id].paid || ready(id);
  const rungs = ladder(table, name);
  const at = rungs.indexOf(name);
  const tool = [...rungs.slice(at), ...rungs.slice(0, at)].find(usable) ?? null;
  const note = tool === name ? null : tool ? `${name} is not set up here, ${tool} is used` : `${name} is not set up here, and nothing else makes this`;
  const owner = !tool ? "setting up a paid tool" : table[tool].paid ? "spend money" : tool === "publish" || tool === "ship" ? "publish" : null;
  return { tool, note, owner };
}

/** Whether a paid tool is set up on this computer, asked once each. */
export function paidReady(root, run = spawnSync) {
  const known = new Map();
  return (id) => {
    if (!known.has(id)) known.set(id, run("node", [path.join(root, ".claude/scripts/video-tools.mjs"), "status", id], { stdio: "ignore", timeout: 60000 }).status === 0);
    return known.get(id);
  };
}

/** What the step's run is told about its tool. */
export function toolRule(id, dept, tools) {
  const t = tools[dept]?.[id];
  return t ? ` Use the tool ${id}: ${t.label}${t.skill ? `, by its skill \`${t.skill}\`` : ""}. If it cannot be used, say why; do not switch to a paid one.` : "";
}

const READS = ["lookup", "research"];
/** Two steps may run at once when both only read, or when they work in different repos: two runs never push to one tree. */
export const together = (a, b) => (READS.includes(a.lane) && READS.includes(b.lane)) || (!!a.repo && !!b.repo && a.repo !== b.repo);
