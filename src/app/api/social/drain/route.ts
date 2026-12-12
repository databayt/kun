// The scheduled-publish drain.
//
// Runs from GitHub Actions rather than Vercel Cron: a drain needs to fire every
// few minutes, cron frequency is a Vercel plan-tier limit, and kun already
// spends a cron slot on drafting. Actions is free, gives ~5-minute granularity,
// and this endpoint was already bearer-authenticated for exactly this shape of
// caller — so scheduling does not wait on a Vercel Pro upgrade.
//
// Publishing here is unattended, which is only acceptable because a variant
// cannot reach `scheduled` without a human putting it there. The approval gate
// moved earlier in the chain; it did not disappear.

import { isAuthorizedBearer } from "@/lib/cron-auth";
import {
  DRAIN_CHANNEL_IDS,
  type ChannelId,
} from "@/components/root/social/config";
import { db } from "@/lib/db";
import { resolveMediaUrls, splitMedia } from "@/lib/media-kind";
import { deliverPost, lookupFacebookVideo } from "@/lib/social-publish";
import {
  REAP_AFTER_MS,
  VIDEO_SETTLE_MS,
  parseUnknownMark,
  reapDecision,
  unknownMark,
  videoCheckDecision,
} from "@/lib/social-reap";
import { sendReview } from "@/lib/social-review";
import { launchPlanned } from "@/lib/social-ads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel Hobby caps a function at 60s without Fluid Compute and allows more
// with it. 60 is the one value that deploys under both, so every social route
// pins it and the loop routes budget their work to finish inside it.
export const maxDuration = 60;

// Bounded so one permanently broken channel cannot retry forever.
const MAX_ATTEMPTS = 3;
// Keeps a backlog from running past the function timeout. Anything left over is
// picked up by the next run, which is 15 minutes away.
const BATCH = 25;
// Stop STARTING new work past this point: the worst single item is a 25s
// Facebook photo call plus writes, so an item started at the buzzer still
// finishes inside maxDuration. The budget, not BATCH, is the real bound.
const BUDGET_MS = 30_000;
// A Page check (8 s lookup) can be followed by a 25 s video resend, so a check
// must START by BUDGET_MS - this: 20 s + 8 s + 25 s + writes stays under 60 s.
const CHECK_RESERVE_MS = 10_000;

const isFacebookVideo = (
  channel: string,
  urls: string[],
): boolean => channel === "facebook" && splitMedia(urls).videos.length > 0;

// An Instagram carousel or reel whose media_publish may have landed. There is
// no account lookup like the Facebook Page one, so it is never resent: it
// fails with an "unknown:" note for a person to check.
const isInstagramMulti = (channel: string, urls: string[]): boolean => {
  const { images, videos } = splitMedia(urls);
  return channel === "instagram" && (videos.length > 0 || images.length >= 2);
};

/** 5 min, then 25 — long enough for a transient platform outage to pass. */
function backoffMs(attempts: number): number {
  return 5 * 60_000 * Math.pow(5, Math.max(0, attempts - 1));
}

// An hour: long enough for a sleeping Mac to wake and drain, short enough not
// to spend Max tokens answering an ask nobody is watching — the window stops
// polling after 10 minutes, so a very late answer lands unseen anyway.
const DRAFT_ASK_TTL_MS = 60 * 60_000;

// Abandoned draft asks. The Mac-side drainer only runs while a laptop is
// awake; this sweep rides the one social schedule that runs regardless, so
// "nobody ever picked it up" becomes a visible `failed` in the agent window
// instead of a pending row that outlives everyone's attention.
async function expireStaleDraftAsks(): Promise<number> {
  const expired = await db.socialDraftRequest.updateMany({
    where: {
      status: "pending",
      createdAt: { lt: new Date(Date.now() - DRAFT_ASK_TTL_MS) },
    },
    data: {
      status: "failed",
      note: "expired — no drafting session picked this up within an hour; ask again when the queue shows a recent check",
      answeredAt: new Date(),
    },
  });
  return expired.count;
}

