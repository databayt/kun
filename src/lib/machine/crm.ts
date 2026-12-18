// The CRM board of Machine → Sales for teammates (kun#299, machine#95): list, search, add, move and note the records of three
// Twenty workspaces through the Worker, so no key reaches a teammate's computer. Logic only; the routes in
// src/app/api/machine/sales/crm/ are thin. Field names were read from the live schemas with GET requests (2026-12-08):
//   hogwarts `companies`   stage, accountOwnerId, schoolPhone (text), address.addressCity      notes -> targetCompanyId
//   mkan     `tenants`     stage, phone (composite), needSummary                                notes -> targetTenantId
//   mkan     `deals`       stage, name ("K6682 · +250…": a phone rides in it, scrubbed below), tenantId   -> targetDealId
//   databayt `websiteLeads` stage, phone (text), city, auditFinding, fingerprint, source        notes -> targetWebsiteLeadId
// Only hogwarts has an owner column. Twenty allows about 100 requests a minute: a list costs at most two calls.
import { z } from "zod";
import { twentyDatabaytFromEnv } from "./funding";
import type { Profile } from "./profiles";
import {
  CrmError,
  parseMembers,
  twentyFromEnv,
  twentyRest,
  validCompanyId,
  type Fetch,
  type TwentyConfig,
} from "./sales";

export const CRM_REPOS = ["hogwarts", "mkan", "kun"] as const;
export const CRM_SUBS = ["leads", "deals", "payments"] as const;
export type CrmRepo = (typeof CRM_REPOS)[number];
export type CrmSub = (typeof CRM_SUBS)[number];
export type Bilingual = { en: string; ar: string };

export const MAX_RECORDS = 50;
export const MAX_QUERY = 60;
/** 12,000 rows; hogwarts holds 3,902 (2026-12-08). Past it an add is refused, never let through half checked. */
const MAX_SCAN_PAGES = 60;
const MAX_MATCHES = 5;
// eslint-disable-next-line no-control-regex
const badChar = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

// ---------------------------------------------------------------------------------------------
// Adapters: what each workspace calls things
// ---------------------------------------------------------------------------------------------

interface StageSet {
  /** Every stage the object has, in board order. */
  all: string[];
  /** The stages each sub shows; the rest are targets only. */
  subs: Record<CrmSub, string[]>;
}
interface Adapter {
  /** REST collection path and the key its list answer uses. */
  path: string;
  list: string;
  /** The key of a single record answer, and of a create answer. */
  one: string;
  created: string;
  /** The noteTargets column that links a note to this object. */
  fk: string;
  stages: StageSet;
  /** Stage → why it needs a yes (the server enforces it; the app asks). */
  guards: Partial<Record<string, Bilingual>>;
}

const SAME = (
  all: string[],
  leads: string[],
  deals: string[],
  payments: string[],
): StageSet => ({
  all,
  subs: { leads, deals, payments },
});

