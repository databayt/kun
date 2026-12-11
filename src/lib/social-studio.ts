// The TikTok Studio lane — a Mac sender posts scheduled TikTok variants through TikTok Studio's web upload,
// because the Content Posting API stays SELF_ONLY until an audit passes (kun#362, epic #357). The drain never
// sees TikTok (DRAIN_CHANNEL_IDS leaves it out); this is the only writer of its `scheduled → publishing →
// published | failed` transitions, and it follows the drain's rules:
//
//   - claim is one conditional updateMany (`status: "scheduled"` in the WHERE) — the database arbitrates;
//   - attempts are bounded (MAX_ATTEMPTS) with the drain's backoff;
//   - an upload that may have posted is NEVER sent again: a sender that says `unknown` (Post was clicked, no
//     confirmation) writes `failed` with an `unknown:` note, which also locks the row in the app's queue.
//
// The sender is scripts/social-tiktok-studio.mjs; the routes are api/machine/social/studio.

import { z } from "zod";
import { PRODUCT_IDS } from "@/components/root/social/products";
import { db } from "@/lib/db";
import { resolveMediaUrls, splitMedia } from "@/lib/media-kind";
import { sendReview } from "@/lib/social-review";
import { socialCaption } from "@/lib/social-publish";

/** The channels this lane sends. Anything else a caller names is refused. */
export const STUDIO_CHANNELS = ["tiktok"] as const;
export type StudioChannel = (typeof STUDIO_CHANNELS)[number];

/** Same ceiling as the drain: one permanently broken upload cannot retry forever. */
export const STUDIO_MAX_ATTEMPTS = 3;
/** How many due rows one poll returns. */
const BATCH = 25;
const CLAIM_MARK = "studio: claimed";
const UNKNOWN_PREFIX = "unknown:";
const REAPED_PREFIX = "reaped";

/** The drain's backoff: 5 min, then 25. */
export function studioBackoffMs(attempts: number): number {
  return 5 * 60_000 * Math.pow(5, Math.max(0, attempts - 1));
}

/**
 * A row whose last send may have reached TikTok: an `unknown:` outcome, or one the reaper took out of
 * `publishing` (it only returns a row to `scheduled` after the sender died, perhaps after Post was clicked).
 * It is not offered again — a person looks at the account first.
 */
export function isHeld(result: string | null | undefined): boolean {
  const r = result ?? "";
  return r.startsWith(UNKNOWN_PREFIX) || r.startsWith(REAPED_PREFIX);
}

/** The same test as a WHERE: null passes (a bare NOT would drop NULL rows in SQL). */
const NOT_HELD = {
  OR: [
    { result: null },
    {
      NOT: {
        OR: [
          { result: { startsWith: UNKNOWN_PREFIX } },
          { result: { startsWith: REAPED_PREFIX } },
        ],
      },
    },
  ],
};

export interface StudioVariant {
  id: string;
  brand: string;
  channel: string;
  /** The caption TikTok receives: the per-channel shaping deliverPost applies. */
  text: string;
  mediaUrls: string[];
  /** True when the media set is exactly one video — the only shape this lane posts. */
  video: boolean;
  /** The piece carries generated media: the sender turns TikTok's AI label on. */
  aiGenerated: boolean;
  scheduledFor: string | null;
  attempts: number;
}

export interface StudioHeld {
  id: string;
  result: string | null;
}

export interface StudioListResult {
  ok: boolean;
  error?: string;
  /** The failure was ours, not the caller's. */
  internal?: boolean;
  variants?: StudioVariant[];
  /** Due rows left alone because the last send may have posted. */
  held?: StudioHeld[];
}

export interface StudioActionResult {
  ok: boolean;
  error?: string;
  /** A lost race or a row in the wrong state: nothing was written. */
  conflict?: boolean;
  /** The failure was ours, not the caller's. */
  internal?: boolean;
  variant?: StudioVariant;
  /** What a report did to the row. */
  status?: "published" | "scheduled" | "failed";
}

