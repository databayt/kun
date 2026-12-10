// Team jobs of Machine (kun#299): teammates ask to run, pause or resume a listed job; the Mac (scripts/machine/sales-sync.mjs)
// reads the requests, runs them with jobs.mjs and pushes the jobs' states back. Logic only; the route is src/app/api/machine/sales/jobs/.
// The allowed list is the union of every department's settings.json `jobs` (the Worker compiles the files in): a key outside it is
// never accepted, and never run on the Mac either. A listing belongs to one department; a key may be listed by several, each with
// its own repos and confirm. A person sees a job when ANY listing is in one of their departments and reaches one of their repos.
import { z } from "zod";
import business from "../../../departments/business/settings.json";
import image from "../../../departments/image/settings.json";
import marketing from "../../../departments/marketing/settings.json";
import rnd from "../../../departments/rnd/settings.json";
import sales from "../../../departments/sales/settings.json";
import support from "../../../departments/support/settings.json";
import tech from "../../../departments/tech/settings.json";
import video from "../../../departments/video/settings.json";
import type { Profile } from "./profiles";
import type { Bilingual } from "./crm";
import type { Store } from "./sales";

export const JOB_VERBS = ["run", "pause", "resume"] as const;
export type JobVerb = (typeof JOB_VERBS)[number];
export const JOBS_STATE_KEY = "sales:jobs";
export const JOB_REQUESTS_KEY = "sales:job-requests";
/** A request older than this is expired: never returned, never run. */
export const REQUEST_TTL_MS = 60 * 60 * 1000;
const MAX_JOBS = 100;
const MAX_REQUESTS = 200;

/** Every department's settings document, by department id. */
export const DEPARTMENT_SETTINGS: Record<string, unknown> = { business, image, marketing, rnd, sales, support, tech, video };

/** One listing of a job in one department's settings. */
export interface JobDef {
  key: string;
  /** The department whose settings.json lists it. */
  department: string;
  /** Repos the job belongs to; null = every repo. */
  repos: string[] | null;
  confirm: Bilingual | null;
}
export interface JobRequest {
  id: string;
  key: string;
  verb: JobVerb;
  by: string;
  at: string;
}
export interface JobState {
  key: string;
  state: string;
  paused: boolean;
  lastOk: string | null;
  next: string | null;
  actions: string[];
  /** The masked tail of the job's log, pushed by the Mac (machine#138); absent when the job has none. */
  log?: JobLog;
}
export interface JobLog {
  path: string;
  at: string;
  lines: string[];
}

const strList = (v: unknown): string[] | null =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null;
const bilingual = (v: unknown): Bilingual | null => {
  const b = v as { en?: unknown; ar?: unknown } | null;
  return b && typeof b.en === "string" && typeof b.ar === "string"
    ? { en: b.en, ar: b.ar }
    : null;
};

/** The listings of one settings document, filed under `department`; a missing or malformed list means nothing is allowed. */
export function jobsFromSettings(doc: unknown, department: string): JobDef[] {
  const list = (doc as { jobs?: unknown } | null)?.jobs;
  if (!Array.isArray(list)) return [];
  const out: JobDef[] = [];
  for (const j of list) {
    const r = j as { key?: unknown; repos?: unknown; confirm?: unknown } | null;
    if (
      r &&
      typeof r.key === "string" &&
      r.key &&
      !out.some((o) => o.key === r.key)
    )
      out.push({
        key: r.key,
        department,
        repos: strList(r.repos),
        confirm: bilingual(r.confirm),
      });
  }
  return out;
}

/** The union of every department's listings (a key listed twice stays two entries). */
export function allJobs(
  docs: Record<string, unknown> = DEPARTMENT_SETTINGS,
): JobDef[] {
  return Object.entries(docs).flatMap(([d, doc]) => jobsFromSettings(doc, d));
}

/** The listings this profile may see: a department of theirs lists it, and its repos intersect the profile's (no repos = any). */
export function visibleJobs(p: Profile, defs: JobDef[] = allJobs()): JobDef[] {
  return defs.filter(
    (d) =>
      (p.departments as string[]).includes(d.department) &&
      (!d.repos || d.repos.some((r) => p.repos.includes(r))),
  );
}

export const requestSchema = z.object({
  key: z.string().min(1).max(100),
  verb: z.enum(JOB_VERBS),
  confirm: z.boolean().optional(),
});
export type RequestInput = z.infer<typeof requestSchema>;
export const deleteSchema = z.object({ id: z.string().min(1).max(64) });
const logSchema = z.object({
  path: z.string().max(300),
  at: z.string().max(40),
  lines: z.array(z.string().max(200)).max(40),
});
const stateRow = z
  .object({
    key: z.string().min(1).max(100),
    state: z.string().max(20),
    paused: z.boolean(),
    lastOk: z.string().max(40).nullish(),
    last_ok: z.string().max(40).nullish(),
    next: z.string().max(40).nullish(),
    actions: z.array(z.string().max(20)).max(6),
    log: logSchema.optional(),
  })
  .transform((r): JobState => ({
    key: r.key,
    state: r.state,
    paused: r.paused,
    lastOk: r.lastOk ?? r.last_ok ?? null,
    next: r.next ?? null,
    actions: r.actions,
    ...(r.log ? { log: r.log } : {}),
  }));