const ADAPTERS: Record<CrmRepo, (sub: CrmSub) => Adapter> = {
  hogwarts: () => ({
    path: "companies",
    list: "companies",
    one: "company",
    created: "createCompany",
    fk: "targetCompanyId",
    stages: SAME(
      [
        "COLD",
        "PROSPECT",
        "SHORTLISTED",
        "CONTACTED",
        "WARM",
        "DISCOVERY",
        "DEMO",
        "TRIAL",
        "PILOT",
        "PAID",
        "DORMANT",
        "LOST",
      ],
      ["COLD", "PROSPECT", "SHORTLISTED", "CONTACTED"],
      ["WARM", "DISCOVERY", "DEMO", "TRIAL", "PILOT"],
      ["PAID"],
    ),
    guards: {
      SHORTLISTED: {
        en: "This starts the outreach workflow to this school.",
        ar: "هذا يبدأ مسار التواصل مع هذه المدرسة.",
      },
      WARM: {
        en: "This creates a lead in production Hogwarts.",
        ar: "هذا ينشئ عميلاً محتملاً في هوغورتس الحية.",
      },
    },
  }),
  // Tenants are the leads; a deal is the deal and the payment (SIGNED, PAID). LOST is a stage of both objects.
  mkan: (sub) =>
    sub === "leads"
      ? {
          path: "tenants",
          list: "tenants",
          one: "tenant",
          created: "createTenant",
          fk: "targetTenantId",
          stages: SAME(
            ["NEW", "SHOWN_HOMES", "PICKED", "VIEWING", "SIGNED", "LOST"],
            ["NEW", "SHOWN_HOMES", "PICKED", "VIEWING", "SIGNED", "LOST"],
            [],
            [],
          ),
          guards: {},
        }
      : {
          path: "deals",
          list: "deals",
          one: "deal",
          created: "createDeal",
          fk: "targetDealId",
          stages: SAME(
            [
              "PICKED",
              "BROKER_ASKED",
              "BROKER_YES",
              "TIME_PROPOSED",
              "VIEWING_BOOKED",
              "VIEWED",
              "STALLED",
              "SIGNED",
              "PAID",
              "LOST",
            ],
            [],
            [
              "PICKED",
              "BROKER_ASKED",
              "BROKER_YES",
              "TIME_PROPOSED",
              "VIEWING_BOOKED",
              "VIEWED",
              "STALLED",
            ],
            ["SIGNED", "PAID"],
          ),
          guards: {
            VIEWED: {
              en: "This marks the viewing as done on a live Mkan deal.",
              ar: "هذا يسجّل المعاينة منتهية في صفقة حية على مكان.",
            },
            SIGNED: {
              en: "This asks the broker for Mkan's share.",
              ar: "هذا يطلب من الوسيط حصة مكان.",
            },
            PAID: {
              en: "This marks a live Mkan deal as paid.",
              ar: "هذا يسجّل صفقة حية على مكان كمدفوعة.",
            },
            LOST: {
              en: "This closes a live Mkan deal as lost.",
              ar: "هذا يغلق صفقة حية على مكان كخاسرة.",
            },
          },
        },
  kun: () => ({
    path: "websiteLeads",
    list: "websiteLeads",
    one: "websiteLead",
    created: "createWebsiteLead",
    fk: "targetWebsiteLeadId",
    stages: SAME(
      [
        "DISCOVERED",
        "AUDITED",
        "QUALIFIED",
        "CONTACTED",
        "REPLIED",
        "CALL",
        "PROPOSAL",
        "WON",
        "LOST",
        "DORMANT",
      ],
      ["DISCOVERED", "AUDITED", "QUALIFIED", "CONTACTED"],
      ["REPLIED", "CALL", "PROPOSAL"],
      ["WON"],
    ),
    guards: {},
  }),
};

export const adapterFor = (repo: CrmRepo, sub: CrmSub): Adapter =>
  ADAPTERS[repo](sub);
/** A hand-made record is allowed in Hogwarts and Kun leads only; Mkan's sync matches by profile id and would duplicate it. */
export const canAdd = (repo: CrmRepo, sub: CrmSub): boolean =>
  repo !== "mkan" && sub === "leads";
/** Only Hogwarts companies have an owner column. */
export const canOwn = (repo: CrmRepo): boolean => repo === "hogwarts";
const START: Partial<Record<CrmRepo, string>> = {
  hogwarts: "PROSPECT",
  kun: "QUALIFIED",
};

/** The Worker's key for each workspace; a key is a secret and never leaves the config object. */
export function crmConfig(
  repo: CrmRepo,
  env: Record<string, string | undefined> = process.env,
): TwentyConfig {
  if (repo === "hogwarts") return twentyFromEnv(env);
  if (repo === "kun") return twentyDatabaytFromEnv(env);
  return {
    key: env.TWENTY_MKAN_API_KEY?.trim() || undefined,
    base: env.TWENTY_API_URL,
  };
}

/** The caller needs the sales department and the repo among their profile's repos. */
export const canUseCrm = (p: Profile, repo: CrmRepo): boolean =>
  p.departments.includes("sales") && p.repos.includes(repo);

// ---------------------------------------------------------------------------------------------
// Text: search escaping, scrubbing, Arabic folding
// ---------------------------------------------------------------------------------------------

