// "New today" for the Machine app's Sales screen: what the three CRM workspaces gained in the last days, counted by the day it
// was created in Kigali. Reads only; mirrors crm.ts (adapters, scrubbing, the Worker's keys). Logic only; the route
// src/app/api/machine/sales/new is thin. Twenty allows about 100 calls a minute: a brand costs at most MAX_PAGES calls.
import {
  adapterFor,
  canUseCrm,
  crmConfig,
  phoneOf,
  scrub,
  toRecord,
  type CrmRepo,
} from "./crm";
import type { Profile } from "./profiles";
import { CrmError, twentyRest, type Fetch, type TwentyConfig } from "./sales";

/** The contract's brands, and the CRM workspace each one reads: databayt is the "kun" workspace (its websiteLeads). */
export const NEW_BRANDS = [
  { brand: "hogwarts", repo: "hogwarts" },
  { brand: "mkan", repo: "mkan" },
  { brand: "databayt", repo: "kun" },
] as const satisfies readonly { brand: string; repo: CrmRepo }[];
export type NewBrand = (typeof NEW_BRANDS)[number]["brand"];

export const MAX_DAYS = 14;
export const MAX_ROWS = 50;
/** At most three pages of 200 per brand. */
export const MAX_PAGES = 3;
export const PAGE_SIZE = 200;
/** Kigali is UTC+2 all year (no daylight saving). */
const KIGALI_MS = 2 * 3_600_000;

export interface NewRow {
  id: string;
  name: string;
  stage: string;
  source: string;
  city: string | null;
  createdAt: string;
  reachable: boolean;
}
export interface NewBrandBlock {
  brand: NewBrand;
  total: number;
  byDay: { day: string; n: number }[];
  bySource: { source: string; n: number }[];
  reachable: number;
  rows: NewRow[];
  capped: boolean;
  error: string | null;
}
export interface NewToday {
  asOf: string;
  days: number;
  brands: NewBrandBlock[];
}

/** `?days=` as 1..14, default 1; anything else is the default. */
export function parseDays(v: string | null | undefined): number {
  const n = Number(v);
  return v && Number.isInteger(n) && n >= 1 && n <= MAX_DAYS ? n : 1;
}

/** The Kigali calendar day (YYYY-MM-DD) of an instant. */
export const kigaliDay = (at: Date): string =>
  new Date(at.getTime() + KIGALI_MS).toISOString().slice(0, 10);

/** The instant the first of `days` Kigali days begins (today counts as day one). */
export function windowStart(now: Date, days: number): Date {
  const first = new Date(
    `${kigaliDay(new Date(now.getTime() - (days - 1) * 86_400_000))}T00:00:00.000Z`,
  );
  return new Date(first.getTime() - KIGALI_MS);
}