export const putSchema = z.object({ jobs: z.array(stateRow).max(MAX_JOBS) });

const fresh = (r: JobRequest, now: Date): boolean => {
  const t = Date.parse(r.at);
  return (
    Number.isFinite(t) &&
    now.getTime() - t < REQUEST_TTL_MS &&
    t <= now.getTime() + 60_000
  );
};

/** The unexpired requests, one per key+verb (the oldest), oldest first. */
export async function pendingRequests(
  store: Store,
  now: Date = new Date(),
): Promise<JobRequest[]> {
  const v = await store.get(JOB_REQUESTS_KEY);
  const seen = new Set<string>();
  return (Array.isArray(v) ? v : [])
    .map((x) => x as Partial<JobRequest> | null)
    .filter(
      (r): r is JobRequest =>
        !!r &&
        typeof r.id === "string" &&
        typeof r.key === "string" &&
        typeof r.by === "string" &&
        typeof r.at === "string" &&
        (JOB_VERBS as readonly string[]).includes(r.verb as string),
    )
    .filter((r) => fresh(r, now))
    .sort((a, b) => a.at.localeCompare(b.at))
    .filter((r) => {
      const k = `${r.key}\u0000${r.verb}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

export type RequestResult =
  | { ok: true; request: JobRequest }
  | { ok: false; reason: "confirm"; why: Bilingual }
  | { ok: false; reason: "unknown_job" };

/** Records one request. The key must be listed in a department and repos visible to the caller; a `run` of a job with a confirm text needs confirm:true. */
export async function requestJob(
  store: Store,
  p: Profile,
  by: string,
  input: RequestInput,
  defs: JobDef[] = allJobs(),
  now: Date = new Date(),
): Promise<RequestResult> {
  const seen = visibleJobs(p, defs).filter((d) => d.key === input.key);
  if (!seen.length) return { ok: false, reason: "unknown_job" };
  // Any visible listing with a confirm text makes the run need it.
  const confirm = seen.find((d) => d.confirm)?.confirm;
  if (input.verb === "run" && confirm && input.confirm !== true)
    return { ok: false, reason: "confirm", why: confirm };
  const pending = await pendingRequests(store, now);
  const have = pending.find(
    (r) => r.key === input.key && r.verb === input.verb,
  );
  if (have) return { ok: true, request: have };
  const request: JobRequest = {
    id: crypto.randomUUID(),
    key: input.key,
    verb: input.verb,
    by,
    at: now.toISOString(),
  };
  // Expired rows are dropped on the way, so the document never grows.
  await store.set(
    JOB_REQUESTS_KEY,
    [...pending, request].slice(-MAX_REQUESTS),
    by,
  );
  return { ok: true, request };
}

/** Clears one request (the Mac deletes it before it runs it). */
export async function clearRequest(
  store: Store,
  id: string,
  by: string,
): Promise<void> {
  const v = await store.get(JOB_REQUESTS_KEY);
  const all = Array.isArray(v) ? (v as JobRequest[]) : [];
  if (all.some((r) => r?.id === id)) {
    await store.set(
      JOB_REQUESTS_KEY,
      all.filter((r) => r?.id !== id),
      by,
    );
  }
}

export interface PushedJobs {
  jobs: JobState[];
  pushedAt: string;
  pushedBy: string;
}

/** The Mac's states; only keys of the list are kept. */
export async function putJobStates(
  store: Store,
  jobs: JobState[],
  by: string,
  defs: JobDef[] = allJobs(),
  now: Date = new Date(),
): Promise<PushedJobs> {
  const allowed = new Set(defs.map((d) => d.key));
  const doc: PushedJobs = {
    jobs: jobs.filter((j) => allowed.has(j.key)),
    pushedAt: now.toISOString(),
    pushedBy: by,
  };
  await store.set(JOBS_STATE_KEY, doc, by);
  return doc;
}

/** What GET returns: the states and the pending requests of the jobs the caller sees. */
export async function jobsView(
  store: Store,
  p: Profile,
  defs: JobDef[] = allJobs(),
  now: Date = new Date(),
): Promise<{
  jobs: JobState[];
  pushedAt: string | null;
  pending: JobRequest[];
}> {
  const keys = new Set(visibleJobs(p, defs).map((d) => d.key));
  const doc = (await store.get(JOBS_STATE_KEY)) as Partial<PushedJobs> | null;
  const jobs = Array.isArray(doc?.jobs)
    ? doc.jobs.filter((j) => keys.has(j?.key))
    : [];
  const pending = (await pendingRequests(store, now)).filter((r) =>
    keys.has(r.key),
  );
  return {
    jobs,
    pushedAt: typeof doc?.pushedAt === "string" ? doc.pushedAt : null,
    pending,
  };
}

/** What the Mac reads: every unexpired request whose key is still in the list. */
export async function engineRequests(
  store: Store,
  defs: JobDef[] = allJobs(),
  now: Date = new Date(),
): Promise<JobRequest[]> {
  const keys = new Set(defs.map((d) => d.key));
  return (await pendingRequests(store, now)).filter((r) => keys.has(r.key));
}