/** User text made safe inside `name[ilike]:"%…%"`: no quote, backslash or wildcard can end the value or widen it; capped. */
export function escapeQuery(q: string | undefined | null): string {
  return (
    (q ?? "")
      // eslint-disable-next-line no-control-regex
      .replace(/["\\%_\u0000-\u001f\u007f-\u009f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_QUERY)
      .trim()
  );
}

/** A name or line with every phone number and email removed (a deal's name carries the tenant's number). */
export function scrub(s: unknown): string {
  if (typeof s !== "string") return "";
  return s
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "")
    .replace(/\+?\d[\d\s().-]{5,}\d/g, "")
    .replace(/\d{7,}/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s·|,/:-]+|[\s·|,/:-]+$/g, "")
    .trim();
}

/** Orthography folded so "مدرسه" and "مدرسة" are one word (as hogwarts scripts/crm/sd-upsert.ts). */
export const foldArabic = (s: string): string =>
  (s ?? "")
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** Words that describe the category, not the school (sd-upsert.ts NOISE, folded). */
const NOISE = new Set([
  "مدرسه",
  "مدارس",
  "روضه",
  "رياض",
  "اكاديميه",
  "مركز",
  "مراكز",
  "معهد",
  "الخاصه",
  "خاصه",
  "للبنات",
  "للبنين",
  "school",
  "schools",
  "international",
  "academy",
  "centre",
  "center",
  "the",
  "for",
  "and",
]);

export const nameTokens = (name: string): string[] =>
  foldArabic(name)
    // Parenthetical notes are branch and district asides, never identity.
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^ال/, ""))
    .filter((w) => w.length > 1 && !NOISE.has(w));

/**
 * Maybe the same business: at least two significant words agree and they are most of both names, or the words are the same set.
 * sd-upsert's two-word rule alone matches 2,176 of the 3,902 schools with another one ("secondary", "girls"), so it only fits a
 * merge that a person checks. A name match is a question here, never a refusal (`similar`, passed with confirm).
 */
export function sameName(a: string, b: string): boolean {
  const ta = new Set(nameTokens(a));
  const tb = new Set(nameTokens(b));
  if (!ta.size || !tb.size)
    return foldArabic(a) !== "" && foldArabic(a) === foldArabic(b);
  const shared = [...tb].filter((t) => ta.has(t)).length;
  const all = ta.size + tb.size - shared;
  return (shared >= 2 && shared / all >= 0.6) || shared === all;
}

export const digitsOf = (v: unknown): string =>
  typeof v === "string" || typeof v === "number"
    ? String(v).replace(/\D/g, "")
    : "";

/** The same number: equal digits, or the last nine agree (a local 09… and an international 249 9…). */
export function samePhone(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a.length >= 9 && b.length >= 9) return a.slice(-9) === b.slice(-9);
  return a === b;
}

/** Digits of a Twenty phones composite ({primaryPhoneNumber, primaryPhoneCallingCode}) or of plain text. */
export function phoneOf(v: unknown): string {
  if (v && typeof v === "object") {
    const p = v as Record<string, unknown>;
    const number = digitsOf(p.primaryPhoneNumber);
    if (!number) return "";
    const code = digitsOf(p.primaryPhoneCallingCode);
    return code && !number.startsWith(code) ? `${code}${number}` : number;
  }
  return digitsOf(v);
}

