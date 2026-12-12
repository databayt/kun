// Paid boosts of Facebook posts (kun#422): the rules, the rows, and the bridge to
// lib/meta-ads.ts (the only file that talks to Meta). Money lives here, so the
// bounds are enforced on the server, not in the app: whole dollars, TOTAL budget
// at most $50, 1 to 30 days, at least $1 a day.
import { z } from "zod";
import { db } from "@/lib/db";
import { getFacebookConfig } from "@/lib/facebook";
import { resolveMediaUrls, splitMedia } from "@/lib/media-kind";
import * as meta from "@/lib/meta-ads";

export const AD_LIMITS = { minDailyDollars: 1, maxTotalDollars: 50, maxDays: 30 } as const;

const dollars = z
  .number({ message: "Dollars must be a whole number." })
  .int("Dollars must be a whole number.")
  .min(1, "The budget is at least $1.")
  .max(AD_LIMITS.maxTotalDollars, `The budget is at most $${AD_LIMITS.maxTotalDollars} in total.`);
const days = z
  .number({ message: "Days must be a whole number." })
  .int("Days must be a whole number.")
  .min(1, "An ad runs at least 1 day.")
  .max(AD_LIMITS.maxDays, `An ad runs at most ${AD_LIMITS.maxDays} days.`);
const id = z.string().min(1, "Missing id.");

const bounded = (v: { dollars: number; days: number }): boolean =>
  v.dollars >= v.days * AD_LIMITS.minDailyDollars;
const BOUND_MSG = `The budget must be at least $${AD_LIMITS.minDailyDollars} a day: raise the dollars or lower the days.`;

export const adOpSchema = z.discriminatedUnion("op", [
  z
    .object({ op: z.literal("add"), variantId: id, dollars, days })
    .refine(bounded, BOUND_MSG),
  z.object({ op: z.literal("enable"), id }),
  z.object({ op: z.literal("disable"), id }),
  z
    .object({ op: z.literal("budget"), id, dollars, days })
    .refine(bounded, BOUND_MSG),
  z.object({ op: z.literal("remove"), id }),
]);

export interface AdRow {
  id: string;
  variantId: string;
  brand: string;
  text: string;
  mediaUrls: string[];
  state: string;
  dollars: number;
  days: number;
  countries: string[];
  spent: number;
  reach: number | null;
  plays: number | null;
  startAt: string | null;
  endAt: string | null;
  error: string | null;
  url: string | null;
}

export interface AdsResult {
  ok: boolean;
  error?: string;
  ads?: AdRow[];
  limits?: typeof AD_LIMITS;
}

export interface AdChangeResult {
  ok: boolean;
  error?: string;
  ad?: AdRow;
}

/** The small marker a queue row carries. */
export interface AdMark {
  id: string;
  state: string;
  dollars: number;
  days: number;
  spent: number;
}

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

const LIVE = ["active", "paused"];

type AdWithVariant = NonNullable<Awaited<ReturnType<typeof loadAd>>>;

function loadAd(adId: string) {
  return db.socialAd.findUnique({
    where: { id: adId },
    include: {
      variant: {
        select: {
          id: true,
          text: true,
          mediaUrl: true,
          mediaUrls: true,
          status: true,
          externalId: true,
          pieceId: true,
          piece: { select: { brand: true } },
        },
      },
    },
  });
}

function toRow(a: AdWithVariant): AdRow {
  return {
    id: a.id,
    variantId: a.variantId,
    brand: a.variant.piece.brand,
    text: a.variant.text,
    mediaUrls: resolveMediaUrls(a.variant.mediaUrls, a.variant.mediaUrl),
    state: a.state,
    dollars: a.budgetCents / 100,
    days: a.days,
    countries: a.countries,
    spent: a.spentCents / 100,
    reach: a.reach,
    plays: a.plays,
    startAt: a.startAt?.toISOString() ?? null,
    endAt: a.endAt?.toISOString() ?? null,
    error: a.error,
    url: a.postId ? `https://www.facebook.com/${a.postId}` : null,
  };
}

/** Every ad, newest first. */
export async function listAds(brand?: string): Promise<AdsResult> {
  try {
    const rows = await db.socialAd.findMany({
      where: brand ? { variant: { piece: { brand } } } : {},
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        variant: {
          select: {
            id: true,
            text: true,
            mediaUrl: true,
            mediaUrls: true,
            status: true,
            externalId: true,
            pieceId: true,
            piece: { select: { brand: true } },
          },
        },
      },
    });
    return { ok: true, ads: rows.map(toRow), limits: AD_LIMITS };
  } catch (err: unknown) {
    return fail(err instanceof Error ? err.message : "Could not read the ads.");
  }
}

