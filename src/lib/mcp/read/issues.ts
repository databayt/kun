// open_issues: the open work of the caller's own departments, filtered from one shared list (the model's words never reach GitHub).
import { z } from "zod";
import { DEPARTMENTS } from "@/lib/machine/contract";
import { textResult } from "../protocol";
import type { Tool } from "../tools";
import { clean } from "../untrusted";
import { findIssues } from "./issues-search";
import type { IssuesFound } from "./issues-search";
import { memberOf } from "./who";

// A model fills an argument it does not need with "" or null: both mean "not given".
const given = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => (v === null || (typeof v === "string" && !v.trim()) ? undefined : v), t.optional());
const args = z.object({
  department: given(z.string().trim().toLowerCase().max(40)),
  repo: given(z.string().trim().toLowerCase().max(80)),
  query: given(z.string().trim().max(80)),
  mine: given(z.boolean()),
});
const SHOWN = 8;
const DAY = 86_400_000;

const age = (iso: string, now: number): string => {
  const d = Math.max(0, Math.floor((now - Date.parse(iso)) / DAY));
  return d === 0 ? "today" : d === 1 ? "1 day" : `${d} days`;
};

/** What was counted, in words: a count said without its filter is a wrong answer ("nine open" when nine have the word). */
export interface Scope {
  department?: string;
  repo?: string;
  query?: string;
  mine?: boolean;
}
const scopeText = (s: Scope): string =>
  [s.mine ? "yours" : "", s.query ? `with "${clean(s.query, 60)}" in the title` : "", s.repo ? `in the ${s.repo} repo` : "in all repos", s.department ? `${s.department} department only` : "all your departments"].filter(Boolean).join(", ");

/** The text of the tool: how many match, then the most urgent few (priority, then oldest first). */
export function issuesText({ total, rows, without, noRepo }: IssuesFound, now: number, scope: Scope = {}, everywhere?: number): string {
  if (noRepo) return `No open issue is in a repo called "${clean(scope.repo, 40)}": check the name, or ask again without repo.`;
  // One department's count is never the company's: the other number stands beside it, so neither is said as the other.
  const beside = [
    ...(without === undefined ? [] : [`Without those title words: ${without} open.`]),
    ...(everywhere === undefined ? [] : [`In all departments, not only ${scope.department}: ${everywhere} open.`]),
  ];
  if (!rows.length) return [`0 open (${scopeText(scope)}).`, ...beside].join("\n");
  const top = [...rows]
    .sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9) || Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .slice(0, SHOWN)
    .map((t) => `- ${t.priority === null ? "no priority" : `P${t.priority}`} · ${clean(t.repo, 30)} · ${clean(t.title, 90)} · ${t.holder ? `held by ${clean(t.holder, 30)}` : "unheld"} · ${age(t.createdAt, now)} old`);
  return [`${total} open (${scopeText(scope)})${total > top.length ? `, the ${top.length} most urgent:` : ":"}`, ...top, ...beside].join("\n");
}

export const openIssues = (find: typeof findIssues = findIssues, clock: () => number = Date.now): Tool => ({
  name: "open_issues",
  team: true,
  description: "Open issues in your departments, the most urgent first: priority, repo, title, who holds it, age. Optionally one repo, words in the title, or only yours.",
  inputSchema: {
    type: "object",
    properties: {
      department: { type: "string", enum: [...DEPARTMENTS], description: "Only when this message names a department; leave out for the whole company" },
      repo: { type: "string", description: "A code repo such as mkan, hogwarts, kun, machine; never a department" },
      query: { type: "string", description: "A topic to find in titles (login, voice). Never words like urgent, open or issue: urgent ones always come first" },
      mine: { type: "boolean", description: "Only the ones you hold or were given" },
    },
  },
  async run(raw, p) {
    const a = args.parse(raw);
    const auth = memberOf(p);
    const own: readonly string[] = auth.profile.departments;
    // "tech" given as a repo is a department: it would otherwise count nothing and be said as "none".
    const named = a.repo?.replace(/^databayt\//, "");
    const isDept = (d?: string): d is string => !!d && (DEPARTMENTS as readonly string[]).includes(d);
    const department = a.department ?? (isDept(named) ? named : undefined);
    const repo = isDept(named) ? undefined : named;
    if (department && !own.includes(department)) return textResult(`Not read: ${clean(department, 40)} is not one of your departments (${own.join(", ")}).`, true);
    const ask = { repo, query: a.query, ...(a.mine ? { mine: auth.login.toLowerCase() } : {}) };
    const found = await find({ departments: department ? [department] : own, ...ask });
    const wide = department && own.length > 1 ? (await find({ departments: own, ...ask })).total : undefined;
    return textResult(issuesText(found, clock(), { department, repo, query: a.query, mine: a.mine }, wide));
  },
});
