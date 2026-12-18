// The open issues behind open_issues: the organisation's whole list, kept two minutes and shared, then filtered here. GitHub's search
// allows 30 calls a minute for everything that uses our token; a few spoken questions spent it and broke the next ones (18 Dec 2026).
// The plain list is five pages on the 5,000-an-hour limit.
import { unstable_cache } from "next/cache";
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
  department: string;
  priority: number | null;
  holder: string | null;
  assignee: string | null;
  createdAt: string;
}
export interface IssuesFound {
  total: number;
  /** Asked with title words: how many are open without them. */
  without?: number;
  /** No open issue is in a repo of that name. */
  noRepo?: true;
  rows: IssueRow[];
}
export interface OpenList {
  at: number;
  rows: IssueRow[];
}

const FRESH_S = 120;
/** The shared copy is handed out once even when old; past this age it is read again instead. */
const TOO_OLD_MS = 10 * 60_000;
const PAGES_AT_ONCE = 4;
const MAX_PAGES = 12;

interface Raw {
  number: number;
  title: string;
  created_at: string;
  pull_request?: unknown;
  repository?: { name: string };
  labels: ({ name?: string } | string)[];
}

async function page(n: number): Promise<Raw[]> {
  const res = await gh(`/orgs/${ORG}/issues?filter=all&state=open&per_page=100&page=${n}`);
  if (!res.ok) throw new Error(`github issues ${res.status}`);
  return (await res.json()) as Raw[];
}

/** Every open issue that belongs to a department. A page that fails fails the read: a short list would be said as a true count. */
export async function readOpen(now = Date.now()): Promise<OpenList> {
  const raw: Raw[] = [];
  for (let from = 1; from <= MAX_PAGES; from += PAGES_AT_ONCE) {
    const got = await Promise.all(Array.from({ length: PAGES_AT_ONCE }, (_, i) => page(from + i)));
    raw.push(...got.flat());
    if (got[got.length - 1].length < 100) break;
  }
  const seen = new Set<string>();
  const rows = raw.flatMap((r): IssueRow[] => {
    const repo = r.repository?.name ?? "";
    const id = `${repo}#${r.number}`;
    const l = parseLabels(r.labels.map((x) => (typeof x === "string" ? x : (x.name ?? ""))));
    if (r.pull_request || !repo || !l.department || seen.has(id)) return [];
    seen.add(id);
    return [{ id, repo, title: r.title, department: l.department, priority: l.priority, holder: l.holder, assignee: l.assignee, createdAt: r.created_at }];
  });
  return { at: now, rows };
}

const shared = unstable_cache(() => readOpen(), ["open-issues-v1"], { revalidate: FRESH_S, tags: ["open-issues"] });
let memo: { at: number; list: Promise<OpenList> } | null = null;

/** The list, at most ten minutes old; questions asked together share one read, and a failure is not kept. */
export function openList(now = Date.now()): Promise<OpenList> {
  if (memo && now - memo.at < FRESH_S * 1000) return memo.list;
  const list = shared().then((l) => (now - l.at > TOO_OLD_MS ? readOpen() : l));
  const mine = { at: now, list };
  memo = mine;
  list.catch(() => {
    if (memo === mine) memo = null;
  });
  return list;
}

const fold = (s: string): string => s.normalize("NFKC").toLowerCase();
const words = (s: string): string[] => fold(s).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

/** The rows one question is about. */
export function pick(list: OpenList, a: IssueAsk): IssuesFound {
  const inRepo = (r: IssueRow) => !a.repo || fold(r.repo) === fold(a.repo);
  if (a.repo && !list.rows.some(inRepo)) return { total: 0, rows: [], noRepo: true };
  const base = list.rows.filter((r) => inRepo(r) && a.departments.includes(r.department) && (!a.mine || r.holder === a.mine || r.assignee === a.mine));
  const want = a.query ? words(a.query) : [];
  if (!want.length) return { total: base.length, rows: base };
  const rows = base.filter((r) => want.every((w) => fold(r.title).includes(w)));
  return { total: rows.length, rows, without: base.length };
}

export const findIssues = async (a: IssueAsk): Promise<IssuesFound> => pick(await openList(), a);