/** Ad markers by variant id, for the queue. Never throws: a queue without ads is still a queue. */
export async function adMarks(variantIds: string[]): Promise<Map<string, AdMark>> {
  const marks = new Map<string, AdMark>();
  if (variantIds.length === 0) return marks;
  try {
    const rows = await db.socialAd.findMany({ where: { variantId: { in: variantIds } } });
    for (const a of rows) {
      marks.set(a.variantId, {
        id: a.id,
        state: a.state,
        dollars: a.budgetCents / 100,
        days: a.days,
        spent: a.spentCents / 100,
      });
    }
  } catch {
    /* table not migrated yet, or a blip — the queue goes on without markers */
  }
  return marks;
}

/** True when a variant can carry an ad: a Facebook video that is waiting or live. */
export function adEligibleVariant(v: { channel: string; status: string; mediaUrls: string[] }): boolean {
  return (
    v.channel === "facebook" &&
    ["scheduled", "paused", "published"].includes(v.status) &&
    splitMedia(v.mediaUrls).videos.length > 0
  );
}

function adName(text: string, at = new Date()): string {
  const first = text.replace(/\s+/g, " ").trim().slice(0, 30);
  return `Balqalam · ${at.toISOString().slice(0, 10)} · ${first}`;
}

type Variant = {
  id: string;
  text: string;
  externalId: string | null;
  piece: { brand: string };
};

/** Create the campaign on Meta for an ad row and record the outcome on it. */
async function launchRow(adId: string, v: Variant, budgetCents: number, daysN: number, countries: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const fb = await getFacebookConfig(v.piece.brand);
  const pageId = fb.pageId || (process.env.META_ADS_PAGE_ID ?? "").trim();
  if (!pageId) return fail("The Facebook Page id is not set for this brand.");
  if (!v.externalId) return fail("The post is not on Facebook yet.");
  const r = await meta.launch({
    pageId,
    externalId: v.externalId,
    name: adName(v.text),
    budgetCents,
    days: daysN,
    countries,
    pageToken: fb.token,
  });
  if (!r.ok) {
    await db.socialAd.update({ where: { id: adId }, data: { state: "failed", error: r.error.slice(0, 500) } });
    return fail(r.error);
  }
  await db.socialAd.update({
    where: { id: adId },
    data: {
      state: "active",
      error: null,
      postId: r.postId,
      campaignId: r.campaignId,
      adSetId: r.adSetId,
      adId: r.adId,
      startAt: r.startAt,
      endAt: r.endAt,
    },
  });
  return { ok: true };
}

async function oneRow(adId: string): Promise<AdRow | undefined> {
  const a = await loadAd(adId);
  return a ? toRow(a) : undefined;
}

async function addAd(
  op: Extract<z.infer<typeof adOpSchema>, { op: "add" }>,
  who: string,
): Promise<AdChangeResult> {
  const picked = await db.socialVariant.findUnique({
    where: { id: op.variantId },
    select: { id: true, pieceId: true },
  });
  if (!picked) return fail("That post no longer exists.");
  // The ad is on the post's Facebook variant, whichever variant the app named.
  const fbv = await db.socialVariant.findFirst({
    where: { pieceId: picked.pieceId, channel: "facebook" },
    select: {
      id: true,
      channel: true,
      text: true,
      status: true,
      mediaUrl: true,
      mediaUrls: true,
      externalId: true,
      piece: { select: { brand: true } },
    },
  });
  if (!fbv) return fail("This post has no Facebook version, so it cannot carry an ad.");
  const media = resolveMediaUrls(fbv.mediaUrls, fbv.mediaUrl);
  if (splitMedia(media).videos.length === 0) return fail("Only video posts can carry an ad.");
  if (!["scheduled", "paused", "published"].includes(fbv.status)) {
    return fail("Only a scheduled, paused or published post can carry an ad.");
  }

  const existing = await db.socialAd.findUnique({ where: { variantId: fbv.id } });
  if (existing && !["ended", "failed"].includes(existing.state)) {
    return fail("This post already has an ad.");
  }
  if (existing) await db.socialAd.delete({ where: { id: existing.id } });

  const countries = meta.defaultCountries();
  const problem = meta.countryProblem(countries);
  if (problem) return fail(problem);
  const published = fbv.status === "published";
  if (published && !fbv.externalId) return fail("The post is not on Facebook yet.");
  if (published) {
    const cfg = meta.adsConfig();
    if (!cfg.ok) return cfg;
  }

  let row;
  try {
    row = await db.socialAd.create({
      data: {
        variantId: fbv.id,
        budgetCents: op.dollars * 100,
        days: op.days,
        countries,
        state: "planned",
        createdBy: who,
      },
    });
  } catch {
    // The unique variantId lost a race with another add.
    return fail("This post already has an ad.");
  }
  if (published) {
    const r = await launchRow(row.id, fbv, op.dollars * 100, op.days, countries);
    if (!r.ok) return r;
  }
  return { ok: true, ad: await oneRow(row.id) };
}