type Row = {
  id: string;
  channel: string;
  status: string;
  text: string;
  mediaUrl: string | null;
  mediaUrls: string[];
  scheduledFor: Date | null;
  attempts: number;
  result: string | null;
  piece: { brand: string; aiGenerated: boolean };
};

const SELECT = {
  id: true,
  channel: true,
  status: true,
  text: true,
  mediaUrl: true,
  mediaUrls: true,
  scheduledFor: true,
  attempts: true,
  result: true,
  piece: { select: { brand: true, aiGenerated: true } },
} as const;

function toVariant(row: Row): StudioVariant {
  const urls = resolveMediaUrls(row.mediaUrls, row.mediaUrl);
  const { images, videos } = splitMedia(urls);
  return {
    id: row.id,
    brand: row.piece.brand,
    channel: row.channel,
    text: socialCaption(row.piece.brand, row.channel, row.text),
    mediaUrls: urls,
    video: videos.length === 1 && images.length === 0,
    aiGenerated: row.piece.aiGenerated,
    scheduledFor: row.scheduledFor ? row.scheduledFor.toISOString() : null,
    attempts: row.attempts,
  };
}

const isStudioChannel = (c: unknown): c is StudioChannel =>
  typeof c === "string" && (STUDIO_CHANNELS as readonly string[]).includes(c);

const isKnownBrand = (b: unknown): b is string =>
  typeof b === "string" && (PRODUCT_IDS as readonly string[]).includes(b);

/** GET — what is due for this brand's channel, oldest first. Nothing is claimed. */
export async function listStudioDue(
  brand: unknown,
  channel: unknown,
): Promise<StudioListResult> {
  if (!isKnownBrand(brand)) return { ok: false, error: "Unknown brand." };
  if (!isStudioChannel(channel)) {
    return {
      ok: false,
      error: `Channel must be one of: ${STUDIO_CHANNELS.join(", ")}.`,
    };
  }
  try {
    const rows = (await db.socialVariant.findMany({
      where: {
        status: "scheduled",
        channel,
        scheduledFor: { lte: new Date() },
        piece: { brand },
      },
      orderBy: { scheduledFor: "asc" },
      take: BATCH,
      select: SELECT,
    })) as Row[];
    const held = rows.filter((r) => isHeld(r.result));
    return {
      ok: true,
      variants: rows.filter((r) => !isHeld(r.result)).map(toVariant),
      held: held.map((r) => ({ id: r.id, result: r.result })),
    };
  } catch (err: unknown) {
    console.error("[social/studio] list failed:", err);
    return {
      ok: false,
      error: "Could not read the queue.",
      internal: true,
    } as StudioListResult;
  }
}

const idSchema = z.string().trim().min(1).max(64);

export const studioActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("claim"), id: idSchema }),
  z.object({
    action: z.literal("report"),
    id: idSchema,
    ok: z.boolean(),
    url: z.string().trim().max(500).optional(),
    externalId: z.string().trim().max(200).optional(),
    error: z.string().trim().max(1000).optional(),
    /** Post was clicked and TikTok never confirmed: it may be live. */
    unknown: z.boolean().optional(),
    /** Free text kept on a successful row (e.g. the Studio screenshot path). */
    note: z.string().trim().max(300).optional(),
  }),
]);

/** The post's id from a TikTok URL, when it names one. */
export function idFromUrl(url: string | undefined): string | undefined {
  return url?.match(/\/video\/(\d{15,21})/)?.[1];
}

/** POST {action: "claim" | "report"} — the sender's two writes. */
export async function studioAction(raw: unknown): Promise<StudioActionResult> {
  const parsed = studioActionSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid request.",
    };
  }
  try {
    return parsed.data.action === "claim"
      ? await claim(parsed.data.id)
      : await report(parsed.data);
  } catch (err: unknown) {
    console.error("[social/studio] action failed:", err);
    return {
      ok: false,
      error: "The queue could not be written.",
      internal: true,
    };
  }
}

