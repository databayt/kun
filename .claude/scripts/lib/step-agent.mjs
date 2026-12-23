// step-agent — a plan's read-only step done by another agent than Claude (machine#312). Codex runs in its read-only sandbox and
// opencode as its plan agent, so neither can change a file. Only a step that reads may name one. An agent that is missing, signed out
// or silent gives its step back to Claude, and the answer says so. Pure but for runAgent.
import { spawnSync } from "node:child_process";

export const STEP_AGENTS = {
  codex: { label: "Codex", args: ["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "--"] },
  opencode: { label: "opencode", args: ["run", "--format", "json", "--agent", "plan", "--"] },
};
const MINUTES = 8;
const READS = ["lookup", "research"];

/** The agent a step names: `{ agent }`, or `{ error }` for one that is unknown or a step that changes something. Claude is no name. */
export function pickAgent(name, lane) {
  const id = String(name ?? "").trim().toLowerCase();
  if (!id || id === "claude") return { agent: null };
  if (!Object.hasOwn(STEP_AGENTS, id)) return { error: `unknown agent "${id}" (${Object.keys(STEP_AGENTS).join(", ")}, or none for Claude)` };
  if (!READS.includes(lane)) return { error: `${id} may only read, so its step must be lane ${READS.join(" or ")}, not ${lane}` };
  return { agent: id };
}

/** What the agent is asked. It cannot reach GitHub, so it says itself whether the proof holds, on the last line. */
export const agentTask = (title, acceptance, rules = "") =>
  `${title}\n\nThis step only reads: change nothing, and write the whole answer in your reply. What proves it done: ${acceptance}\nEnd with one line, exactly "ACCEPTANCE: met" when that proof is in your answer, else "ACCEPTANCE: not met" and why.${rules}`;

/** The acceptance a step's issue asks for. */
export const acceptanceOf = (body) => /^- \[[ x]\] (.+)$/m.exec(String(body ?? ""))?.[1] ?? "the answer itself";

/** The answer in an agent's stream of JSON lines: what it said last; "" when it said nothing. */
export function answerOf(agent, stdout) {
  const said = [];
  for (const l of String(stdout ?? "").split("\n")) {
    let v = null;
    try {
      v = JSON.parse(l);
    } catch {}
    const text = agent === "codex" ? v?.type === "item.completed" && v.item?.type === "agent_message" && v.item.text : v?.type === "text" && v.part?.text;
    if (typeof text === "string" && text.trim()) said.push(text.trim());
  }
  return said.at(-1) ?? "";
}

/** The answer without its last line, and whether that line says the proof holds. No such line is no. */
export function verdictOf(text) {
  const m = /\n?[ \t*_`]*ACCEPTANCE:[ \t*_]*(not met|met)\b[^\n]*[\s]*$/i.exec(text);
  return { met: m?.[1].toLowerCase() === "met", text: m && m[1].toLowerCase() === "met" ? text.slice(0, m.index).trim() : text.trim() };
}

/** One read-only run in `dir`. `{ ok, result, met, models }`, or `{ ok: false, why }` when it gave no answer. */
export function runAgent(agent, prompt, dir, run = spawnSync) {
  const a = STEP_AGENTS[agent];
  // opencode believes PWD over the folder it is started in.
  const r = run(agent, [...a.args, prompt], { cwd: dir, env: { ...process.env, PWD: dir }, encoding: "utf8", input: "", timeout: MINUTES * 60000, maxBuffer: 1 << 26 });
  const text = answerOf(agent, r.stdout);
  if (r.error?.code === "ENOENT") return { ok: false, why: `${a.label} is not installed here` };
  if (r.error?.code === "ETIMEDOUT") return { ok: false, why: `${a.label} took longer than ${MINUTES} minutes` };
  if (r.status !== 0 || !text) return { ok: false, why: `${a.label} gave no answer` };
  const v = verdictOf(text);
  return { ok: true, result: v.text, met: v.met, models: [a.label] };
}