interface DrainOutcome {
  variant: string;
  brand: string;
  channel: string;
  status: "published" | "retrying" | "failed" | "lost-race" | "reaped";
  detail?: string;
}

// Recover rows stranded in `publishing` by a killed function — see
// lib/social-reap.ts for the full rationale and the accepted residual risk.
async function reapStuck(): Promise<DrainOutcome[]> {
  const reaped: DrainOutcome[] = [];
  const stuck = await db.socialVariant.findMany({
    where: {
      status: "publishing",
      // Only the drain's own channels: a TikTok row is claimed by the Mac's
      // Studio lane (lib/social-studio.ts), which settles its own unknowns.
      channel: { in: DRAIN_CHANNEL_IDS },
      updatedAt: { lte: new Date(Date.now() - REAP_AFTER_MS) },
    },
    take: BATCH,
    include: { piece: true },
  });

  for (const row of stuck) {
    const decision = reapDecision(
      { scheduledFor: row.scheduledFor, attempts: row.attempts },
      new Date(),
      MAX_ATTEMPTS,
    );
    // A reaped VIDEO may have reached Facebook before the function died, so it
    // is never put straight back to be re-sent: the drain lane returns it to
    // the schedule carrying the attempt's start (the claim time = updatedAt),
    // and the next pass looks on the Page first (attempts spent or not — the
    // check also finds a video that did land). The approval lane has no such
    // pass and a person could press the link again, so a video there fails
    // with a note to look at the page.
    const video = isFacebookVideo(
      row.channel,
      resolveMediaUrls(row.mediaUrls, row.mediaUrl),
    );
    const note = "reaped: the video may be on the page";
    const igMulti = isInstagramMulti(
      row.channel,
      resolveMediaUrls(row.mediaUrls, row.mediaUrl),
    );
    const data = igMulti
      ? {
          status: "failed" as const,
          result:
            "unknown: reaped mid-publish: the post may be on Instagram — look at the account before sending again",
        }
      : video
      ? decision.status === "pending"
        ? {
            status: "failed" as const,
            result: `unknown: ${note} — look at the page before sending again`,
          }
        : {
            status: "scheduled" as const,
            scheduledFor: new Date(),
            result: unknownMark(row.updatedAt.getTime(), note),
          }
      : decision.status === "failed"
        ? { status: "failed" as const, result: "reaped: stuck in publishing" }
        : decision.status === "pending"
          ? { status: "pending" as const, result: "reaped: returned to pending" }
          : {
              status: "scheduled" as const,
              scheduledFor: decision.scheduledFor,
              result: "reaped: returned to schedule",
            };
    // Conditional, like every transition here: the terminal write may have
    // landed between the read above and now.
    const claimed = await db.socialVariant.updateMany({
      where: { id: row.id, status: "publishing" },
      data,
    });
    if (claimed.count === 0) continue;

    reaped.push({
      variant: row.id,
      brand: row.piece.brand,
      channel: row.channel,
      status: "reaped",
      detail: `→ ${data.status}`,
    });
    if (data.status === "failed") {
      await sendReview(
        `⚠️ Reaped a stuck publish after ${MAX_ATTEMPTS} attempts — ${row.piece.brand} → ${row.channel}.`,
        `social drain: ${row.piece.brand}`,
      );
    }
  }
  return reaped;
}

