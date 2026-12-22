// Sales for the Kun desktop app without the Mac's files: the Mac pushes its sales state here, teammates read it,
// and the few hands (log a touch, mark paid, approve a wave, open WhatsApp) go through routes that write to Twenty
// (the CRM) with a Worker secret. Logic only; the routes in src/app/api/machine/sales/ are thin.
// Mirrors machine/src/components/sales/rust.rs (ids, kinds, limits) and hogwarts scripts/funnel/log.ts (what is written).
import { z } from "zod";
import type { Profile } from "./profiles";

export const STATE_KEY = "sales:state";
export const APPROVALS_KEY = "sales:approvals";
export const DEFAULT_TWENTY = "https://crm-api.databayt.org";

/** The kinds log.ts records. */
export const LOG_KINDS = ["sent", "replied", "paid", "note"] as const;
export type LogKind = (typeof LOG_KINDS)[number];
export const MAX_NOTE = 500;
export const MAX_TOUCH = 99;
/** The biggest state document accepted, in bytes of JSON. */
export const MAX_STATE_BYTES = 900_000;
/** Ids per Twenty `id[in]` filter (they ride in the query string). */
export const IDS_PER_FILTER = 50;
const MAX_NAME_IDS = 400;
const MAX_PIPELINE_PAGES = 10;

/** A company id as Twenty writes it: a UUID (hex and dashes, 36 characters). */
export const validCompanyId = (s: string): boolean =>
  s.length === 36 && /^[0-9a-fA-F-]+$/.test(s);
/** A wave id: letters, digits, `-`, `_`, `.`; 1 to 64 characters; never `..` or a leading dot. */
export const validWave = (s: string): boolean =>
  s.length >= 1 &&
  s.length <= 64 &&
  !s.startsWith(".") &&
  !s.includes("..") &&
  /^[A-Za-z0-9._-]+$/.test(s);

const companyId = z.string().refine(validCompanyId);
const wave = z.string().refine(validWave);
// eslint-disable-next-line no-control-regex
const badNoteChar = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

export const touchSchema = z.object({
  companyId,
  kind: z.enum(LOG_KINDS),
  note: z
    .string()
    .trim()
    .max(MAX_NOTE)
    .refine((n) => !badNoteChar.test(n))
    .optional(),
  touch: z.number().int().min(1).max(MAX_TOUCH).optional(),
});
export type TouchInput = z.infer<typeof touchSchema>;

export const paidSchema = z.object({ companyId });
export const approveSchema = z.object({ wave });
export const namesSchema = z.object({
  ids: z.array(companyId).min(1).max(MAX_NAME_IDS),
});

/** The four documents the Mac reads from disk; each is a JSON object or null (file absent). */
const doc = z.record(z.string(), z.unknown()).nullable();
export const stateSchema = z.object({
  today: doc,
  wave: doc,
  /** Every wave as `{list}`, oldest first; optional so a Mac that does not push it yet still validates. */
  waves: doc.optional(),
  metrics: doc,
  variants: doc,
  /** The newest funding wave proposal (kun#280); optional so a Mac that does not push it yet still validates. */
  funding: doc.optional(),
  /** What goes out today (hogwarts scripts/funnel/out-today.ts --json: ids and counts, never a name, phone or email); optional so a Mac that does not push it yet still validates. */
  out: doc.optional(),
});
export type PushedState = z.infer<typeof stateSchema>;

export interface SalesState extends PushedState {
  pushedAt: string;
  pushedBy: string;
}
export interface Approval {
  wave: string;
  by: string;
  at: string;
}

// ---------------------------------------------------------------------------------------------
// Rights
// ---------------------------------------------------------------------------------------------

/** Any machine whose departments include sales may read the state and use the hands. */
export const canUseSales = (p: Profile): boolean =>
  p.departments.includes("sales");
/** Only the engine Mac (machines/<login>.json access.host) may push the Mac's state or collect approvals. */
export const canPush = (p: Profile): boolean => p.engine === true;
/** May send outreach: the engine Mac, or a machine its registry file says may run it. */
export const canRunSales = (p: Profile): boolean => canPush(p) || p.salesRun === true;

// ---------------------------------------------------------------------------------------------
// Twenty
// ---------------------------------------------------------------------------------------------

export interface TwentyConfig {
  key: string | undefined;
  base?: string | undefined;
}
export type Fetch = typeof fetch;

export class CrmError extends Error {
  constructor(
    readonly code:
      "crm_not_configured" | "crm_unreachable" | "crm_refused" | "not_found",
    readonly status: number,
  ) {
    super(code);
  }
}