/** The part of a `source` before ":", lowercase; "unknown" when nothing is left. */
export function sourceOf(r: Record<string, unknown>): string {
  for (const v of [r.sourceReference, r.source]) {
    if (typeof v !== "string") continue;
    const s = v.split(":")[0].trim().toLowerCase();
    if (s) return s.slice(0, 40);
  }
  return "unknown";
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** The city, never an address line; null when the record has none. */
function cityOf(r: Record<string, unknown>): string | null {
  const c =
    text(
      (r.address as Record<string, unknown> | null | undefined)?.addressCity,
    ) || text(r.city);
  return scrub(c).slice(0, 60) || null;
}

/** A phone or an email is on the record (the value itself is never returned). */
export function isReachable(r: Record<string, unknown>): boolean {
  if (
    phoneOf(r.schoolPhone) ||
    phoneOf(r.phone) ||
    phoneOf(r.phones) ||
    phoneOf(r.whatsapp)
  )
    return true;
  const mail = (v: unknown): boolean => {
    if (typeof v === "string") return v.includes("@");
    if (v && typeof v === "object")
      return text((v as Record<string, unknown>).primaryEmail).includes("@");
    return false;
  };
  // A school's email sits in the free text of principalContact (as hogwarts scripts/funnel reads it).
  return [
    r.email,
    r.schoolEmail,
    r.emails,
    r.contactEmail,
    r.principalContact,
  ].some(mail);
}

/** The records of a Twenty list answer; the cursor of the next page, or null. */
function page(
  raw: unknown,
  key: string,
): { rows: Record<string, unknown>[]; next: string | null } {
  const v = raw as {
    data?: Record<string, unknown>;
    pageInfo?: { hasNextPage?: boolean; endCursor?: string };
  } | null;
  const rows = v?.data?.[key];
  return {
    rows: Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [],
    next:
      v?.pageInfo?.hasNextPage &&
      typeof v.pageInfo.endCursor === "string" &&
      v.pageInfo.endCursor
        ? v.pageInfo.endCursor
        : null,
  };
}

/** Pure: records created since the window began (newest first) → the brand's block. */
export function summarize(
  brand: NewBrand,
  repo: CrmRepo,
  records: Record<string, unknown>[],
  capped: boolean,
): NewBrandBlock {
  const rows: (NewRow & { t: number })[] = [];
  for (const r of records) {
    const rec = toRecord(repo, "leads", r, new Map());
    const t = typeof r.createdAt === "string" ? Date.parse(r.createdAt) : NaN;
    if (!rec || !Number.isFinite(t)) continue;
    rows.push({
      id: rec.id,
      name: rec.name,
      stage: rec.stage,
      source: sourceOf(r),
      city: cityOf(r),
      createdAt: new Date(t).toISOString(),
      reachable: isReachable(r),
      t,
    });
  }
  rows.sort((a, b) => b.t - a.t);
  const byDay = new Map<string, number>();
  const bySource = new Map<string, number>();
  for (const r of rows) {
    const d = kigaliDay(new Date(r.t));
    byDay.set(d, (byDay.get(d) ?? 0) + 1);
    bySource.set(r.source, (bySource.get(r.source) ?? 0) + 1);
  }
  return {
    brand,
    total: rows.length,
    byDay: [...byDay]
      .map(([day, n]) => ({ day, n }))
      .sort((a, b) => b.day.localeCompare(a.day)),
    bySource: [...bySource]
      .map(([source, n]) => ({ source, n }))
      .sort((a, b) => b.n - a.n || a.source.localeCompare(b.source)),
    reachable: rows.filter((r) => r.reachable).length,
    rows: rows.slice(0, MAX_ROWS).map(({ t: _t, ...row }) => row),
    capped,
    error: null,
  };
}

/** One brand: up to MAX_PAGES Twenty calls, newest first. A failure is the block's `error`, never a throw. */
export async function newForBrand(
  cfg: TwentyConfig,
  brand: NewBrand,
  repo: CrmRepo,
  since: Date,
  fetchFn: Fetch = fetch,
): Promise<NewBrandBlock> {
  const a = adapterFor(repo, "leads");
  const filter = `createdAt[gte]:"${since.toISOString()}"`;
  const records: Record<string, unknown>[] = [];
  let cursor: string | null = null;
  let capped = false;
  try {
    for (let i = 0; i < MAX_PAGES; i++) {
      let path = `${a.path}?limit=${PAGE_SIZE}&depth=0&order_by=${encodeURIComponent("createdAt[DescNullsLast]")}&filter=${encodeURIComponent(filter)}`;
      if (cursor) path += `&starting_after=${encodeURIComponent(cursor)}`;
      const p = page(
        await twentyRest(cfg, "GET", path, undefined, fetchFn),
        a.list,
      );
      records.push(...p.rows);
      if (!p.next) break;
      cursor = p.next;
      if (i === MAX_PAGES - 1) capped = true;
    }
  } catch (e) {
    const block = summarize(brand, repo, [], false);
    return {
      ...block,
      error: e instanceof CrmError ? e.code : "crm_unreachable",
    };
  }
  return summarize(brand, repo, records, capped);
}

/** The brands this caller may read (sales department and the repo among theirs). */
export const brandsFor = (p: Profile) =>
  NEW_BRANDS.filter((b) => canUseCrm(p, b.repo));

/** The whole answer: the brands run side by side, so one slow or failing workspace costs the others nothing. */
export async function newToday(
  profile: Profile,
  days: number,
  fetchFn: Fetch = fetch,
  now: Date = new Date(),
  env: Record<string, string | undefined> = process.env,
): Promise<NewToday> {
  const since = windowStart(now, days);
  const brands = await Promise.all(
    brandsFor(profile).map((b) =>
      newForBrand(crmConfig(b.repo, env), b.brand, b.repo, since, fetchFn),
    ),
  );
  return { asOf: now.toISOString(), days, brands };
}