export async function GET(request: Request): Promise<Response> {
  if (!(process.env.CRON_SECRET ?? "").trim()) {
    return Response.json(
      { ok: false, error: "CRON_SECRET not set — the drain is disabled." },
      { status: 503 },
    );
  }
  if (!isAuthorizedBearer(request)) {
    return Response.json(
      { ok: false, error: "Unauthorized." },
      { status: 401 },
    );
  }

  const startedAt = Date.now();
  // Different tables, no ordering dependency — run the sweeps together.
  const [reaped, expiredAsks] = await Promise.all([
    reapStuck(),
    expireStaleDraftAsks(),
  ]);

  const due = await db.socialVariant.findMany({
    where: {
      status: "scheduled",
      scheduledFor: { lte: new Date() },
      // Allow-list, not a deny-list. Hermes-transport channels are delivered
      // by the gateway pulling from /api/social/queue — draining them here
      // would race it and fail anyway, since the webhook is unreachable from a
      // cloud deployment. Manual channels have nothing to execute at all.
      // Naming what this lane CAN do means a transport added later waits
      // visibly in `scheduled` instead of being attempted and silently lost.
      channel: { in: DRAIN_CHANNEL_IDS },
    },
    orderBy: { scheduledFor: "asc" },
    take: BATCH,
    include: { piece: true },
  });

  const results: DrainOutcome[] = [];
  let processed = 0;

  for (const variant of due) {
    if (Date.now() - startedAt > BUDGET_MS) break;
    const base = {
      variant: variant.id,
      brand: variant.piece.brand,
      channel: variant.channel,
    };

    const urls = resolveMediaUrls(variant.mediaUrls, variant.mediaUrl);
    // A video row left unclear by a timeout or a reap: look on the Page first.
    const sentAt = isFacebookVideo(variant.channel, urls)
      ? parseUnknownMark(variant.result)
      : null;
    if (sentAt !== null && Date.now() - startedAt > BUDGET_MS - CHECK_RESERVE_MS) {
      continue; // not claimed, not counted: the next run takes it
    }
    processed += 1;

    // Claim before delivering. Two overlapping runs — a slow one and its
    // successor — both see the same row; the conditional update lets exactly
    // one through, which is what stops a double post. A Page check does not
    // spend an attempt: it is not a send.
    const claimed = await db.socialVariant.updateMany({
      where: { id: variant.id, status: "scheduled" },
      data: {
        status: "publishing",
        ...(sentAt === null ? { attempts: { increment: 1 } } : {}),
      },
    });
    if (claimed.count === 0) {
      results.push({ ...base, status: "lost-race" });
      continue;
    }

    let attempts = variant.attempts + (sentAt === null ? 1 : 0);
    if (sentAt !== null) {
      const decision = videoCheckDecision(
        await lookupFacebookVideo(variant.piece.brand, variant.text, sentAt),
        sentAt,
        Date.now(),
      );
      if (decision.action === "published") {
        await db.socialVariant.update({
          where: { id: variant.id },
          data: {
            status: "published",
            publishedAt: new Date(),
            result: "ok: found on the page after an unclear send",
            externalId: decision.id,
          },
        });
        results.push({ ...base, status: "published", detail: "found on the page" });
        continue;
      }
      if (decision.action === "wait") {
        await db.socialVariant.update({
          where: { id: variant.id },
          data: { status: "scheduled", scheduledFor: decision.until },
        });
        results.push({ ...base, status: "retrying", detail: "waiting for the video to list" });
        continue;
      }
      if (decision.action === "manual" || attempts >= MAX_ATTEMPTS) {
        const why =
          decision.action === "manual"
            ? decision.reason
            : `not on the page after ${attempts} attempts`;
        const error = `unknown: the video may be on the page — look there before sending again (${why})`;
        await db.socialVariant.update({
          where: { id: variant.id },
          data: { status: "failed", result: error },
        });
        results.push({ ...base, status: "failed", detail: error });
        await sendReview(
          `⚠️ A video may or may not be on the page — ${variant.piece.brand} → ${variant.channel}. Look at the page; it was NOT resent. ${why}`,
          `social drain: ${variant.piece.brand}`,
        );
        continue;
      }
      // Definitely absent after Facebook had time to list it: a real retry.
      attempts += 1;
      await db.socialVariant.update({
        where: { id: variant.id },
        data: { attempts: { increment: 1 } },
      });
    }

    const attemptStart = Date.now();
    const result = await deliverPost({
      product: variant.piece.brand,
      text: variant.text,
      channels: [variant.channel as ChannelId],
      mediaUrls: urls,
    });

    // No answer from the video edge (timeout, dropped connection): Facebook
    // may have taken the file, so this is not a retry. Back to the schedule
    // with the attempt's start remembered; the Page check runs once the
    // video has had VIDEO_SETTLE_MS to list. A Graph ERROR reply is not
    // unknown and falls through to the ordinary retry below.
    if (!result.ok && result.unknown) {
      const error = result.error ?? "unknown outcome";
      if (variant.channel === "instagram") {
        // media_publish was called and never answered, and Instagram has no
        // Page-style lookup to settle it: stop here, never resend.
        const note = `unknown: the post may be on Instagram — look at the account before sending again (${error})`;
        await db.socialVariant.update({
          where: { id: variant.id },
          data: { status: "failed", result: note },
        });
        results.push({ ...base, status: "failed", detail: note });
        await sendReview(
          `⚠️ An Instagram post may or may not be live — ${variant.piece.brand}. Look at the account; it was NOT resent. ${error}`,
          `social drain: ${variant.piece.brand}`,
        );
        continue;
      }
      await db.socialVariant.update({
        where: { id: variant.id },
        data: {
          status: "scheduled",
          scheduledFor: new Date(attemptStart + VIDEO_SETTLE_MS),
          result: unknownMark(attemptStart, error),
        },
      });
      results.push({ ...base, status: "retrying", detail: error });
      continue;
    }

    if (result.ok) {
      await db.socialVariant.update({
        where: { id: variant.id },
        data: {
          status: "published",
          publishedAt: new Date(),
          result: "ok",
          externalId: result.results[0]?.externalId,
        },
      });
      results.push({ ...base, status: "published" });
      continue;
    }

    const error = result.error ?? "unknown error";

    if (attempts < MAX_ATTEMPTS) {
      // Back to the queue with the next attempt pushed out. Deliberately not a
      // tight retry: the usual cause is a platform hiccup, and hammering it
      // turns one failure into a rate-limit.
      await db.socialVariant.update({
        where: { id: variant.id },
        data: {
          status: "scheduled",
          scheduledFor: new Date(Date.now() + backoffMs(attempts)),
          result: error,
        },
      });
      results.push({ ...base, status: "retrying", detail: error });
      continue;
    }

    await db.socialVariant.update({
      where: { id: variant.id },
      data: { status: "failed", result: error },
    });
    results.push({ ...base, status: "failed", detail: error });

    // Only shout on the terminal failure. A notice per retry would train
    // everyone to ignore the channel.
    await sendReview(
      `❌ Scheduled post gave up after ${MAX_ATTEMPTS} attempts — ${variant.piece.brand} → ${variant.channel}: ${error}`,
      `social drain: ${variant.piece.brand}`,
    );
  }

  // Planned ads launch right after their post is on Facebook. Guarded: an ads
  // failure must never break the drain.
  let ads: { launched: number; failed: number } | undefined;
  try {
    ads = await launchPlanned();
    if (ads.launched || ads.failed) console.log(`[social/drain] ads launched:${ads.launched} failed:${ads.failed}`);
  } catch (err: unknown) {
    console.error("[social/drain] ads", err instanceof Error ? err.message : err);
  }

  if (results.length || reaped.length) {
    console.log(
      `[social/drain] ${[...reaped, ...results].map((r) => `${r.channel}:${r.status}${r.status === "reaped" ? r.detail : ""}`).join(" ")}`,
    );
  }

  return Response.json({
    // A reap is recovery, not a fresh failure — only a delivery that gave up
    // this run flips ok.
    ok: results.every((r) => r.status !== "failed"),
    due: due.length,
    published: results.filter((r) => r.status === "published").length,
    reaped: reaped.length,
    expiredAsks,
    deferred: due.length - processed,
    ...(ads ? { ads } : {}),
    results: [...reaped, ...results],
  });
}
