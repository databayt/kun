// How long each brand's queue lasts — the floor signal (kun#360).
//
// The stock ran out silently before: 11 posts scheduled to 7 Jan, 89 copy
// drafts waiting in review without a single image, and nothing said so. A
// brand is under the floor when its scheduled posts cover fewer than
// FLOOR_WEEKS at its rhythm; the weekly refill
// (departments/marketing/formulas/marketing.queue.refill.md) readies that many
// waiting drafts into review. Counts are pieces, not variants: one post on
// three platforms is one post.

import { db } from "@/lib/db";

/** Posts per week, per brand (Thu video, Sat + Mon posts at 20:30 for Balqalam). */
export const RHYTHM: Record<string, number> = { balqalam: 3, mkan: 3 };
export const FLOOR_WEEKS = 3;

export interface BrandStock {
  brand: string;
  perWeek: number;
  /** Distinct pieces with a variant scheduled in the future. */
  scheduled: number;
  /** The last scheduled send, ISO; null when nothing is scheduled. */
  lastAt: string | null;
  weeksLeft: number;
  /** Posts to ready to reach the floor, counting readied drafts not yet approved. */
  gap: number;
  /** Drafts in review: ready to approve (with media) and copy-only. */
  waitingWithMedia: number;
  waitingCopyOnly: number;
}

/** The pure half: counts in, the floor verdict out. */
export function stockOf(
  brand: string,
  scheduled: number,
  lastAt: Date | null,
  waiting: { withMedia: number; copyOnly: number },
): BrandStock {
  const perWeek = RHYTHM[brand] ?? 3;
  const weeksLeft = Math.round((scheduled / perWeek) * 10) / 10;
  return {
    brand,
    perWeek,
    scheduled,
    lastAt: lastAt?.toISOString() ?? null,
    weeksLeft,
    // Drafts already readied (media attached) and waiting for a yes count:
    // the refill must not ready six more every week while those sit unread.
    gap: Math.max(0, FLOOR_WEEKS * perWeek - scheduled - waiting.withMedia),
    waitingWithMedia: waiting.withMedia,
    waitingCopyOnly: waiting.copyOnly,
  };
}

export async function readStock(
  brands: readonly string[] = Object.keys(RHYTHM),
): Promise<{ ok: true; floorWeeks: number; brands: BrandStock[] }> {
  const now = new Date();
  const out = await Promise.all(
    brands.map(async (brand) => {
      const [variants, drafts] = await Promise.all([
        db.socialVariant.findMany({
          where: {
            status: "scheduled",
            scheduledFor: { gt: now },
            piece: { brand },
          },
          select: { pieceId: true, scheduledFor: true },
        }),
        db.socialDraftRequest.findMany({
          where: { brand, status: "answered" },
          select: { mediaUrls: true },
        }),
      ]);
      const pieces = new Set(variants.map((v) => v.pieceId));
      const lastAt = variants.reduce<Date | null>(
        (max, v) =>
          v.scheduledFor && (!max || v.scheduledFor > max) ? v.scheduledFor : max,
        null,
      );
      const withMedia = drafts.filter((d) => d.mediaUrls.length > 0).length;
      return stockOf(brand, pieces.size, lastAt, {
        withMedia,
        copyOnly: drafts.length - withMedia,
      });
    }),
  );
  return { ok: true, floorWeeks: FLOOR_WEEKS, brands: out };
}
