// The tools of the kun MCP server, and who may see them. A member (a machine token) gets everything; a bot
// (MCP_SUPPORT_TOKEN_SHA256) gets the knowledge tools (search_knowledge, read_doc, search_kb, find_route, search_code, get_video),
// plus the case tools when its entry is bound to a school; it reads only chunks scoped "support" or "public".
import { z } from "zod";
import { db } from "@/lib/db";
import { AREAS, readPath, searchChunks } from "@/lib/knowledge/store";
import type { SearchArea } from "@/lib/knowledge/store";
import type { MachineAuth } from "@/lib/machine/auth";
import { hasSecret, proposeSchema, toProposal } from "@/lib/machine/brain";
import { LEADS } from "@/lib/machine/profiles.generated";
import { allProfiles } from "@/lib/machine/profiles";
import { currentEntry, loadSprintFile, sprintFromEntry, todayIso } from "@/lib/machine/sprint";
import { isViewError, loadTasks, loadTeam } from "@/lib/machine/views";
import { DEPARTMENTS } from "@/lib/machine/contract";
import { UnknownToolError, textResult } from "./protocol";
import { SUPPORT_TOOLS, canSeeCases } from "./support/tools";
import type { Server, ToolDef, ToolResult } from "./protocol";

export type Principal = { kind: "member"; auth: MachineAuth } | { kind: "bot"; scope: "support"; /** Bound school slug: unlocks that school's cases. */ school?: string };

export const SERVER_INFO = { name: "kun", version: "1.0.0" };
export const INSTRUCTIONS =
  "Databayt's company knowledge and live state. Before answering any question about databayt, its products (hogwarts, mkan, kun, souq, shifa), people, prices, decisions or how things work, call search_knowledge first, read the best hits with read_doc, and cite the sources (path or url) in your answer. If nothing relevant comes back, say so instead of guessing. Team members also have company_state, my_tasks, team and propose_fact.";

/** The chunk scopes a principal may read. */
export function allowedScopes(p: Principal): string[] {
  return p.kind === "bot" ? ["support", "public"] : ["public", "support", "team"];
}

export interface Tool extends ToolDef {
  /** Members only. */
  team?: boolean;
  /** Members and school-bound bots (see support/tools.ts). */
  cases?: boolean;
  run(args: Record<string, unknown>, p: Principal): Promise<ToolResult>;
}

const searchArgs = z.object({
  query: z.string().trim().min(1).max(300),
  scope: z.enum(AREAS as [SearchArea, ...SearchArea[]]).optional(),
  limit: z.number().int().min(1).max(10).optional(),
});
const readArgs = z.object({ path: z.string().trim().min(1).max(300) });
const teamArgs = z.object({ department: z.enum(DEPARTMENTS).optional() });

const member = (p: Principal): MachineAuth => {
  if (p.kind !== "member") throw new UnknownToolError();
  return p.auth;
};

const fmtHit = (h: Awaited<ReturnType<typeof searchChunks>>[number], i: number) =>
  `${i + 1}. ${h.title}${h.heading ? ` — ${h.heading}` : ""}\n   path: ${h.path}${h.url ? `\n   url: ${h.url}` : ""}\n   ${h.excerpt.replace(/\s+/g, " ")}`;