async function setLive(a: AdWithVariant, status: "ACTIVE" | "PAUSED"): Promise<AdChangeResult> {
  if (!LIVE.includes(a.state) || !a.adId) {
    return fail("Only a running ad can be switched on or off.");
  }
  if (status === "ACTIVE" && a.endAt && a.endAt.getTime() <= Date.now()) {
    return fail("This ad's days have run out.");
  }
  const r = await meta.setStatus(a.adId, status);
  if (!r.ok) return r;
  await db.socialAd.update({
    where: { id: a.id },
    data: { state: status === "ACTIVE" ? "active" : "paused", error: null },
  });
  return { ok: true, ad: await oneRow(a.id) };
}

async function budgetAd(
  a: AdWithVariant,
  op: Extract<z.infer<typeof adOpSchema>, { op: "budget" }>,
): Promise<AdChangeResult> {
  const budgetCents = op.dollars * 100;
  if (a.state === "planned" || a.state === "failed") {
    await db.socialAd.update({ where: { id: a.id }, data: { budgetCents, days: op.days } });
    return { ok: true, ad: await oneRow(a.id) };
  }
  if (!LIVE.includes(a.state) || !a.adSetId || !a.startAt) return fail("This ad has ended.");
  const endAt = new Date(a.startAt.getTime() + op.days * 86400_000);
  if (endAt.getTime() <= Date.now()) return fail("That many days would end before now: pick more days.");
  const r = await meta.setBudget(a.adSetId, budgetCents, endAt);
  if (!r.ok) return r;
  await db.socialAd.update({ where: { id: a.id }, data: { budgetCents, days: op.days, endAt, error: null } });
  return { ok: true, ad: await oneRow(a.id) };
}

async function removeAd(a: AdWithVariant): Promise<AdChangeResult> {
  if (LIVE.includes(a.state) && a.campaignId) {
    const r = await meta.remove(a.campaignId);
    if (!r.ok) return r;
    await db.socialAd.update({ where: { id: a.id }, data: { state: "ended", error: null } });
    return { ok: true, ad: await oneRow(a.id) };
  }
  await db.socialAd.delete({ where: { id: a.id } });
  return { ok: true };
}

/** One door for add / enable / disable / budget / remove. Validates, acts, never throws. */
export async function changeAd(input: unknown, actor: { login?: string }): Promise<AdChangeResult> {
  const parsed = adOpSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Invalid input.");
  const op = parsed.data;
  const who = actor.login ?? "contributor";
  try {
    if (op.op === "add") return await addAd(op, who);
    const a = await loadAd(op.id);
    if (!a) return fail("That ad no longer exists.");
    switch (op.op) {
      case "enable":
        return await setLive(a, "ACTIVE");
      case "disable":
        return await setLive(a, "PAUSED");
      case "budget":
        return await budgetAd(a, op);
      case "remove":
        return await removeAd(a);
    }
  } catch (err: unknown) {
    return fail(err instanceof Error ? err.message : "Could not change the ad.");
  }
}

/**
 * Planned ads whose post is now on Facebook launch here, after the drain's sends.
 * Each ad is claimed (planned → active) before Meta is called, so two overlapping
 * runs cannot launch it twice; a failed launch leaves state "failed" with Meta's sentence.
 */
export async function launchPlanned(): Promise<{ launched: number; failed: number }> {
  let launched = 0;
  let failed = 0;
  const due = await db.socialAd.findMany({
    where: { state: "planned", variant: { status: "published", externalId: { not: null } } },
    take: 10,
    include: { variant: { select: { id: true, text: true, externalId: true, piece: { select: { brand: true } } } } },
  });
  for (const a of due) {
    const claim = await db.socialAd.updateMany({
      where: { id: a.id, state: "planned" },
      data: { state: "active" },
    });
    if (claim.count !== 1) continue;
    const r = await launchRow(a.id, a.variant, a.budgetCents, a.days, a.countries);
    if (r.ok) launched++;
    else failed++;
  }
  return { launched, failed };
}

/** Spend, reach and plays for running ads; an ad past its end is marked ended after a last read. */
export async function refreshNumbers(): Promise<{ read: number; ended: number }> {
  let read = 0;
  let ended = 0;
  const live = await db.socialAd.findMany({
    where: { state: { in: LIVE }, adId: { not: null } },
    take: 50,
  });
  for (const a of live) {
    if (!a.adId) continue;
    const n = await meta.readNumbers(a.adId);
    const over = a.endAt ? a.endAt.getTime() <= Date.now() : false;
    if (n.ok) {
      read++;
      await db.socialAd.update({
        where: { id: a.id },
        data: {
          spentCents: n.spentCents,
          reach: n.reach,
          impressions: n.impressions,
          plays: n.plays,
          numbersAt: new Date(),
          ...(over ? { state: "ended" } : {}),
        },
      });
    } else if (over) {
      await db.socialAd.update({ where: { id: a.id }, data: { state: "ended" } });
    } else {
      await db.socialAd.update({ where: { id: a.id }, data: { error: n.error.slice(0, 500) } });
      continue;
    }
    if (over) ended++;
  }
  return { read, ended };
}
