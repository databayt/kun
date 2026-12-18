// The search behind open_issues: one for the true count and the oldest, one for the urgent, kept a minute per question. A spoken turn
// cannot load a board (a search answers 100 rows in two seconds, and GitHub allows 30 searches a minute for the whole server).
import { gh } from "@/lib/machine/github";
import { ORG, parseLabels } from "@/lib/machine/tasks";

export interface IssueAsk {
  departments: readonly string[];
  repo?: string;
  query?: string;
  /** A login: only what this person holds or was given. */
  mine?: string;
}
export interface IssueRow {
  id: string;
  repo: string;
  title: string;
  priority: number | null;
  holder: string | null;
  createdAt: string;
}
export interface IssuesFound {
  total: number;
  /** Asked with title words: how many are open without them. */
  without?: number;
  /** The repo asked for does not exist. */
  noRepo?: true;
  rows: IssueRow[];
}

const TTL = 60_000;
const KEPT = 50;
const cache = new Map<string, { at: number; found: IssuesFound }>();
export const forgetIssues = (): void => cache.clear();

/** Letters and digits only: a word of the model's can never become a search qualifier ("repo:", a quote, a minus). */
const words = (s: string): string => s.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").replace(/\b(?:AND|OR|NOT)\b/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
const slug = (s: string): string => (/^[A-Za-z0-9._-]{1,60}$/.test(s) ? s : "");

/** The search text, or null when nothing can be asked. `org:` and `repo:` together mean either of them to GitHub, so only one is sent. */
export function searchText(a: IssueAsk): string | null {
  const depts = a.departments.map((d) => slug(d)).filter(Boolean);
  if (!depts.length) return null;
  const repo = a.repo === undefined ? null : slug(a.repo);
  if (repo === "") return null;
  const mine = a.mine === undefined ? null : slug(a.mine);
  if (mine === "") return null;
  const q = a.query ? words(a.query) : "";
  return [
    repo ? `repo:${ORG}/${repo}` : `org:${ORG}`,
    "is:issue is:open",
    `label:${depts.map((d) => `dept:${d}`).join(",")}`,
    ...(mine ? [`label:for:${mine},holder:${mine}`] : []),
    ...(q ? [`${q} in:title`] : []),
  ].join(" ");
}

interface Hit {
  number: number;
  title: string;
  created_at: string;
  repository_url?: string;
  labels: ({ name?: string } | string)[];
}

async function search(q: string, rows: number): Promise<{ total: number; hits: Hit[]; noRepo?: true }> {
  const res = await gh(`/search/issues?q=${encodeURIComponent(q)}&per_page=${rows}&sort=created&order=asc`);
  // 422 is GitHub's answer for a repo that does not exist.
  if (res.status === 422) return { total: 0, hits: [], noRepo: true };
  if (!res.ok) throw new Error(`github search ${res.status}`);
  const got = (await res.json()) as { total_count: number; items: Hit[] };
  return { total: got.total_count, hits: got.items };
}

const row = (h: Hit): IssueRow => {
  const repo = h.repository_url?.split("/").pop() ?? "";
  const l = parseLabels(h.labels.map((x) => (typeof x === "string" ? x : (x.name ?? ""))));
  return { id: `${repo}#${h.number}`, repo, title: h.title, priority: l.priority, holder: l.holder, createdAt: h.created_at };
};

export async function findIssues(a: IssueAsk, now = Date.now()): Promise<IssuesFound> {
  const q = searchText(a);
  if (!q) return { total: 0, rows: [] };
  const hit = cache.get(q);
  if (hit && now - hit.at < TTL) return hit.found;
  const plain = a.query ? searchText({ ...a, query: undefined }) : null;
  const [all, urgent, wide] = await Promise.all([search(q, 10), search(`${q} label:P0,P1`, 20), plain && plain !== q ? search(plain, 1) : null]);
  const seen = new Set<string>();
  const rows = [...urgent.hits, ...all.hits].map(row).filter((r) => !seen.has(r.id) && !!seen.add(r.id));
  const found: IssuesFound = { total: all.total, rows, ...(wide ? { without: wide.total } : {}), ...(all.noRepo ? { noRepo: true } : {}) };
  if (cache.size >= KEPT) cache.clear();
  cache.set(q, { at: now, found });
  return found;
}
