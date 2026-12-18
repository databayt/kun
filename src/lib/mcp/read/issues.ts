// open_issues: the open work of the caller's own departments, searched by exact labels (the model's words are only ever title words).
import { z } from "zod";
import { textResult } from "../protocol";
import type { Tool } from "../tools";
import { clean } from "../untrusted";
import { findIssues } from "./issues-search";
import type { IssuesFound } from "./issues-search";
import { memberOf } from "./who";

const args = z.object({
  repo: z.string().trim().max(60).optional(),
  query: z.string().trim().max(80).optional(),
  mine: z.boolean().optional(),
});
const SHOWN = 8;
const DAY = 86_400_000;

const age = (iso: string, now: number): string => {
  const d = Math.max(0, Math.floor((now - Date.parse(iso)) / DAY));
  return d === 0 ? "today" : d === 1 ? "1 day" : `${d} days`;
};

/** The text of the tool: how many match, then the most urgent few (priority, then oldest first). */
export function issuesText({ total, rows }: IssuesFound, now: number): string {
  if (!rows.length) return "No open issues match.";
  const top = [...rows]
    .sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9) || Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .slice(0, SHOWN)
    .map((t) => `- ${t.priority === null ? "no priority" : `P${t.priority}`} · ${clean(t.repo, 30)} · ${clean(t.title, 90)} · ${t.holder ? `held by ${clean(t.holder, 30)}` : "unheld"} · ${age(t.createdAt, now)} old`);
  return [`${total} open${total > SHOWN ? `, the ${top.length} most urgent:` : ":"}`, ...top].join("\n");
}

export const openIssues = (find: typeof findIssues = findIssues, clock: () => number = Date.now): Tool => ({
  name: "open_issues",
  team: true,
  description: "Open issues in your departments, the most urgent first: priority, repo, title, who holds it, age. Optionally one repo, words in the title, or only yours.",
  inputSchema: {
    type: "object",
    properties: { repo: { type: "string", description: "A repo name, e.g. mkan" }, query: { type: "string", description: "Words in the title" }, mine: { type: "boolean", description: "Only the ones you hold or were given" } },
  },
  async run(raw, p) {
    const a = args.parse(raw);
    const auth = memberOf(p);
    const found = await find({ departments: auth.profile.departments, repo: a.repo?.toLowerCase(), query: a.query, ...(a.mine ? { mine: auth.login.toLowerCase() } : {}) });
    return textResult(issuesText(found, clock()));
  },
});