async function claim(id: string): Promise<StudioActionResult> {
  const claimed = await db.socialVariant.updateMany({
    where: {
      id,
      status: "scheduled",
      channel: { in: [...STUDIO_CHANNELS] },
      scheduledFor: { lte: new Date() },
      ...NOT_HELD,
    },
    data: {
      status: "publishing",
      attempts: { increment: 1 },
      result: `${CLAIM_MARK} ${new Date().toISOString()}`,
    },
  });
  if (claimed.count === 0) {
    return {
      ok: false,
      conflict: true,
      error:
        "Not claimable: already taken, not due, held for a look, or not a studio channel.",
    };
  }
  const row = (await db.socialVariant.findUnique({
    where: { id },
    select: SELECT,
  })) as Row | null;
  if (!row)
    return { ok: false, internal: true, error: "The claimed row vanished." };
  return { ok: true, variant: toVariant(row) };
}

type Report = Extract<z.infer<typeof studioActionSchema>, { action: "report" }>;

async function report(r: Report): Promise<StudioActionResult> {
  const row = (await db.socialVariant.findUnique({
    where: { id: r.id },
    select: SELECT,
  })) as Row | null;
  if (!row || !isStudioChannel(row.channel)) {
    return { ok: false, error: "No such studio variant." };
  }
  const where = { id: r.id, status: "publishing" as const };
  const who = `${row.piece.brand} → ${row.channel}`;

  if (r.ok) {
    const externalId = r.externalId ?? idFromUrl(r.url) ?? r.url;
    // The queue shows `result` as an error only for scheduled/failed rows; a published row may carry a note.
    const note = r.note ?? (!externalId && r.url ? r.url : undefined);
    const done = await db.socialVariant.updateMany({
      where,
      data: {
        status: "published",
        publishedAt: new Date(),
        result: note ? `ok: ${note}`.slice(0, 300) : "ok",
        ...(externalId ? { externalId } : {}),
      },
    });
    return finish(done.count, "published");
  }

  const error = (r.error || "unknown error").slice(0, 500);

  if (r.unknown) {
    const done = await db.socialVariant.updateMany({
      where,
      data: {
        status: "failed",
        result: `${UNKNOWN_PREFIX} ${error} — look at the TikTok account before sending again`,
      },
    });
    if (done.count > 0) {
      await notify(
        `⚠️ A TikTok post may or may not be live — ${who}. Look at the account; it was NOT resent. ${error}`,
        row.piece.brand,
      );
    }
    return finish(done.count, "failed");
  }

  if (row.attempts < STUDIO_MAX_ATTEMPTS) {
    const done = await db.socialVariant.updateMany({
      where,
      data: {
        status: "scheduled",
        scheduledFor: new Date(Date.now() + studioBackoffMs(row.attempts)),
        result: error,
      },
    });
    return finish(done.count, "scheduled");
  }

  const done = await db.socialVariant.updateMany({
    where,
    data: { status: "failed", result: error },
  });
  if (done.count > 0) {
    await notify(
      `❌ Studio post gave up after ${STUDIO_MAX_ATTEMPTS} attempts — ${who}: ${error}`,
      row.piece.brand,
    );
  }
  return finish(done.count, "failed");
}

function finish(
  count: number,
  status: NonNullable<StudioActionResult["status"]>,
): StudioActionResult {
  return count > 0
    ? { ok: true, status }
    : {
        ok: false,
        conflict: true,
        error: "Not publishing: already reported, or reaped.",
      };
}

async function notify(text: string, brand: string): Promise<void> {
  try {
    await sendReview(text, `social studio: ${brand}`);
  } catch {
    // a missing notice must never undo the write
  }
}
