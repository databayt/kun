// The Funding tab of Machine → Sales (kun#280): the Funding & Programs board in the Twenty *Databayt* workspace, read and moved
// through the Worker so the key never reaches a teammate machine. Logic only; the routes in src/app/api/machine/sales/funding/ are thin.
// The wave (which ten programs, approved by whom) is pushed by scripts/machine/sales-sync.mjs inside the sales state as `funding`.
import { z } from "zod";
import { CrmError, twentyRest, validCompanyId, validWave, type Fetch, type TwentyConfig } from "./sales";

/** The statuses a teammate may move a program to (the board's other statuses are the owner's triage). */
export const MOVE_STATUSES = ["PREPARING", "SUBMITTED", "INTERVIEW", "ACCEPTED", "REJECTED", "CLAIMED"] as const;
export const MAX_FUNDING_NOTE = 500;
const MAX_PAGES = 5;
// eslint-disable-next-line no-control-regex
const badNoteChar = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

export const fundingStatusSchema = z.object({
  id: z.string().refine(validCompanyId),
  status: z.enum(MOVE_STATUSES),
  note: z.string().trim().max(MAX_FUNDING_NOTE).refine((n) => !badNoteChar.test(n)).optional(),
});
export type FundingStatusInput = z.infer<typeof fundingStatusSchema>;

/** The Worker's key for the Databayt workspace (the school CRM key, TWENTY_API_KEY, is another workspace). */
export function twentyDatabaytFromEnv(env: Record<string, string | undefined> = process.env): TwentyConfig {
  return { key: env.TWENTY_DATABAYT_API_KEY?.trim() || undefined, base: env.TWENTY_API_URL };
}

export interface FundingWave {
  id: string;
  approved: { by: string; at: string } | null;
  programIds: string[];
  variants: Record<string, string>;
}
export interface FundingProgram {
  id: string;
  name: string;
  type: string;
  status: string;
  rung: number | null;
  deadline: string | null;
  country: string | null;
  amountUsd: number | null;
  equity: string | null;
  applyUrl: string | null;
  programUrl: string | null;
  beneficiary: string | null;
  inWave: boolean;
  variant: string | null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The pushed `funding` document as a wave; null when absent or malformed. Variants come from rows [{programId, variantId}]. */
export function parseWave(doc: unknown): FundingWave | null {
  const d = doc as { wave?: unknown; approved?: unknown; rows?: unknown } | null;
  if (!d || typeof d !== "object" || typeof d.wave !== "string" || !validWave(d.wave)) return null;
  const rows = (Array.isArray(d.rows) ? d.rows : [])
    .map((r) => r as { programId?: unknown; variantId?: unknown })
    .filter((r) => typeof r?.programId === "string" && validCompanyId(r.programId));
  const a = d.approved as { by?: unknown; at?: unknown } | null | undefined;
  return {
    id: d.wave,
    approved: a && typeof a.by === "string" && typeof a.at === "string" ? { by: a.by, at: a.at } : null,
    programIds: rows.map((r) => r.programId as string),
    variants: Object.fromEntries(rows.filter((r) => typeof r.variantId === "string").map((r) => [r.programId as string, r.variantId as string])),
  };
}

function linkUrl(v: unknown): string | null {
  if (typeof v === "string") return str(v);
  const l = v as { primaryLinkUrl?: unknown } | null;
  return l && typeof l === "object" ? str(l.primaryLinkUrl) : null;
}

/** One Twenty fundingPrograms record as the contract's program. */
export function toProgram(r: Record<string, unknown>, wave: FundingWave | null): FundingProgram | null {
  const id = r.id;
  if (typeof id !== "string" || !validCompanyId(id)) return null;
  return {
    id,
    name: typeof r.name === "string" ? r.name : "",
    type: typeof r.programType === "string" ? r.programType : "",
    status: typeof r.status === "string" ? r.status : "",
    rung: num(r.ladderRung),
    deadline: str(r.deadline),
    country: str(r.country),
    amountUsd: num(r.amountUsd),
    equity: str(r.equity),
    applyUrl: linkUrl(r.applyUrl),
    programUrl: linkUrl(r.programUrl),
    beneficiary: str(r.beneficiary),
    inWave: !!wave?.programIds.includes(id),
    variant: wave?.variants[id] ?? null,
  };
}

/** inWave first, then deadline ascending (no deadline last), then name — stable for the screen. */
export function sortPrograms(list: FundingProgram[]): FundingProgram[] {
  const t = (p: FundingProgram) => (p.deadline ? Date.parse(p.deadline) || Infinity : Infinity);
  return [...list].sort(
    (a, b) => Number(b.inWave) - Number(a.inWave) || (t(a) === t(b) ? 0 : t(a) < t(b) ? -1 : 1) || a.name.localeCompare(b.name),
  );
}

/** Every program on the board (a page is 200; at most MAX_PAGES), shaped and sorted. */
export async function listPrograms(cfg: TwentyConfig, wave: FundingWave | null, fetchFn: Fetch = fetch): Promise<FundingProgram[]> {
  const out: FundingProgram[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    let path = "fundingPrograms?limit=200&depth=0";
    if (cursor) path += `&starting_after=${encodeURIComponent(cursor)}`;
    const raw = (await twentyRest(cfg, "GET", path, undefined, fetchFn)) as {
      data?: { fundingPrograms?: unknown[] };
      pageInfo?: { hasNextPage?: boolean; endCursor?: string };
    };
    for (const r of raw?.data?.fundingPrograms ?? []) {
      const p = toProgram(r as Record<string, unknown>, wave);
      if (p) out.push(p);
    }
    if (!raw?.pageInfo?.hasNextPage || !raw.pageInfo.endCursor) break;
    cursor = raw.pageInfo.endCursor;
  }
  return sortPrograms(out);
}

/** Moves one program to `status`; a note, when given, is written to Twenty and linked to the program. */
export async function moveStatus(
  cfg: TwentyConfig,
  input: FundingStatusInput,
  by: string,
  fetchFn: Fetch = fetch,
): Promise<{ status: string }> {
  await twentyRest(cfg, "PATCH", `fundingPrograms/${input.id}`, { status: input.status }, fetchFn);
  if (input.note) {
    const n = (await twentyRest(cfg, "POST", "notes", { title: `Funding ${input.status} by ${by}`, bodyV2: { markdown: input.note } }, fetchFn)) as {
      data?: { createNote?: { id?: string } };
    };
    const noteId = n?.data?.createNote?.id;
    if (!noteId) throw new CrmError("crm_refused", 502);
    await twentyRest(cfg, "POST", "noteTargets", { noteId, targetFundingProgramId: input.id }, fetchFn);
  }
  return { status: input.status };
}