/** `{key, base}` from the Worker environment; the key is a secret and never leaves the module. */
export function twentyFromEnv(
  env: Record<string, string | undefined> = process.env,
): TwentyConfig {
  return {
    key: env.TWENTY_API_KEY?.trim() || undefined,
    base: env.TWENTY_API_URL,
  };
}

function twentyBase(base: string | undefined): string {
  const b = (base ?? "").trim().replace(/\/+$/, "");
  return b.startsWith("https://") ? b : DEFAULT_TWENTY;
}

/** One Twenty REST call. Never logs or returns the key; an answer's body is not copied into an error. */
export async function twentyRest(
  cfg: TwentyConfig,
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: unknown,
  fetchFn: Fetch = fetch,
): Promise<unknown> {
  if (!cfg.key) throw new CrmError("crm_not_configured", 503);
  let res: Response;
  try {
    res = await fetchFn(`${twentyBase(cfg.base)}/rest/${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${cfg.key}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new CrmError("crm_unreachable", 502);
  }
  if (res.status === 404) throw new CrmError("not_found", 404);
  if (!res.ok) throw new CrmError("crm_refused", 502);
  return res.json().catch(() => ({}));
}

const BEFORE_WARM = new Set(["COLD", "PROSPECT", "SHORTLISTED", "CONTACTED"]);
const BEFORE_CONTACTED = new Set(["COLD", "PROSPECT", "SHORTLISTED"]);

export interface Patch {
  fields: Record<string, unknown>;
  /** A failure of this write is ignored (the live workspace may lack the column). */
  bestEffort?: boolean;
}
export interface TouchPlan {
  /** The stage the company moves to, null when unchanged. */
  stage: string | null;
  patches: Patch[];
  /** A Twenty note to create and link to the company. */
  note?: { title: string; markdown: string };
}

/** What log.ts writes to Twenty for one touch, given the company's current stage. Pure. */
export function planTouch(
  stage: string,
  input: TouchInput,
  by: string,
  at: string,
): TouchPlan {
  const s = stage.toUpperCase();
  const plan: TouchPlan = { stage: null, patches: [] };
  if (input.kind === "sent") {
    if (BEFORE_CONTACTED.has(s)) plan.stage = "CONTACTED";
    plan.patches.push({
      fields: {
        outreachStatus: "SENT",
        lastOutreachAt: at,
        ...(plan.stage ? { stage: plan.stage } : {}),
      },
    });
    plan.patches.push({
      fields: {
        lastTouchAt: at,
        ...(input.touch ? { touchNumber: input.touch } : {}),
      },
      bestEffort: true,
    });
  } else if (input.kind === "replied") {
    if (BEFORE_WARM.has(s)) plan.stage = "WARM";
    // Stage ALONE first, outreachStatus second: the WARM applier ignores a combined change as the workflow's echo.
    if (plan.stage) plan.patches.push({ fields: { stage: plan.stage } });
    plan.patches.push({ fields: { outreachStatus: "REPLIED" } });
  } else if (input.kind === "paid") {
    if (s !== "PAID") {
      plan.stage = "PAID";
      plan.patches.push({ fields: { stage: "PAID" } });
    }
  } else {
    plan.note = { title: `Note by ${by}`, markdown: input.note ?? "" };
  }
  return plan;
}

export interface Logged {
  event: LogKind;
  stage: string | null;
}

/** Records one touch in Twenty as `by`, exactly as hogwarts log.ts does (minus the Mac-local wave ledger). */
export async function logTouch(
  cfg: TwentyConfig,
  input: TouchInput,
  by: string,
  fetchFn: Fetch = fetch,
  now: () => Date = () => new Date(),
): Promise<Logged> {
  if (input.kind === "note" && !input.note)
    throw new CrmError("crm_refused", 400);
  const res = (await twentyRest(
    cfg,
    "GET",
    `companies/${input.companyId}`,
    undefined,
    fetchFn,
  )) as {
    data?: { company?: { stage?: string } };
  };
  const co = res?.data?.company;
  if (!co) throw new CrmError("not_found", 404);
  const plan = planTouch(co.stage ?? "", input, by, now().toISOString());
  for (const p of plan.patches) {
    try {
      await twentyRest(
        cfg,
        "PATCH",
        `companies/${input.companyId}`,
        p.fields,
        fetchFn,
      );
    } catch (e) {
      if (
        !p.bestEffort ||
        (e instanceof CrmError && e.code === "crm_not_configured")
      )
        throw e;
    }
  }
  if (plan.note) {
    const n = (await twentyRest(
      cfg,
      "POST",
      "notes",
      { title: plan.note.title, bodyV2: { markdown: plan.note.markdown } },
      fetchFn,
    )) as {
      data?: { createNote?: { id?: string } };
    };
    const noteId = n?.data?.createNote?.id;
    if (!noteId) throw new CrmError("crm_refused", 502);
    await twentyRest(
      cfg,
      "POST",
      "noteTargets",
      { noteId, targetCompanyId: input.companyId },
      fetchFn,
    );
  }
  return { event: input.kind, stage: plan.stage };
}

/** The WhatsApp digits of a company record: `schoolPhone`, else the `phones` composite; "" when none. */
export function phoneDigits(record: unknown): string {
  const r = record as { data?: { company?: Record<string, unknown> } } | null;
  const c =
    r?.data?.company ?? (record as Record<string, unknown> | null) ?? {};
  const digits = (v: unknown) =>
    typeof v === "string" || typeof v === "number"
      ? String(v).replace(/\D/g, "")
      : "";
  const direct = digits(c.schoolPhone);
  if (direct) return direct;
  const p = c.phones as Record<string, unknown> | undefined;
  if (!p || typeof p !== "object") return "";
  const number = digits(p.primaryPhoneNumber);
  if (!number) return "";
  const code = digits(p.primaryPhoneCallingCode);
  return number.startsWith(code) && number.length > 10
    ? number
    : `${code}${number}`;
}

/** The digits of one company's phone; "" when it has none. The caller returns it to one request and logs nothing. */
export async function companyPhone(
  cfg: TwentyConfig,
  id: string,
  fetchFn: Fetch = fetch,
): Promise<string> {
  return phoneDigits(
    await twentyRest(cfg, "GET", `companies/${id}`, undefined, fetchFn),
  );
}

export interface Company {
  id: string;
  name: string;
  stage: string;
  /** The workspace member who owns the account (an id); "" when nobody does. */
  ownerId: string;
  /** That member's display name; "" when unknown. Never an email or phone. */
  owner: string;
}

/** One page of `companies`: the records and the cursor of the next page. */
export function parseCompanies(raw: unknown): {
  companies: Company[];
  next: string | null;
} {
  const v = (raw ?? {}) as {
    data?: { companies?: unknown[] };
    companies?: unknown[];
    pageInfo?: { hasNextPage?: boolean; endCursor?: string };
  };
  const rows = v.data?.companies ?? v.companies ?? [];
  const companies = (Array.isArray(rows) ? rows : [])
    .map((c) => c as Record<string, unknown>)
    .filter((c) => typeof c.id === "string" && validCompanyId(c.id))
    .map((c) => ({
      id: c.id as string,
      name: typeof c.name === "string" ? c.name : "",
      stage: typeof c.stage === "string" ? c.stage.toUpperCase() : "",
      ownerId: typeof c.accountOwnerId === "string" ? c.accountOwnerId : "",
      owner: "",
    }));
  const next =
    v.pageInfo?.hasNextPage && v.pageInfo.endCursor
      ? v.pageInfo.endCursor
      : null;
  return { companies, next };
}

/** Workspace member id → display name, from a `workspaceMembers` page. Only id and name are read (no email, no avatar). */
export function parseMembers(raw: unknown): Map<string, string> {
  const v = (raw ?? {}) as {
    data?: { workspaceMembers?: unknown[] };
    workspaceMembers?: unknown[];
  };
  const rows = v.data?.workspaceMembers ?? v.workspaceMembers ?? [];
  const out = new Map<string, string>();
  for (const m of Array.isArray(rows) ? rows : []) {
    const r = m as { id?: unknown; name?: { firstName?: unknown; lastName?: unknown } };
    const name = [r.name?.firstName, r.name?.lastName]
      .filter((x): x is string => typeof x === "string")
      .join(" ")
      .trim();
    if (typeof r.id === "string" && name) out.set(r.id, name);
  }
  return out;
}

/** Fills each company's owner name; a failed or empty members read leaves the names blank, never fails the list. */
async function withOwners(
  cfg: TwentyConfig,
  companies: Company[],
  fetchFn: Fetch,
): Promise<Company[]> {
  if (!companies.some((c) => c.ownerId)) return companies;
  try {
    const members = parseMembers(
      await twentyRest(
        cfg,
        "GET",
        "workspaceMembers?limit=200&depth=0",
        undefined,
        fetchFn,
      ),
    );
    return companies.map((c) => ({ ...c, owner: members.get(c.ownerId) ?? "" }));
  } catch {
    return companies;
  }
}

export const OPEN_FILTER = "and(stage[neq]:COLD,stage[neq]:LOST)";

/** `id[in]:[a,b]` for each run of at most IDS_PER_FILTER valid ids. */
export function idsFilters(ids: string[]): string[] {
  const valid = ids.filter(validCompanyId);
  const out: string[] = [];
  for (let i = 0; i < valid.length; i += IDS_PER_FILTER)
    out.push(`id[in]:[${valid.slice(i, i + IDS_PER_FILTER).join(",")}]`);
  return out;
}

/** The companies one Twenty `filter` matches, following pages (at most `maxPages` of 200). */
export async function companiesWhere(
  cfg: TwentyConfig,
  filter: string,
  fetchFn: Fetch = fetch,
  maxPages = MAX_PIPELINE_PAGES,
): Promise<Company[]> {
  const out: Company[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < maxPages; i++) {
    let path = `companies?limit=200&depth=0&filter=${encodeURIComponent(filter)}`;
    if (cursor) path += `&starting_after=${encodeURIComponent(cursor)}`;
    const page = parseCompanies(
      await twentyRest(cfg, "GET", path, undefined, fetchFn),
    );
    out.push(...page.companies);
    if (!page.next) break;
    cursor = page.next;
  }
  return out;
}

export async function namesOf(
  cfg: TwentyConfig,
  ids: string[],
  fetchFn: Fetch = fetch,
): Promise<Company[]> {
  const out: Company[] = [];
  for (const f of idsFilters(ids))
    out.push(...(await companiesWhere(cfg, f, fetchFn, 1)));
  return withOwners(cfg, out, fetchFn);
}

export async function openPipeline(
  cfg: TwentyConfig,
  fetchFn: Fetch = fetch,
): Promise<Company[]> {
  const open = (await companiesWhere(cfg, OPEN_FILTER, fetchFn)).filter(
    (c) => c.stage !== "" && c.stage !== "COLD" && c.stage !== "LOST",
  );
  return withOwners(cfg, open, fetchFn);
}

// ---------------------------------------------------------------------------------------------
// Store: the state and the pending approvals (MachineKv rows)
// ---------------------------------------------------------------------------------------------

/** The slice of MachineKv these helpers use (so a test can pass a map). */
export interface Store {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, by: string): Promise<void>;
  /**
   * A read-modify-write that cannot lose another caller's write: `fn` gets the current value and returns the next one (or
   * undefined for no write), and runs again when someone else wrote in between. Throws StoreBusy after a few lost races.
   * A store without it (a test's map) falls back to get then set, see updateKey.
   */
  mutate?(key: string, fn: (current: unknown) => unknown, by: string): Promise<void>;
}

/** Too many concurrent writers to one key: the caller answers 503 and the person tries again. */
export class StoreBusy extends Error {
  constructor() {
    super("store_busy");
  }
}

/** Read-modify-write one key. `fn` must be pure: it may run more than once. Returning undefined leaves the key alone. */
export async function updateKey(store: Store, key: string, by: string, fn: (current: unknown) => unknown): Promise<void> {
  if (store.mutate) return store.mutate(key, fn, by);
  const next = fn(await store.get(key));
  if (next !== undefined) await store.set(key, next, by);
}

export function makeState(body: PushedState, by: string, now: Date = new Date()): SalesState {
  return { ...body, pushedAt: now.toISOString(), pushedBy: by };
}

export const stateTooBig = (body: unknown): boolean => JSON.stringify(body).length > MAX_STATE_BYTES;

export async function putState(store: Store, state: SalesState): Promise<void> {
  await store.set(STATE_KEY, state, state.pushedBy);
}
export async function getState(store: Store): Promise<SalesState | null> {
  const v = await store.get(STATE_KEY);
  return v && typeof v === "object" && !Array.isArray(v) ? (v as SalesState) : null;
}

function approvalsOf(v: unknown): Approval[] {
  return (Array.isArray(v) ? v : [])
    .map((x) => x as Partial<Approval> | null)
    .filter((a): a is Approval => !!a && typeof a.wave === "string" && validWave(a.wave) && typeof a.by === "string" && typeof a.at === "string")
    .sort((a, b) => a.at.localeCompare(b.at));
}
export async function pendingApprovals(store: Store): Promise<Approval[]> {
  return approvalsOf(await store.get(APPROVALS_KEY));
}

/** Records an approval; approving the same wave twice keeps the first. Safe against two people approving at once. */
export async function addApproval(store: Store, a: Approval): Promise<Approval> {
  let result = a;
  await updateKey(store, APPROVALS_KEY, a.by, (cur) => {
    const all = approvalsOf(cur);
    const have = all.find((x) => x.wave === a.wave);
    result = have ?? a;
    return have ? undefined : [...all, a];
  });
  return result;
}
export async function clearApproval(store: Store, waveId: string, by: string): Promise<void> {
  await updateKey(store, APPROVALS_KEY, by, (cur) => {
    const all = approvalsOf(cur);
    return all.some((x) => x.wave === waveId) ? all.filter((x) => x.wave !== waveId) : undefined;
  });
}