/** The record's phone digits, whatever the workspace calls the column. */
function recordPhone(r: Record<string, unknown>): string {
  return phoneOf(r.schoolPhone) || phoneOf(r.phone) || phoneOf(r.whatsapp);
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

export interface CrmRecord {
  id: string;
  name: string;
  stage: string;
  ownerId: string;
  owner: string;
  line: string;
}
export interface CrmStage {
  id: string;
  inSub: boolean;
  why: Bilingual | null;
}
export interface CrmList {
  canAdd: boolean;
  canOwn: boolean;
  stages: CrmStage[];
  members: { id: string; name: string }[];
  records: CrmRecord[];
  more: boolean;
}

const short = (s: string, n = 80): string =>
  s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** One short, non-contact detail: the city, the need summary or the audit finding. */
function lineOf(
  repo: CrmRepo,
  sub: CrmSub,
  r: Record<string, unknown>,
): string {
  if (repo === "hogwarts")
    return scrub(
      text((r.address as Record<string, unknown> | null)?.addressCity),
    );
  if (repo === "kun")
    return short(
      scrub(
        // The finding is a code (NO_WEBSITE): words on the screen.
        [text(r.city), text(r.auditFinding).toLowerCase().replace(/_/g, " ")]
          .filter(Boolean)
          .join(" · "),
      ),
    );
  // A tenant's title is already the need (titleOf): the line says where they came from and when they last wrote.
  return sub === "leads"
    ? [scrub(text(r.source)).toLowerCase(), text(r.lastMessageAt).slice(0, 10)]
        .filter(Boolean)
        .join(" · ")
    : short(scrub(text(r.meetingPoint)));
}

/** What a row is called. Mkan names a tenant by the phone number, which is scrubbed: the need stands in ("" = the app's own word). */
function titleOf(
  repo: CrmRepo,
  sub: CrmSub,
  r: Record<string, unknown>,
): string {
  const name = scrub(r.name);
  return name || !(repo === "mkan" && sub === "leads")
    ? name
    : short(scrub(text(r.needSummary)));
}

export function toRecord(
  repo: CrmRepo,
  sub: CrmSub,
  r: Record<string, unknown>,
  members: Map<string, string>,
): CrmRecord | null {
  if (typeof r.id !== "string" || !validCompanyId(r.id)) return null;
  const ownerId =
    repo === "hogwarts" && typeof r.accountOwnerId === "string"
      ? r.accountOwnerId
      : "";
  return {
    id: r.id,
    name: titleOf(repo, sub, r),
    stage: typeof r.stage === "string" ? r.stage.toUpperCase() : "",
    ownerId,
    owner: members.get(ownerId) ?? "",
    line: lineOf(repo, sub, r),
  };
}

export function stagesOf(repo: CrmRepo, sub: CrmSub): CrmStage[] {
  const a = adapterFor(repo, sub);
  return a.stages.all.map((id) => ({
    id,
    inSub: a.stages.subs[sub].includes(id),
    // PAID goes through the paid route (use_paid), which logs the touch the funnel counts.
    why: repo === "hogwarts" && id === "PAID" ? null : (a.guards[id] ?? null),
  }));
}

const rowsOf = (raw: unknown, key: string): Record<string, unknown>[] => {
  const v = raw as { data?: Record<string, unknown> } | null;
  const rows = v?.data?.[key];
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
};

/** The board for one repo and sub: at most two Twenty calls (the records, and the members for Hogwarts). */
export async function listCrm(
  cfg: TwentyConfig,
  repo: CrmRepo,
  sub: CrmSub,
  q: string | undefined,
  fetchFn: Fetch = fetch,
): Promise<CrmList> {
  const a = adapterFor(repo, sub);
  const term = escapeQuery(q);
  // A search looks through every stage; no search shows the sub's own stages.
  const filter = term
    ? repo === "mkan" && sub === "leads"
      ? `or(name[ilike]:"%${term}%",needSummary[ilike]:"%${term}%")`
      : `name[ilike]:"%${term}%"`
    : `stage[in]:[${a.stages.subs[sub].map((s) => `"${s}"`).join(",")}]`;
  const path = `${a.path}?limit=${MAX_RECORDS + 1}&depth=0&order_by=${encodeURIComponent("updatedAt[DescNullsLast]")}&filter=${encodeURIComponent(filter)}`;
  const [raw, members] = await Promise.all([
    twentyRest(cfg, "GET", path, undefined, fetchFn),
    canOwn(repo)
      ? twentyRest(
          cfg,
          "GET",
          "workspaceMembers?limit=200&depth=0",
          undefined,
          fetchFn,
        ).then(parseMembers, () => new Map<string, string>())
      : Promise.resolve(new Map<string, string>()),
  ]);
  const rows = rowsOf(raw, a.list);
  const records = rows
    .map((r) => toRecord(repo, sub, r, members))
    .filter((r): r is CrmRecord => !!r)
    .slice(0, MAX_RECORDS);
  return {
    canAdd: canAdd(repo, sub),
    canOwn: canOwn(repo),
    stages: stagesOf(repo, sub),
    members: [...members].map(([id, name]) => ({ id, name })),
    records,
    more: rows.length > MAX_RECORDS,
  };
}

/** How many records stand at each stage of a sub, exactly: one count per stage, no rows read. (The list above stops at fifty.) */
export async function countCrm(cfg: TwentyConfig, repo: CrmRepo, sub: CrmSub, fetchFn: Fetch = fetch): Promise<{ stage: string; count: number }[]> {
  const a = adapterFor(repo, sub);
  return Promise.all(
    a.stages.subs[sub].map(async (stage) => {
      const raw = await twentyRest(cfg, "GET", `${a.path}?limit=1&depth=0&filter=${encodeURIComponent(`stage[eq]:"${stage}"`)}`, undefined, fetchFn);
      const count = (raw as { totalCount?: unknown } | null)?.totalCount;
      if (typeof count !== "number") throw new CrmError("crm_unreachable", 502);
      return { stage, count };
    }),
  );
}

/** The digits of one record's phone (an Mkan deal asks its tenant); "" when it has none. Returned to one request, never logged. */
export async function crmPhone(
  cfg: TwentyConfig,
  repo: CrmRepo,
  sub: CrmSub,
  id: string,
  fetchFn: Fetch = fetch,
): Promise<string> {
  const a = adapterFor(repo, sub);
  const rec = (
    (await twentyRest(
      cfg,
      "GET",
      `${a.path}/${id}?depth=0`,
      undefined,
      fetchFn,
    )) as { data?: Record<string, unknown> }
  )?.data?.[a.one] as Record<string, unknown> | undefined;
  if (!rec) throw new CrmError("not_found", 404);
  // A tenant who sent STOP is never handed out for a message.
  if (rec.optOut === true) return "";
  const own = recordPhone(rec);
  if (own || !(repo === "mkan" && sub !== "leads")) return own;
  const tenantId = text(rec.tenantId);
  if (!validCompanyId(tenantId)) return "";
  const t = (
    (await twentyRest(
      cfg,
      "GET",
      `tenants/${tenantId}?depth=0`,
      undefined,
      fetchFn,
    )) as { data?: { tenant?: Record<string, unknown> } }
  )?.data?.tenant;
  return t && t.optOut !== true ? recordPhone(t) : "";
}

// ---------------------------------------------------------------------------------------------
// Notes (best effort: a failed note never turns a good write into an error)
// ---------------------------------------------------------------------------------------------

async function writeNote(
  cfg: TwentyConfig,
  a: Adapter,
  id: string,
  title: string,
  markdown: string,
  fetchFn: Fetch,
): Promise<boolean> {
  try {
    const n = (await twentyRest(
      cfg,
      "POST",
      "notes",
      { title, bodyV2: { markdown } },
      fetchFn,
    )) as { data?: { createNote?: { id?: string } } };
    const noteId = n?.data?.createNote?.id;
    if (!noteId) return false;
    await twentyRest(
      cfg,
      "POST",
      "noteTargets",
      { noteId, [a.fk]: id },
      fetchFn,
    );
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Add
// ---------------------------------------------------------------------------------------------

const repoSchema = z.enum(CRM_REPOS);
const subSchema = z.enum(CRM_SUBS);
const uuid = z.string().refine(validCompanyId);
/** A typed number as international digits: "00249…" is "249…". A local "09…" has no country in it: "" (never stored as "+09…"). */
export function intlDigits(p: string | undefined): string {
  const d = digitsOf(p).replace(/^00/, "");
  return d.startsWith("0") ? "" : d;
}
const phoneField = z
  .string()
  .trim()
  .max(30)
  .refine(
    (p) => p === "" || (intlDigits(p).length >= 8 && intlDigits(p).length <= 15),
  );

export const addSchema = z.object({
  repo: repoSchema,
  sub: subSchema,
  name: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .refine((n) => !badChar.test(n)),
  phone: phoneField.optional(),
  city: z
    .string()
    .trim()
    .max(60)
    .refine((n) => !badChar.test(n))
    .optional(),
  /** The person saw the records with a similar name and says this is another one. Never passes a phone match. */
  confirm: z.boolean().optional(),
});
export type AddInput = z.infer<typeof addSchema>;

export const updateSchema = z
  .object({
    repo: repoSchema,
    sub: subSchema,
    id: uuid,
    stage: z
      .string()
      .regex(/^[A-Z_]{2,20}$/)
      .optional(),
    ownerId: uuid.optional(),
    phone: phoneField.optional(),
    confirm: z.boolean().optional(),
  })
  .refine(
    (u) =>
      [u.stage, u.ownerId, u.phone].filter((x) => x !== undefined).length === 1,
  );
export type UpdateInput = z.infer<typeof updateSchema>;

export const noteSchema = z.object({
  repo: repoSchema,
  sub: subSchema,
  id: uuid,
  note: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((n) => !badChar.test(n)),
});
export type NoteInput = z.infer<typeof noteSchema>;

export const listQuerySchema = z.object({
  repo: repoSchema,
  sub: subSchema,
  q: z.string().max(200).optional(),
});
export const phoneQuerySchema = z.object({
  repo: repoSchema,
  sub: subSchema,
  id: uuid,
});

export interface Match {
  id: string;
  name: string;
  stage: string;
}

/** Existing rows with this phone (`duplicate`), else with a similar name (`similar`). Pure. */
export function findDuplicates(
  rows: Record<string, unknown>[],
  name: string,
  digits: string,
): { reason: "duplicate" | "similar"; matches: Match[] } {
  const toMatch = (r: Record<string, unknown>): Match => ({
    id: String(r.id),
    name: scrub(r.name),
    stage: typeof r.stage === "string" ? r.stage.toUpperCase() : "",
  });
  const live = rows.filter((r) => typeof r.id === "string");
  if (digits) {
    const byPhone = live.filter((r) => samePhone(digits, recordPhone(r)));
    if (byPhone.length)
      return {
        reason: "duplicate",
        matches: byPhone.slice(0, MAX_MATCHES).map(toMatch),
      };
  }
  return {
    reason: "similar",
    matches: live
      .filter((r) => typeof r.name === "string" && sameName(name, r.name))
      .slice(0, MAX_MATCHES)
      .map(toMatch),
  };
}

/** Every row of the object (a page is 200), or an error when there are more than MAX_SCAN_PAGES: the phone cannot be searched server side, it is stored as typed. */
async function scanRows(
  cfg: TwentyConfig,
  a: Adapter,
  fetchFn: Fetch,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_SCAN_PAGES; i++) {
    let path = `${a.path}?limit=200&depth=0`;
    if (cursor) path += `&starting_after=${encodeURIComponent(cursor)}`;
    const raw = (await twentyRest(cfg, "GET", path, undefined, fetchFn)) as {
      pageInfo?: { hasNextPage?: boolean; endCursor?: string };
    };
    out.push(...rowsOf(raw, a.list));
    if (!raw?.pageInfo?.hasNextPage || !raw.pageInfo.endCursor) return out;
    cursor = raw.pageInfo.endCursor;
  }
  throw new CrmError("crm_refused", 502);
}

export type AddResult =
  | { ok: true; id: string }
  | { ok: false; reason: "duplicate" | "similar"; matches: Match[] }
  | { ok: false; reason: "not_allowed" };

/** Adds a lead (Hogwarts and Kun only), after a check by phone digits (a match is refused), then by name (a match asks for confirm). */
export async function addRecord(
  cfg: TwentyConfig,
  input: AddInput,
  by: string,
  fetchFn: Fetch = fetch,
): Promise<AddResult> {
  if (!canAdd(input.repo, input.sub))
    return { ok: false, reason: "not_allowed" };
  const a = adapterFor(input.repo, input.sub);
  const digits = intlDigits(input.phone);
  const found = findDuplicates(
    await scanRows(cfg, a, fetchFn),
    input.name,
    digits,
  );
  if (
    found.matches.length &&
    (found.reason === "duplicate" || input.confirm !== true)
  )
    return { ok: false, ...found };
  const city = input.city?.trim() || "";
  const body: Record<string, unknown> =
    input.repo === "hogwarts"
      ? {
          name: input.name,
          stage: START.hogwarts,
          ...(digits ? { schoolPhone: `+${digits}` } : {}),
          ...(city ? { address: { addressCity: city } } : {}),
        }
      : {
          name: input.name,
          stage: START.kun,
          source: "manual",
          // Stable for a hand-made record, so a rerun of the scrapers (osm:…) can never collide with it.
          fingerprint: `manual:${digits || foldArabic(input.name)}`,
          ...(digits ? { phone: `+${digits}` } : {}),
          ...(city ? { city } : {}),
        };
  const res = (await twentyRest(cfg, "POST", a.path, body, fetchFn)) as {
    data?: Record<string, { id?: string }>;
  };
  const id = res?.data?.[a.created]?.id;
  if (typeof id !== "string") throw new CrmError("crm_refused", 502);
  await writeNote(cfg, a, id, `Added by ${by}`, `Added by ${by}`, fetchFn);
  return { ok: true, id };
}

// ---------------------------------------------------------------------------------------------
// Update and note
// ---------------------------------------------------------------------------------------------

export type UpdateResult =
  | { ok: true }
  | { ok: false; reason: "confirm"; why: Bilingual }
  | { ok: false; reason: "use_paid" }
  | { ok: false; reason: "bad_request" };

/** One change to one record: a stage (guarded ones need confirm), an owner (Hogwarts) or a phone. A stage PATCH carries `stage` alone. */
export async function updateRecord(
  cfg: TwentyConfig,
  input: UpdateInput,
  by: string,
  fetchFn: Fetch = fetch,
): Promise<UpdateResult> {
  const a = adapterFor(input.repo, input.sub);
  const url = `${a.path}/${input.id}`;
  if (input.stage !== undefined) {
    const stage = input.stage;
    if (!a.stages.all.includes(stage))
      return { ok: false, reason: "bad_request" };
    // Decided before any call: nothing is read or written for a refused move.
    if (input.repo === "hogwarts" && stage === "PAID")
      return { ok: false, reason: "use_paid" };
    const why = a.guards[stage];
    if (why && input.confirm !== true)
      return { ok: false, reason: "confirm", why };
    const rec = (
      (await twentyRest(cfg, "GET", `${url}?depth=0`, undefined, fetchFn)) as {
        data?: Record<string, Record<string, unknown>>;
      }
    )?.data?.[a.one];
    if (!rec) throw new CrmError("not_found", 404);
    const old = typeof rec.stage === "string" ? rec.stage.toUpperCase() : "";
    if (old === stage) return { ok: true };
    await twentyRest(cfg, "PATCH", url, { stage }, fetchFn);
    await writeNote(
      cfg,
      a,
      input.id,
      `Stage by ${by}`,
      `${by}: ${old || "-"} → ${stage}`,
      fetchFn,
    );
    return { ok: true };
  }
  if (input.ownerId !== undefined) {
    if (!canOwn(input.repo)) return { ok: false, reason: "bad_request" };
    await twentyRest(
      cfg,
      "PATCH",
      url,
      { accountOwnerId: input.ownerId },
      fetchFn,
    );
    return { ok: true };
  }
  const digits = intlDigits(input.phone);
  if (!digits || (input.repo === "mkan" && input.sub !== "leads"))
    return { ok: false, reason: "bad_request" };
  const fields =
    input.repo === "hogwarts"
      ? { schoolPhone: `+${digits}` }
      : input.repo === "kun"
        ? { phone: `+${digits}` }
        : {
            phone: { primaryPhoneNumber: digits, primaryPhoneCallingCode: "" },
          };
  await twentyRest(cfg, "PATCH", url, fields, fetchFn);
  return { ok: true };
}

/** A teammate's own note on a record; unlike the automatic ones, a failure here is an error (it is the whole request). */
export async function noteRecord(
  cfg: TwentyConfig,
  input: NoteInput,
  by: string,
  fetchFn: Fetch = fetch,
): Promise<void> {
  const a = adapterFor(input.repo, input.sub);
  const n = (await twentyRest(
    cfg,
    "POST",
    "notes",
    { title: `Note by ${by}`, bodyV2: { markdown: input.note } },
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
    { noteId, [a.fk]: input.id },
    fetchFn,
  );
}
