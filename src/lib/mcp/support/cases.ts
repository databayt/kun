// School-scoped support cases, read from the hogwarts support inbox and scrubbed before they leave.
// Env: SUPPORT_INBOX_URL (base, default https://balqalam.com — same as scripts/support/inbox.mjs; /api/support/inbox is appended),
//      SUPPORT_INBOX_TOKEN (Bearer), SUPPORT_SCHOOLS (JSON {"alabidae":"<schoolId>"}: school slug -> hogwarts schoolId).
import { scrubText } from "./scrub";

const DEFAULT_BASE = "https://balqalam.com";
const PAGE = 200;
const MAX_PAGES = 5;
const clean = (v: string | undefined) => (v ?? "").replace(/["\r\n]/g, "").trim();

export class CaseError extends Error {}

export function schoolMap(): Record<string, string> {
  try {
    const j: unknown = JSON.parse(process.env.SUPPORT_SCHOOLS || "{}");
    return j && typeof j === "object" && !Array.isArray(j) ? Object.fromEntries(Object.entries(j).filter(([, v]) => typeof v === "string" && v) as [string, string][]) : {};
  } catch {
    return {};
  }
}

interface InboxItem { id: string; schoolId: string | null; door: string; senderRole: string | null; lang: string | null; text: string; attachments?: unknown; status: string; issueNumber: number | null; reply: string | null; repliedAt: string | null; createdAt: string; updatedAt: string }
export interface CaseView { id: string; school: string | null; door: string; status: string; senderRole: string | null; lang: string | null; text: string; reply: string | null; attachments: number; issueNumber: number | null; createdAt: string; updatedAt: string }

async function pull(since: string | undefined, limit: number): Promise<{ items: InboxItem[]; cursor: string | null }> {
  const token = clean(process.env.SUPPORT_INBOX_TOKEN);
  if (!token) throw new CaseError("cases are not configured (no inbox token)");
  const base = (clean(process.env.SUPPORT_INBOX_URL) || DEFAULT_BASE).replace(/\/+$/, "");
  const q = new URLSearchParams({ limit: String(limit), scrubbed: "1" });
  if (since) q.set("since", since);
  const res = await fetch(`${base}/api/support/inbox?${q}`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
  if (!res.ok) throw new CaseError(`inbox answered ${res.status}`);
  const body = (await res.json()) as { items?: InboxItem[]; cursor?: string | null };
  return { items: Array.isArray(body.items) ? body.items : [], cursor: body.cursor ?? null };
}

function view(i: InboxItem, schools: Record<string, string>): CaseView {
  const slug = Object.entries(schools).find(([, id]) => id === i.schoolId)?.[0] ?? null;
  return {
    id: String(i.id),
    school: slug,
    door: i.door,
    status: i.status,
    senderRole: i.senderRole,
    lang: i.lang,
    text: scrubText(i.text).slice(0, 4000),
    reply: i.reply ? scrubText(i.reply).slice(0, 4000) : null,
    attachments: Array.isArray(i.attachments) ? i.attachments.length : 0,
    issueNumber: i.issueNumber,
    createdAt: i.createdAt,
    updatedAt: i.updatedAt,
  };
}

function schoolId(school: string | undefined, schools: Record<string, string>): string | null {
  if (!school) return null;
  const id = schools[school];
  if (!id) throw new CaseError(`unknown school "${school}"`);
  return id;
}

/** Newest first, scrubbed. `school` required for bots (the caller forces it); members may omit it for all configured schools. */
export async function listCases(o: { school?: string; since?: string; limit?: number }): Promise<CaseView[]> {
  const schools = schoolMap();
  const want = schoolId(o.school, schools);
  if (!o.school && !Object.keys(schools).length) throw new CaseError("no schools are configured");
  const limit = Math.max(1, Math.min(50, Math.floor(o.limit ?? 20)));
  const known = new Set(Object.values(schools));
  const out: InboxItem[] = [];
  let since = o.since;
  for (let p = 0; p < MAX_PAGES; p++) {
    const { items, cursor } = await pull(since, PAGE);
    out.push(...items.filter((i) => i.schoolId && (want ? i.schoolId === want : known.has(i.schoolId))));
    if (items.length < PAGE || !cursor || cursor === since) break;
    since = cursor;
  }
  return out.reverse().slice(0, limit).map((i) => view(i, schools));
}

export async function getCase(o: { school?: string; id: string }): Promise<CaseView | null> {
  const schools = schoolMap();
  const want = schoolId(o.school, schools);
  const known = new Set(Object.values(schools));
  let since: string | undefined;
  for (let p = 0; p < MAX_PAGES; p++) {
    const { items, cursor } = await pull(since, PAGE);
    const hit = items.find((i) => String(i.id) === o.id);
    if (hit) return hit.schoolId && (want ? hit.schoolId === want : known.has(hit.schoolId)) ? view(hit, schools) : null; // another school's case is "not found"
    if (items.length < PAGE || !cursor || cursor === since) break;
    since = cursor;
  }
  return null;
}

/** The inbox has no POST: the doors write items themselves. Said honestly instead of faked. */
export function openCase(_o: { school?: string; text: string; lang?: string }): { ok: false; reason: "not-available" } {
  return { ok: false, reason: "not-available" };
}