const TOOLS: Tool[] = [
  {
    name: "search_knowledge",
    description: "Search the company knowledge (docs, memory, support answers, block READMEs). Returns the top chunks with title, heading, path, url and an excerpt. Arabic and English.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to look for, in Arabic or English" },
        scope: { type: "string", enum: [...AREAS], description: "Narrow to docs, memory, support or code (block READMEs)" },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Max results (default 5)" },
      },
      required: ["query"],
    },
    async run(args, p) {
      const a = searchArgs.parse(args);
      const hits = await searchChunks({ query: a.query, scopes: allowedScopes(p), area: a.scope, limit: a.limit ?? 5 });
      return textResult(hits.length ? hits.map(fmtHit).join("\n\n") : "No results.");
    },
  },
  {
    name: "read_doc",
    description: "Read one document in full (all its chunks in order, capped at 20 KB) by the path a search returned.",
    inputSchema: { type: "object", properties: { path: { type: "string", description: "The path from a search result" } }, required: ["path"] },
    async run(args, p) {
      const a = readArgs.parse(args);
      const doc = await readPath(a.path, allowedScopes(p));
      if (!doc) return textResult(`No document at ${a.path}.`, true);
      return textResult(`# ${doc.title}${doc.url ? `\n${doc.url}` : ""}\n\n${doc.text}${doc.truncated ? "\n\n[truncated at 20 KB]" : ""}`);
    },
  },
  {
    name: "company_state",
    team: true,
    description: "The company right now: the current sprint (goal, per-product goals) and the team with who leads which department.",
    inputSchema: { type: "object", properties: {} },
    async run() {
      const doc = await loadSprintFile();
      const entry = currentEntry(doc, todayIso());
      const lines: string[] = [];
      if (entry) {
        const s = sprintFromEntry(entry);
        lines.push(`Sprint ${s.number} "${s.title}" ${s.start} → ${s.endsAt?.slice(0, 10)}`, `Goal: ${s.goal}`);
        for (const g of s.goals) lines.push(`- ${g.id}: ${g.en}`);
        lines.push(`Tasks planned: ${entry.tasks.length}`);
      } else lines.push("No sprint is running today.");
      lines.push("", "Team (login — name — departments; leads in brackets):");
      for (const m of allProfiles()) {
        const leads = LEADS[m.login] ?? [];
        lines.push(`- ${m.login} — ${m.name} — ${m.departments.join(", ")}${leads.length ? ` [leads ${leads.join(", ")}]` : ""}`);
      }
      return textResult(lines.join("\n"));
    },
  },
  {
    name: "my_tasks",
    team: true,
    description: "Your tasks: what you hold, the unheld tasks of your department in queue order, and work orders made for you.",
    inputSchema: { type: "object", properties: {} },
    async run(_args, p) {
      const res = await loadTasks(member(p), null);
      if (isViewError(res)) return textResult(`Could not load tasks: ${res.error}`, true);
      const line = (t: (typeof res.mine)[number]) => `- ${t.id} [${t.status}${t.priority !== null ? `, P${t.priority}` : ""}${t.holder ? `, held by ${t.holder}` : ""}] ${t.title} ${t.url}`;
      return textResult([`Sprint: ${res.sprint?.title ?? "none"} · in progress ${res.inProgress}/${res.wipLimit}`, ...(res.mine.length ? res.mine.map(line) : ["No tasks."])].join("\n"));
    },
  },
  {
    name: "team",
    team: true,
    description: "Who is on the team and what they are doing now: departments, online state, current task. Optionally one department.",
    inputSchema: { type: "object", properties: { department: { type: "string", enum: [...DEPARTMENTS] } } },
    async run(args) {
      const a = teamArgs.parse(args);
      const { machines } = await loadTeam(a.department ?? null);
      return textResult(
        machines.map((m) => `- ${m.login} (${m.name}) ${m.departments.join("/")} · ${m.online ? "online" : "offline"}${m.currentTask ? ` · on ${m.currentTask}` : ""}`).join("\n") || "No one.",
      );
    },
  },
  {
    name: "propose_fact",
    team: true,
    description: "Propose a fact for the company brain (a durable memory). It is saved as pending; a department lead must accept it before it enters the knowledge.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: 120 },
        slug: { type: "string", maxLength: 64, description: "kebab-case, e.g. al-ibda-pays-in-four" },
        type: { type: "string", enum: ["user", "feedback", "project", "reference"] },
        body: { type: "string", maxLength: 8192, description: "The fact, with why it matters. Never a secret." },
      },
      required: ["title", "slug", "type", "body"],
    },
    async run(args, p) {
      const auth = member(p);
      const body = proposeSchema.parse(args);
      if (hasSecret(body)) return textResult("Refused: the text looks like it holds a secret. Remove it and propose again.", true);
      const row = await db.brainProposal.create({
        data: { author: auth.login, department: body.department ?? auth.profile.department, slug: body.slug, title: body.title, type: body.type, body: body.body },
      });
      const prop = toProposal(row, auth.profile);
      return textResult(`Proposal ${prop.id} saved as ${prop.status}. A department lead must accept it before it becomes company knowledge.\n${JSON.stringify({ id: prop.id, slug: prop.slug, title: prop.title, type: prop.type, status: prop.status, department: prop.department })}`);
    },
  },
  ...SUPPORT_TOOLS,
];

const visible = (t: Tool, p: Principal) => !(t.team && p.kind !== "member") && !(t.cases && !canSeeCases(p));

/** The tools a principal sees. */
export function toolsFor(p: Principal): ToolDef[] {
  return TOOLS.filter((t) => visible(t, p)).map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

export function createServer(p: Principal): Server {
  return {
    info: SERVER_INFO,
    instructions: INSTRUCTIONS,
    listTools: () => toolsFor(p),
    async callTool(name, args) {
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool || !visible(tool, p)) throw new UnknownToolError(name);
      try {
        return await tool.run(args, p);
      } catch (e) {
        if (e instanceof UnknownToolError) throw e;
        if (e instanceof z.ZodError) return textResult(`Invalid arguments: ${e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`, true);
        return textResult(e instanceof Error ? e.message : "tool failed", true);
      }
    },
  };
}
