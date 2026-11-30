// The current sprint, read from the one sprint file (departments/sprint.json). Same rule as
// .claude/scripts/sprint.mjs: the current sprint is the entry whose start..end holds the date, both inclusive.
// The server has no filesystem, so the file comes from raw GitHub (5-minute cache), with the build-time copy
// in sprint.generated.ts as the fallback.
import { z } from "zod";
import type { Sprint } from "./contract";
import { SPRINT_FILE } from "./sprint.generated";

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const bilingual = z.looseObject({ en: z.string(), ar: z.string() });

const taskSchema = z.looseObject({
  id: z.string(),
  dept: z.string().optional(),
  repo: z.string().optional(),
  title: z.string().optional(),
  points: z.number().optional(),
  priority: z.string().optional(),
  private: z.boolean().optional(),
});

const entrySchema = z.looseObject({
  number: z.number().int(),
  title: z.string(),
  start: iso,
  end: iso,
  goal: bilingual,
  goals: z
    .array(z.looseObject({ id: z.string(), en: z.string(), ar: z.string() }))
    .default([]),
  tasks: z.array(taskSchema).default([]),
});

/** Unknown keys are kept, never an error: the file grows ahead of this reader. */
export const sprintFileSchema = z.looseObject({
  sprints: z.array(entrySchema),
});

export type SprintTask = z.infer<typeof taskSchema>;
export type SprintEntry = z.infer<typeof entrySchema>;
export type SprintFile = z.infer<typeof sprintFileSchema>;

/** The sprint holding the date (YYYY-MM-DD), start and end both inclusive; null in a gap. */
export function currentEntry(
  doc: SprintFile,
  today: string,
): SprintEntry | null {
  return doc.sprints.find((s) => s.start <= today && today <= s.end) ?? null;
}

/** The earliest sprint that starts after the date. */
export function nextEntry(doc: SprintFile, today: string): SprintEntry | null {
  return (
    doc.sprints
      .filter((s) => s.start > today)
      .sort((a, b) => (a.start < b.start ? -1 : 1))[0] ?? null
  );
}

/** The contract Sprint for a file entry: the English goal, the end of the last day, the per-product goals. */
export function sprintFromEntry(e: SprintEntry): Sprint {
  return {
    title: e.title,
    goal: e.goal.en,
    endsAt: `${e.end}T23:59:59Z`,
    number: e.number,
    start: e.start,
    goals: e.goals.map((g) => ({ id: g.id, en: g.en, ar: g.ar })),
  };
}

export const todayIso = (now: Date = new Date()): string =>
  now.toISOString().slice(0, 10);

export const SPRINT_URL =
  "https://raw.githubusercontent.com/databayt/kun/main/departments/sprint.json";
const FETCH_TIMEOUT_MS = 3000;
const TTL_MS = 5 * 60 * 1000;
/** After a failed fetch the bundled copy is reused this long, so an outage costs one 3 s wait, not one per request. */
const FAIL_TTL_MS = 30 * 1000;

/** The build-time copy; throws only if the generator wrote something the schema rejects (a build bug). */
export function bundledSprintFile(): SprintFile {
  return sprintFileSchema.parse(SPRINT_FILE);
}

type Fetcher = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

let cache: { at: number; ttl: number; doc: SprintFile } | null = null;

export function resetSprintCache(): void {
  cache = null;
}

/** The live sprint file, or the bundled copy on any failure (network, status, bad JSON, schema miss). */
export async function loadSprintFile(
  opts: { fetcher?: Fetcher; now?: () => number } = {},
): Promise<SprintFile> {
  const now = opts.now ?? Date.now;
  if (cache && now() - cache.at < cache.ttl) return cache.doc;
  const doFetch: Fetcher = opts.fetcher ?? ((u, i) => fetch(u, i));
  try {
    const res = await doFetch(SPRINT_URL, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error("status");
    const doc = sprintFileSchema.parse(await res.json());
    cache = { at: now(), ttl: TTL_MS, doc };
    return doc;
  } catch {
    const doc = bundledSprintFile();
    cache = { at: now(), ttl: FAIL_TTL_MS, doc };
    return doc;
  }
}
