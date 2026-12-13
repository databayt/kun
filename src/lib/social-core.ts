// The social pipeline's logic, shared by the web server actions
// (src/actions/post-social.ts) and the Machine app's routes
// (src/app/api/machine/social/*). One body, two doors: each door authenticates
// its own way (session + requireContributor, or machine token + the marketing
// department) and passes the actor it recorded. NOT a "use server" file — it
// exports schemas and constants, and nothing here is a public endpoint.

import { z } from "zod";
import { detectSocialLocale } from "@/lib/social-locale";
import { deliverPost, type ChannelOutcome } from "@/lib/social-publish";
import { tiktokOptionsSchema } from "@/lib/tiktok-options";
import { sendReview } from "@/lib/social-review";
import { createApprovalToken } from "@/lib/social-token";
import { parseUnknownMark } from "@/lib/social-reap";
import { listRenderedBriefs } from "@/lib/social-media-brief";
import { db } from "@/lib/db";
import { adEligibleVariant, adMarks, type AdMark } from "@/lib/social-ads";
import {
  briefAsAsset,
  getShowroomData,
} from "@/components/root/social/showroom/data";
import {
  CHANNELS,
  DISTRIBUTION_CHANNEL_IDS,
} from "@/components/root/social/config";
import { withDefaultChannels } from "@/lib/social-channels";
import { readLoopConfig } from "@/lib/machine/loop-config-store";
import { enabledNetworks } from "@/lib/machine/loops";

export { withDefaultChannels };
import {
  PICKABLE_PRODUCTS,
  PRODUCT_IDS,
  productChannelWired,
} from "@/components/root/social/products";
import { DISMISS_REASON_IDS, DRAFT_MODEL_IDS } from "@/components/root/social/knobs";
import {
  CRAFT_REFUSED_PREFIX,
  draftWithGeminiFree,
  inlineDraftEnabled,
} from "@/lib/google-draft";
import { checkCraft, craftFailures, type CraftFinding } from "@/lib/craft";
import { datedDraftSlots } from "@/lib/social-planned";
import { allowInlineDraft, getClientIp } from "@/lib/rate-limit";
import { productMediaFor } from "@/lib/social-concept";
import {
  dueSlots,
  findSlot,
  planFor,
  type PlanSlot,
} from "@/components/root/social/plan";

/** Who a write is recorded for: the session email (web) or the machine login. */
export interface SocialActor {
  login: string | undefined;
}

// Long enough for a human to see it in the morning, short enough that a
// leaked link goes stale before it is useful. Matches the cron.
const APPROVAL_TTL_SECONDS = 12 * 60 * 60;

// Failures that happened INSIDE (a thrown database or transport error), as
// opposed to bad input. The result object stays exactly the web's; the machine
// routes read this to answer 500 instead of 400.
const INTERNAL_FAILURES = new WeakSet<object>();

function internalFail<T extends { ok: boolean; error?: string }>(
  err: unknown,
  fallback: string,
): T {
  const result = {
    ok: false,
    error: err instanceof Error ? err.message : fallback,
  } as T;
  INTERNAL_FAILURES.add(result);
  return result;
}

/** HTTP status for a core result: 200 ok, 500 failed inside, 400 bad input/state. */
export function socialStatus(result: { ok: boolean }): 200 | 400 | 500 {
  if (result.ok) return 200;
  return INTERNAL_FAILURES.has(result) ? 500 : 400;
}

export interface PostResult {
  ok: boolean;
  error?: string;
  results?: ChannelOutcome[];
  /** A video send got no answer: it may be live — look at the page. */
  unknown?: boolean;
}

// Platforms fetch media themselves, so every entry has to be a public URL —
// a CDN render from /higgs or /carousel, not a blob or a localhost path.
export const httpsUrl = z
  .string()
  .trim()
  .url("Media must be a full URL.")
  .refine(
    (value) => /^https?:\/\//i.test(value),
    "Media URL must start with http(s)://",
  );

export const publishSchema = z
  .object({
    product: z.enum(PRODUCT_IDS, { message: "Unknown product." }),
    text: z
      .string()
      .trim()
      .min(1, "Post content cannot be empty.")
      .max(4000, "Post is too long (max 4000 characters)."),
    // Distribution channels only. Slack is the communication channel — it
    // receives approvals and notices via sendReview, and is never addressed
    // as an audience, so it is rejected here at the write gate.
    channels: z
      .array(z.enum(DISTRIBUTION_CHANNEL_IDS))
      .min(1, "Select at least one channel.")
      .refine(
        (ids) => ids.every((id) => CHANNELS.find((c) => c.id === id)?.wired),
        "A selected channel is not wired yet.",
      ),
    // The post's ordered media set — images and/or one video (the delivery
    // fan-out enforces the shape; 10 is the platform ceiling either way).
    mediaUrls: z
      .array(httpsUrl)
      .max(10, "At most 10 media items per post.")
      .optional(),
    // LEGACY single-media field, accepted for one release so a browser tab
    // opened before the array shipped still posts. Folded into mediaUrls by
    // the transform below; remove with the composer's old payload shape.
    mediaUrl: httpsUrl.optional().or(z.literal("").transform(() => undefined)),
    // The creator's TikTok choices (privacy, comment/duet/stitch, disclosure).
    // Only the immediate paths carry them — they are chosen at post time.
    tiktok: tiktokOptionsSchema.optional(),
    // ISO string from the composer's datetime input. Optional — absent means
    // publish or stage now.
    scheduledFor: z
      .string()
      .trim()
      .optional()
      .or(z.literal("").transform(() => undefined)),
  })
  // Wired-only, per brand: the global transport existing isn't enough — this
  // product must have its own destination on that channel.
  .refine(
    ({ product, channels }) =>
      channels.every((id) =>
        productChannelWired(
          product,
          id,
          Boolean(CHANNELS.find((c) => c.id === id)?.wired),
        ),
      ),
    "A selected channel is not wired for this product yet.",
  )
  // One media shape for every consumer: the array is the truth, the legacy
  // single URL becomes a one-element array when it is all the caller sent.
  .transform(({ mediaUrl, mediaUrls, ...rest }) => ({
    ...rest,
    mediaUrls:
      mediaUrls && mediaUrls.length > 0
        ? mediaUrls
        : mediaUrl
          ? [mediaUrl]
          : [],
  }));

/**
 * The direction a contributor gives without writing prose about it.
 *
 * These are not new vocabulary: `content/social/pillars.json` already writes
 * Angle, The scene, and Register into every brief string because there was
 * nowhere else to put them. Making them columns means the Hub can offer them
 * as controls and the drain can read them without parsing prose.
 */
const draftKnobsSchema = z.object({
  // The window's model select was decoration until the column existed. Only
  // the engine's own chain is accepted — this value reaches `claude -p --model`
  // on a contributor's machine, so it is an execution parameter, not a label.
  model: z.enum(DRAFT_MODEL_IDS).optional(),
  angle: z.enum(["pain", "moment", "proof"]).optional(),
  // 2–4. Rung 1 is فصحى الصحافة, which copy.mdx says never ships — so it is
  // storable (the column means "a rung on the ladder") but never askable.
  register: z.number().int().min(2).max(4).optional(),
  // "Write it like this one" — checked against the same brand below.
  referenceId: z.string().min(1).optional(),
});

export const draftCopySchema = draftKnobsSchema.extend({
  product: z.enum(PRODUCT_IDS, { message: "Unknown product." }),
  brief: z
    .string()
    .trim()
    .min(3, "Say a little more about the post.")
    .max(2000, "Brief is too long (max 2000 characters)."),
  // Ask-time attachments — a contributor can hand media to the drafting
  // session (a showroom pick, an event photo on the CDN). The answering
  // session may keep, extend, or replace the set.
  mediaUrls: z
    .array(httpsUrl)
    .max(10, "At most 10 media items per draft.")
    .optional(),
  // The plan — what the draft is FOR. The Calendar and Draft stages send the
  // slot and feature; the Draft box's Channels and Post shape used to be
  // decoration because nothing carried them.
  slot: z
    .string()
    .regex(/^[a-z]+#\d{3}$/, "Unknown calendar slot.")
    .optional(),
  feature: z.string().trim().max(60).optional(),
  channel: z.string().trim().max(40).optional(),
  shape: z.string().trim().max(40).optional(),
});

export interface DraftRequestResult {
  ok: boolean;
  /** SocialDraftRequest id to poll with readSocialDraft. */
  id?: string;
  error?: string;
}

export interface DraftReadResult {
  ok: boolean;
  status?:
    "pending" | "answered" | "failed" | "consumed" | "dismissed" | "superseded";
  ar?: string;
  en?: string;
  note?: string;
  /** The draft's media half — attached at ask time or by the answerer. */
  mediaUrls?: string[];
  /** 1-based depth in the refinement thread. The window renders it as "v{turn}". */
  turn?: number;
  /** Asks queued ahead of this one. Pending only. */
  pendingAhead?: number;
  /** When a drafting session last looked at the queue, ISO. Pending only. */
  lastDrainAt?: string;
  error?: string;
}

/**
 * Resolve a knob set against the brand it will be filed under.
 *
 * The only knob that can lie is `referenceId`: model and angle are closed enums
 * and register is a bounded int, but a reference is an id a caller supplies. An
 * unchecked one would let a contributor point a hogwarts draft at mkan's copy —
 * not a security hole (the whole surface is contributor-gated) but a quiet way
 * to poison a brand's voice with another brand's register. Cross-brand
 * references are dropped rather than rejected: the ask is still answerable, and
 * refusing the whole draft over a stale inspiration link would be worse.
 */
async function resolveReference(
  referenceId: string | undefined,
  brand: string,
): Promise<string | null> {
  if (!referenceId) return null;
  const row = await db.socialDraftRequest.findUnique({
    where: { id: referenceId },
    select: { brand: true, ar: true },
  });
  // Must exist, share the brand, and actually carry copy — an unanswered ask
  // is not an inspiration.
  if (!row || row.brand !== brand || !row.ar) return null;
  return referenceId;
}

interface InlineDraftOutcome {
  /** Craft-clean copy, ready to land the row `answered` inline. */
  result: { ar: string; en: string } | null;
  /**
   * Set when the lane REFUSED: the attempt tripped the craft gate and the one
   * corrective retry either tripped it again or could not run. Written to
   * `note` on the pending row — drain-google skips it, `list` shows the Mac
   * lane what failed.
   */
  refusalNote: string | null;
}

/**
 * The other half of the feedback loop, extended to the inline lane.
 *
 * `social-drafts.mjs lessons` has fed 60 days of human dismiss reasons into
 * the Mac drain's prompt since 2026-08-06; the inline Gemini lane never saw
 * them. One Prisma aggregate (hits the [brand, dismissReason] index) turns
 * the same rows into one compact prompt line — zero model tokens, and the
 * doctrine's cheapest quality lever now reaches the default lane too.
 * Non-fatal by design: losing the lesson line must never cost the draft.
 */
async function recentDismissLessons(
  brand: string,
): Promise<string | undefined> {
  try {
    const groups = await db.socialDraftRequest.groupBy({
      by: ["dismissReason"],
      where: {
        brand,
        status: "dismissed",
        dismissReason: { not: null },
        answeredAt: { gt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000) },
      },
      _count: { _all: true },
    });
    const ranked = groups
      .filter((g) => g.dismissReason)
      .sort((a, b) => b._count._all - a._count._all)
      .slice(0, 5);
    if (ranked.length === 0) return undefined;
    return ranked.map((g) => `${g.dismissReason} ${g._count._all}×`).join(", ");
  } catch {
    return undefined;
  }
}

function refusalNoteFrom(failures: CraftFinding[]): string {
  // note is a human-and-machine surface: the prefix is the machine key, the
  // named rules are what the drain prompt feeds back to the writer. ~500 chars
  // keeps a many-failure draft from turning the column into a transcript.
  return `${CRAFT_REFUSED_PREFIX} ${failures
    .map((f) => `${f.rule}: ${f.message}`)
    .join("; ")}`.slice(0, 500);
}

// The inline half of the gate `social-drafts.mjs answer` has run since
// 2026-08-06. Until this helper existed the Gemini lanes bypassed the craft
// gate entirely — copy.mdx's "auto-fail, no discussion" was executed on the
// Mac fallback lane and skipped by the DEFAULT one, so ungated copy reached
// the review queue at exactly the speed that made it the common path.
//
// Same doctrine as `answer`: a failing draft is rewritten before it is
// answered, never answered with a warning attached. One corrective retry —
// each call spends the measured 20-requests/day free tier (D-20260807) — then
// refuse to the queue, which is this lane's pre-existing fallback for every
// other kind of inline miss.
async function draftInlineGated(params: {
  product: string;
  brief: string;
  instruction?: string;
  angle?: string;
  register?: number;
  /** Feature id — its concept note rides into the prompt. */
  feature?: string;
  /** Calendar slot key — its angle, persona and guide ride into the prompt. */
  slot?: string;
  /** Every text a number may legitimately come from — see CraftInput. */
  allowedFrom: string;
}): Promise<InlineDraftOutcome> {
  const gate = (ar: string, en: string): CraftFinding[] =>
    craftFailures(
      checkCraft({
        ar,
        en,
        brand: params.product,
        allowedFrom: params.allowedFrom,
      }),
    );

  const lessons = await recentDismissLessons(params.product);
  const first = await draftWithGeminiFree({ ...params, lessons });
  if (!first.ok || !first.ar || !first.en) {
    // Transport or quota miss — no craft verdict, so no marker. The row falls
    // to the queue plain, and drain-google may retry it when the quota resets.
    return { result: null, refusalNote: null };
  }
  const firstFailures = gate(first.ar, first.en);
  if (firstFailures.length === 0) {
    return { result: { ar: first.ar, en: first.en }, refusalNote: null };
  }

  const retry = await draftWithGeminiFree({
    ...params,
    lessons,
    violations: firstFailures.map((f) => `${f.rule}: ${f.message}`).join("; "),
  });
  if (!retry.ok || !retry.ar || !retry.en) {
    // The brief already tripped the gate once and the retry could not run.
    // Mark it anyway: letting drain-google spend two more requests
    // rediscovering the same failures is how a poisoned brief burns the day's
    // quota, and the Mac lane writes better copy regardless.
    return { result: null, refusalNote: refusalNoteFrom(firstFailures) };
  }
  const retryFailures = gate(retry.ar, retry.en);
  if (retryFailures.length === 0) {
    return { result: { ar: retry.ar, en: retry.en }, refusalNote: null };
  }
  return { result: null, refusalNote: refusalNoteFrom(retryFailures) };
}

// The agent window's ask. It does NOT call the Anthropic API: the engine's
// billing posture is subscription-only, so no API key has credits to spend
// (verified against production 2026-07-30 — see the decision record). The ask
// is queued here and a Claude Code session on a human's machine answers it
// against the Max pool, then the window reads the answer back. Same inverted
// arrow as the Hermes draft lane, same reason.
export async function requestDraft(
  input: unknown,
  actor: SocialActor,
): Promise<DraftRequestResult> {
  const email = actor.login;

  const parsed = draftCopySchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  try {
    let gated: InlineDraftOutcome = { result: null, refusalNote: null };
    if (
      inlineDraftEnabled() &&
      (!parsed.data.model || parsed.data.model === "google-free") &&
      process.env.GEMINI_API_KEY &&
      // Last on purpose: a limiter token is only worth spending once the lane
      // is actually going to call Gemini. A false queues the ask instead —
      // the contributor sees last week's latency, never an error.
      (await allowInlineDraft(email ?? (await getClientIp())))
    ) {
      gated = await draftInlineGated({
        product: parsed.data.product,
        brief: parsed.data.brief,
        angle: parsed.data.angle,
        register: parsed.data.register,
        feature: parsed.data.feature,
        slot: parsed.data.slot,
        // A root ask has no thread yet — the brief is the whole allowance.
        allowedFrom: parsed.data.brief,
      });
    }
    const instantResult = gated.result;

    const row = await db.socialDraftRequest.create({
      data: {
        brand: parsed.data.product,
        brief: parsed.data.brief,
        requestedBy: email,
        mediaUrls: parsed.data.mediaUrls ?? [],
        model: parsed.data.model,
        angle: parsed.data.angle,
        register: parsed.data.register,
        slot: parsed.data.slot,
        // A slot implies its feature; an explicit pick wins.
        feature:
          parsed.data.feature ??
          (parsed.data.slot ? findSlot(parsed.data.slot)?.feature : undefined),
        channel: parsed.data.channel,
        shape: parsed.data.shape,
        referenceId: await resolveReference(
          parsed.data.referenceId,
          parsed.data.product,
        ),
        status: instantResult ? "answered" : "pending",
        ar: instantResult?.ar ?? null,
        en: instantResult?.en ?? null,
        note: gated.refusalNote,
        answeredAt: instantResult ? new Date() : null,
      },
    });
    return { ok: true, id: row.id };
  } catch (err: unknown) {
    return internalFail(err, "Could not queue the draft ask.");
  }
}

export const refineSchema = z.object({
  parentId: z.string().min(1, "Missing draft id."),
  instruction: z
    .string()
    .trim()
    .min(3, "Say what to change.")
    .max(1000, "Keep the change to 1000 characters."),
  // A refinement may re-aim the knobs — "same brief, rung 3" is a legitimate
  // turn. Unset means inherit the parent's, which is what a plain "sharper
  // hook" should do.
  model: z.enum(DRAFT_MODEL_IDS).optional(),
  angle: z.enum(["pain", "moment", "proof"]).optional(),
  register: z.number().int().min(2).max(4).optional(),
});

/**
 * The next turn of a conversation.
 *
 * Refining does NOT mutate the answer. It supersedes the parent and files a
 * child carrying the same root brief, the inherited knobs, and the instruction
 * that says what to change. Three things fall out of that shape, and all three
 * are why it beats an `UPDATE`:
 *
 *   - every turn stays independently readable and approvable, so a v3 that came
 *     out worse does not destroy the v2 someone liked;
 *   - the queue lifecycle is untouched — a turn is an ordinary `pending` ask, so
 *     the drain, the poll, the review queue and the approval claim all work on
 *     it without knowing threads exist;
 *   - the supersede is a conditional update on `answered`, so two reviewers
 *     refining the same draft race exactly as they already do on approve, and
 *     one of them is told it lost.
 */
export async function refineDraft(
  input: unknown,
  actor: SocialActor,
): Promise<DraftRequestResult> {
  const email = actor.login;

  const parsed = refineSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  const parent = await db.socialDraftRequest.findUnique({
    where: { id: parsed.data.parentId },
    select: {
      brand: true,
      brief: true,
      turn: true,
      status: true,
      mediaUrls: true,
      model: true,
      angle: true,
      register: true,
      referenceId: true,
      slot: true,
      feature: true,
      channel: true,
      shape: true,
      // The craft gate's allowance: a number the parent draft already carries
      // (or the reviewer's own instruction asks for) stays legal on the child —
      // same construction as `answer`'s in social-drafts.mjs.
      ar: true,
      en: true,
    },
  });
  if (!parent) {
    return { ok: false, error: "That draft no longer exists." };
  }
  if (parent.status !== "answered") {
    // Naming the state beats "cannot refine": a consumed draft is already
    // published and a dismissed one is already decided, and the reviewer
    // should know which happened rather than assume a bug.
    return {
      ok: false,
      error: `That draft is "${parent.status}" — only an answered draft can be refined.`,
    };
  }

  // Claim the parent first. If this loses, nothing was created — the alternative
  // ordering leaves an orphan child pointing at a draft someone else approved.
  const claimed = await db.socialDraftRequest.updateMany({
    where: { id: parsed.data.parentId, status: "answered" },
    data: { status: "superseded" },
  });
  if (claimed.count === 0) {
    return {
      ok: false,
      error: "Already handled — someone else decided this draft.",
    };
  }

  try {
    const chosenModel = parsed.data.model ?? parent.model ?? undefined;
    const chosenAngle = parsed.data.angle ?? parent.angle ?? undefined;
    const chosenRegister = parsed.data.register ?? parent.register ?? undefined;

    let gated: InlineDraftOutcome = { result: null, refusalNote: null };
    if (
      inlineDraftEnabled() &&
      (!chosenModel || chosenModel === "google-free") &&
      process.env.GEMINI_API_KEY &&
      (await allowInlineDraft(email ?? (await getClientIp())))
    ) {
      gated = await draftInlineGated({
        product: parent.brand,
        // The root brief travels unchanged; the instruction rides beside it
        // (copy.mdx's refinement contract) — the prompt builder renders each
        // in its own labelled slot.
        brief: parent.brief,
        instruction: parsed.data.instruction,
        angle: chosenAngle,
        register: chosenRegister,
        feature: parent.feature ?? undefined,
        slot: parent.slot ?? undefined,
        allowedFrom: [
          parent.brief,
          parsed.data.instruction,
          parent.ar,
          parent.en,
        ]
          .filter(Boolean)
          .join("\n"),
      });
    }
    const instantResult = gated.result;

    const row = await db.socialDraftRequest.create({
      data: {
        brand: parent.brand,
        brief: parent.brief,
        instruction: parsed.data.instruction,
        parentId: parsed.data.parentId,
        turn: parent.turn + 1,
        requestedBy: email,
        mediaUrls: parent.mediaUrls,
        model: chosenModel,
        angle: chosenAngle,
        register: chosenRegister,
        referenceId: parent.referenceId,
        slot: parent.slot,
        feature: parent.feature,
        channel: parent.channel,
        shape: parent.shape,
        status: instantResult ? "answered" : "pending",
        ar: instantResult?.ar ?? null,
        en: instantResult?.en ?? null,
        note: gated.refusalNote,
        answeredAt: instantResult ? new Date() : null,
      },
    });
    return { ok: true, id: row.id };
  } catch (err: unknown) {
    // Hand the parent back — a thread that lost its next turn must not also
    // lose the answer it already had.
    await db.socialDraftRequest
      .updateMany({
        where: { id: parsed.data.parentId, status: "superseded" },
        data: { status: "answered" },
      })
      .catch(() => {});
    return internalFail(err, "Could not queue the refinement.");
  }
}

/** The window's poll. Contributor-gated like everything else on this surface. */
export async function readDraft(id: unknown): Promise<DraftReadResult> {  if (typeof id !== "string" || !id) {
    return { ok: false, error: "Invalid request id." };
  }

  try {
    const row = await db.socialDraftRequest.findUnique({
      where: { id },
      select: {
        status: true,
        ar: true,
        en: true,
        note: true,
        createdAt: true,
        mediaUrls: true,
        turn: true,
      },
    });
    if (!row) return { ok: false, error: "That draft ask no longer exists." };

    // While the ask waits, the poll carries the honesty data too: queue
    // position plus the drainer heartbeat, so the window can tell "a session
    // will get to it" from "nobody is draining" — previously indistinguishable.
    if (row.status === "pending") {
      const [ahead, beat] = await Promise.all([
        db.socialDraftRequest.count({
          where: { status: "pending", createdAt: { lt: row.createdAt } },
        }),
        db.systemHeartbeat.findUnique({ where: { key: "draft-drain" } }),
      ]);
      return {
        ok: true,
        status: row.status,
        turn: row.turn,
        pendingAhead: ahead,
        lastDrainAt: beat?.at.toISOString(),
      };
    }

    return {
      ok: true,
      status: row.status,
      turn: row.turn,
      ar: row.ar ?? undefined,
      en: row.en ?? undefined,
      note: row.note ?? undefined,
      mediaUrls: row.mediaUrls,
    };
  } catch (err: unknown) {
    return internalFail(err, "Could not read the draft.");
  }
}

// The variant's media dual-shape: the array is the truth, the legacy column
// carries the first URL for readers deployed before the array existed. Drop
// the dual-write with the column.
function variantMedia(mediaUrls: string[]): {
  mediaUrl: string | null;
  mediaUrls: string[];
} {
  return { mediaUrl: mediaUrls[0] ?? null, mediaUrls };
}

// Record a delivered post. Without this a direct publish left no trace at
// all — no piece, no variant, no stored externalId — so the post could never
// be found again, could not be retracted, and /api/social/metrics could not
// see it. The composer's most-used button was the one whose posts could not
// be counted, which is why the metrics route reported zero work while two
// Hogwarts posts sat live on the Page.
//
// Deliberately AFTER delivery and deliberately non-fatal: the post is already
// public by this point, and surfacing a database error here would invite a
// re-publish that double-posts. A lost row is recoverable; a duplicate brand
// post is not.
//
// Only recorded when at least one channel landed. A total refusal (unwired,
// copy-out, transport down) never reached a platform, the contributor sees
// the error immediately, and writing a row nothing will ever act on would
// just accumulate noise the drain and metrics both have to filter past.
/**
 * The AI-disclosure flag: true when any attached media was generated. It used
 * to be `mediaUrls.length > 0`, which labelled a real screenshot or a filmed
 * clip as AI. The media team's own uploads carry a `u` id in their storage key
 * (`media/<brand>/u…`, see uploadMedia); everything else on the shelf — the
 * Higgsfield library, seat-lane renders, studio stills — is generated, and an
 * outside URL nobody can vouch for is treated as generated too.
 */
function anyGeneratedMedia(mediaUrls: string[]): boolean {
  return mediaUrls.some((url) => !/\/media\/[a-z]+\/u[0-9a-z]+-/.test(url));
}

export async function recordPublishedPiece(
  product: string,
  text: string,
  mediaUrls: string[],
  outcomes: ChannelOutcome[],
): Promise<void> {
  // An UNKNOWN outcome is recorded too, as an inert `failed` row (the drain
  // only reads `scheduled`): it is the trace the "already sent" guard counts,
  // so pressing Send a second time cannot post the same video again.
  if (!outcomes.some((outcome) => outcome.ok || outcome.unknown)) return;
  try {
    await db.socialPiece.create({
      data: {
        brand: product,
        source: "human",
        locale: detectSocialLocale(text),
        aiGenerated: anyGeneratedMedia(mediaUrls),
        variants: {
          create: outcomes.map((outcome) => ({
            channel: outcome.channel,
            text,
            ...variantMedia(mediaUrls),
            status: outcome.ok ? ("published" as const) : ("failed" as const),
            publishedAt: outcome.ok ? new Date() : null,
            externalId: outcome.externalId,
            result: outcome.ok ? "ok" : (outcome.error ?? "failed"),
            attempts: 1,
          })),
        },
      },
    });
  } catch (err: unknown) {
    console.error(
      `[social] published ${product} → ${outcomes
        .map((o) => o.channel)
        .join(", ")} but could not record it: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

/** The networks switched on for a brand in the social loop config (kun#376); undefined keeps the brand's defaults. Never fails a schedule. */
async function configuredNetworks(product: string): Promise<string[] | undefined> {
  try {
    return enabledNetworks((await readLoopConfig("social")).config, product) ?? undefined;
  } catch (err: unknown) {
    console.error(
      `[social] loop config unread, using the brand defaults: ${err instanceof Error ? err.message : String(err)}`,
    );
    return undefined;
  }
}

// One piece, variants straight to `scheduled` — the drain delivers them.
// Shared by schedulePost (composer) and approveDraft (review queue).
export async function createScheduledPiece(
  product: string,
  text: string,
  channels: readonly string[],
  mediaUrls: string[],
  when: Date,
): Promise<number> {
  const piece = await db.socialPiece.create({
    data: {
      brand: product,
      source: "human",
      locale: detectSocialLocale(text),
      aiGenerated: anyGeneratedMedia(mediaUrls),
      variants: {
        create: channels.map((channel) => ({
          channel,
          text,
          ...variantMedia(mediaUrls),
          status: "scheduled" as const,
          scheduledFor: when,
        })),
      },
    },
    include: { variants: true },
  });
  return piece.variants.length;
}

// ——— A draft sent by an app that does not send its id (0.3.8) ———
//
// App 0.3.8 posts a reviewed draft through plain publish/schedule with the
// edited text and no draft id, so the draft stayed `answered` and could be
// sent again. The machine routes pass an actor; with one, the sent text is
// matched to an `answered` draft of the same brand and that draft is claimed
// before delivery, exactly as approve() claims it.

const normText = (s: string): string => s.replace(/\r\n?/g, "\n").trim();

const SENT_WINDOW_MS = 30 * 24 * 3600_000;

/** Starts the `result` of a variant whose send got no answer. */
export const UNKNOWN_RESULT_PREFIX = "unknown:";

export const ALREADY_SENT = "This post was already sent or scheduled.";

// The one claim, shared by approve() and the app path: `status: "answered"` in
// the WHERE is the whole concurrency guarantee.
async function claimDraft(id: string, note: string): Promise<boolean> {
  const claimed = await db.socialDraftRequest.updateMany({
    where: { id, status: "answered" },
    data: { status: "consumed", note },
  });
  return claimed.count > 0;
}

async function releaseDraft(id: string, reason: string): Promise<void> {
  await db.socialDraftRequest
    .updateMany({
      where: { id, status: "consumed" },
      data: { status: "answered", note: `approve failed: ${reason}` },
    })
    .catch(() => {});
}

async function noteDraft(id: string, note: string): Promise<void> {
  await db.socialDraftRequest
    .updateMany({ where: { id, status: "consumed" }, data: { note } })
    .catch(() => {});
}

type SentMatch =
  | { kind: "none" }
  | { kind: "claimed"; draftId: string }
  | { kind: "refused"; error: string };

/**
 * Find the draft the app sent. `ar` and `en` are compared separately (the app
 * puts exactly one of them in the composer, trimmed) after normalising line
 * endings and outer whitespace only. Oldest answered match is claimed. If
 * every match is lost to a race, or the matching draft is already consumed and
 * the same text is scheduled / published (30 days) / of unknown outcome, the
 * send is refused rather than repeated.
 */
export async function claimSentDraft(
  product: string,
  text: string,
  who: string,
  verb: "sent" | "scheduled",
): Promise<SentMatch> {
  const wanted = normText(text);
  const matches = (r: { ar: string | null; en: string | null }): boolean =>
    (r.ar !== null && normText(r.ar) === wanted) ||
    (r.en !== null && normText(r.en) === wanted);

  const answered = (
    await db.socialDraftRequest.findMany({
      where: { brand: product, status: "answered" },
      orderBy: { createdAt: "asc" },
      select: { id: true, ar: true, en: true },
    })
  ).filter(matches);
  for (const row of answered) {
    if (await claimDraft(row.id, `${verb} from the app by ${who}`)) {
      return { kind: "claimed", draftId: row.id };
    }
  }
  // Every matching draft was taken between the read and the claim: someone
  // else is sending it right now, and their variant may not exist yet.
  if (answered.length > 0) return { kind: "refused", error: ALREADY_SENT };

  const consumed = (
    await db.socialDraftRequest.findMany({
      where: { brand: product, status: "consumed" },
      orderBy: { createdAt: "desc" },
      take: 300,
      select: { id: true, ar: true, en: true },
    })
  ).filter(matches);
  if (consumed.length === 0) return { kind: "none" };

  const since = new Date(Date.now() - SENT_WINDOW_MS);
  const dup = await db.socialVariant.findFirst({
    where: {
      piece: { brand: product },
      text: { in: [...new Set([text, wanted])] },
      OR: [
        { status: { in: ["scheduled", "paused", "publishing"] } },
        { status: "published", publishedAt: { gte: since } },
        {
          status: "failed",
          result: { startsWith: UNKNOWN_RESULT_PREFIX },
          createdAt: { gte: since },
        },
      ],
    },
    select: { id: true },
  });
  return dup ? { kind: "refused", error: ALREADY_SENT } : { kind: "none" };
}

export async function publishDirect(
  input: unknown,
  actor?: SocialActor,
): Promise<PostResult> {
  const parsed = publishSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  const { product, text, channels, mediaUrls, tiktok } = parsed.data;

  let draftId: string | undefined;
  if (actor) {
    const match = await claimSentDraft(
      product,
      text,
      actor.login ?? "contributor",
      "sent",
    );
    if (match.kind === "refused") return { ok: false, error: match.error };
    if (match.kind === "claimed") draftId = match.draftId;
  }

  const result = await deliverPost({
    product,
    text,
    channels: [...channels],
    mediaUrls,
    tiktok,
  });

  await recordPublishedPiece(product, text, mediaUrls, result.results);

  if (draftId) await settleDraft(draftId, result);
  return unknownNotice(result);
}

/** The draft after a send: back to the queue on a TOTAL failure only; an unknown outcome keeps it consumed. */
async function settleDraft(draftId: string, result: PostResult): Promise<void> {
  const results = result.results ?? [];
  if (results.some((outcome) => outcome.unknown)) {
    await noteDraft(draftId, "send unknown: the video may be on the page — check it before sending again");
  } else if (!results.some((outcome) => outcome.ok)) {
    await releaseDraft(draftId, result.error ?? "unknown error");
  }
}

/** The immediate path's wording for an unknown outcome. */
function unknownNotice<T extends PostResult>(result: T): T {
  if (result.ok || !result.results?.some((o) => o.unknown)) return result;
  const said = result.error ?? "No answer from the platform";
  return {
    ...result,
    unknown: true,
    error: /check the page/.test(said)
      ? said
      : `${said} — it may have been posted, check the page before sending again.`,
  };
}

const approveMetaSchema = z.object({
  draftId: z.string().min(1, "Missing draft id."),
  // The settings choice: deliver now, or write `scheduled` variants for the
  // ~15-minute cron drain to deliver.
  mode: z.enum(["now", "schedule"]),
});

export interface ApproveResult extends PostResult {
  /** Schedule mode: how many channel variants were queued. */
  count?: number;
  /** Schedule mode: when they will publish, ISO. */
  at?: string;
}

export async function approve(
  input: unknown,
  actor: SocialActor,
): Promise<ApproveResult> {
  const who = actor.login ?? "contributor";

  const meta = approveMetaSchema.safeParse(input);
  if (!meta.success) {
    return {
      ok: false,
      error: meta.error.issues[0]?.message ?? "Invalid input.",
    };
  }
  // The publish payload (product, edited text, channels, media) validates
  // through the same schema every other write gate uses — an approved draft
  // gets no laxer a contract than a hand-typed post.
  const parsed = publishSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }
  const { product, text, channels, mediaUrls, scheduledFor, tiktok } = parsed.data;

  // Schedule-mode time errors are caught BEFORE the claim below — a typo in
  // the date must not consume the draft.
  let when: Date | null = null;
  if (meta.data.mode === "schedule") {
    if (!scheduledFor) {
      return { ok: false, error: "Pick a date and time first." };
    }
    when = new Date(scheduledFor);
    if (Number.isNaN(when.getTime())) {
      return { ok: false, error: "That date could not be read." };
    }
    if (when.getTime() < Date.now() - 60_000) {
      return { ok: false, error: "That time is in the past." };
    }
  }

  // The claim. `status: "answered"` in the WHERE is the whole concurrency
  // guarantee — two reviewers approving the same draft race on one UPDATE and
  // exactly one wins (same pattern as the drain and the approval link).
  if (!(await claimDraft(meta.data.draftId, `approved by ${who}`))) {
    return {
      ok: false,
      error: "Already handled — someone else decided this draft.",
    };
  }

  if (when) {
    try {
      // Same fan-out as the composer's schedule: the review queue is where the
      // refill's drafts are approved, so it must reach Instagram and TikTok too.
      // The publish-now branch below stays as picked: TikTok goes out only
      // through the Studio lane, never an immediate API send.
      const count = await createScheduledPiece(
        product,
        text,
        withDefaultChannels(product, channels, mediaUrls, await configuredNetworks(product)),
        mediaUrls,
        when,
      );
      return { ok: true, count, at: when.toISOString() };
    } catch (err: unknown) {
      // Nothing was published — hand the draft back so approval can be
      // retried once the write path recovers.
      const failed = internalFail<ApproveResult>(
        err,
        "Could not schedule the post.",
      );
      await releaseDraft(meta.data.draftId, failed.error ?? "unknown error");
      return failed;
    }
  }

  const result = await deliverPost({
    product,
    text,
    channels: [...channels],
    mediaUrls,
    tiktok,
  });
  await recordPublishedPiece(product, text, mediaUrls, result.results);

  // Total failure: nothing reached any platform, so the draft goes back to
  // the queue with the reason. A PARTIAL failure stays consumed — the post is
  // public somewhere, and a re-approve would double-post the channels that
  // landed (the recorded variants carry the per-channel truth). An UNKNOWN
  // outcome (a video that timed out) stays consumed too: it may be live.
  await settleDraft(meta.data.draftId, result);

  return unknownNotice(result);
}

const dismissSchema = z.object({
  draftId: z.string().min(1, "Missing draft id."),
  note: z.string().trim().max(500).optional(),
  // The failed check, as a stable id. This is the ONE signal that travels back
  // to the writing side: copy.mdx claims the pipeline's feedback loop is
  // "dismiss reasons on the review queue", and until this column existed that
  // claim was true only in intent — the reason was concatenated into `note`,
  // where nothing could group it by brand or count it over a month.
  reason: z.enum(DISMISS_REASON_IDS).optional(),
});

export async function dismiss(
  input: unknown,
  actor: SocialActor,
): Promise<{ ok: boolean; error?: string }> {
  const who = actor.login ?? "contributor";

  const parsed = dismissSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  const dismissed = await db.socialDraftRequest.updateMany({
    where: { id: parsed.data.draftId, status: "answered" },
    data: {
      status: "dismissed",
      // `note` stays the human sentence; `dismissReason` is the machine key.
      // Both, not either: the note is what the next person reads, the reason is
      // what the next drain counts.
      note: `dismissed by ${who}${parsed.data.note ? `: ${parsed.data.note}` : ""}`,
      dismissReason: parsed.data.reason,
    },
  });
  if (dismissed.count === 0) {
    return {
      ok: false,
      error: "Already handled — someone else decided this draft.",
    };
  }
  return { ok: true };
}

export interface ScheduleResult {
  ok: boolean;
  /** How many channel variants were queued. */
  count?: number;
  /** When they will publish, ISO. */
  at?: string;
  error?: string;
}

// The producer the drain has been waiting for. Writes variants straight to
// `scheduled` — no approval link, because scheduling IS the approval: a
// contributor picked the copy, the channels, and the moment.
export async function schedule(
  input: unknown,
  actor?: SocialActor,
): Promise<ScheduleResult> {
  const parsed = publishSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  const { product, text, channels, mediaUrls, scheduledFor, tiktok } = parsed.data;
  if (!scheduledFor) {
    return { ok: false, error: "Pick a date and time first." };
  }

  const when = new Date(scheduledFor);
  if (Number.isNaN(when.getTime())) {
    return { ok: false, error: "That date could not be read." };
  }
  // A minute of slack: the drain runs on a ~15 minute cadence, and a time
  // already in the past would publish on the very next run, which is not what
  // anyone picking a time means.
  if (when.getTime() < Date.now() - 60_000) {
    return { ok: false, error: "That time is in the past." };
  }

  // The app's draft leaves the queue BEFORE anything is written, like
  // approve(); a time error above never consumes it.
  let draftId: string | undefined;
  if (actor) {
    const match = await claimSentDraft(
      product,
      text,
      actor.login ?? "contributor",
      "scheduled",
    );
    if (match.kind === "refused") return { ok: false, error: match.error };
    if (match.kind === "claimed") draftId = match.draftId;
  }

  try {
    const count = await createScheduledPiece(
      product,
      text,
      withDefaultChannels(product, channels, mediaUrls, await configuredNetworks(product)),
      mediaUrls,
      when,
    );
    return { ok: true, count, at: when.toISOString() };
  } catch (err: unknown) {
    const failed = internalFail<ScheduleResult>(
      err,
      "Could not schedule the post.",
    );
    if (draftId) await releaseDraft(draftId, failed.error ?? "unknown error");
    return failed;
  }
}

export interface ReviewLink {
  channel: string;
  url: string;
}

export interface ReviewResult {
  ok: boolean;
  /** Which relay carried the draft, e.g. "hermes:slack". */
  via?: string;
  /** One signed single-use link per channel — the review artifact itself. */
  links?: ReviewLink[];
  /** True when a review relay actually carried the links somewhere. */
  delivered?: boolean;
  /** Why delivery failed, when it did. `error` stays "the stage failed". */
  deliveryError?: string;
  error?: string;
}

// The other half of the human gate. The cron already drafts → review → signed
// link; this lets a contributor push their own copy down the same path instead
// of publishing straight to a brand page — useful when someone else approves.
export async function stageReview(input: unknown): Promise<ReviewResult> {
  const parsed = publishSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  const { product, text, channels, mediaUrls, tiktok } = parsed.data;

  // One piece, one variant per selected channel. Each gets its own approval
  // link so a reviewer can take one channel and hold another — previously a
  // single token covered the whole fan-out, so it was all or nothing.
  let piece;
  try {
    piece = await db.socialPiece.create({
      data: {
        brand: product,
        source: "human",
        locale: detectSocialLocale(text),
        aiGenerated: anyGeneratedMedia(mediaUrls),
        variants: {
          create: channels.map((channel) => ({
            channel,
            text,
            ...variantMedia(mediaUrls),
            status: "pending" as const,
          })),
        },
      },
      include: { variants: true },
    });
  } catch (err: unknown) {
    return internalFail(err, "Could not stage the draft.");
  }

  let links: ReviewLink[];
  try {
    // The Host header is attacker-controlled on a direct request — an approval
    // link must never be minted onto a host we do not own. Fall back to the
    // canonical origin instead (the same one the GitHub workflows default to).
    const configured = (process.env.SOCIAL_PUBLIC_URL ?? "").trim();
    const origin = configured
      ? configured.replace(/\/$/, "")
      : "https://kun.databayt.org";
    links = piece.variants.map((variant) => {
      const token = createApprovalToken(variant.id, APPROVAL_TTL_SECONDS);
      return {
        channel: variant.channel,
        url: `${origin}/api/social/publish?token=${encodeURIComponent(token)}`,
      };
    });
  } catch (err: unknown) {
    // createApprovalToken throws when CRON_SECRET is unset — an unsigned link
    // would be a publish endpoint anyone could forge. Drop the staged rows
    // rather than leave drafts nobody can ever approve.
    await db.socialPiece.delete({ where: { id: piece.id } }).catch(() => {});
    return internalFail(err, "Could not sign the link.");
  }

  // Media listed capped at 4 URLs so ten attachments cannot push the links —
  // the part the reviewer actually needs — past a chat platform's message
  // limit. The confirm page itself lists every URL.
  const mediaLines = mediaUrls
    .slice(0, 4)
    .map((url, i) => `Media ${i + 1}/${mediaUrls.length}: ${url}`);
  if (mediaUrls.length > 4) {
    mediaLines.push(`… and ${mediaUrls.length - 4} more`);
  }

  // Each link publishes exactly one channel, exactly once.
  const sent = await sendReview(
    [
      `📝 Draft for ${product} → ${channels.join(", ")}`,
      "",
      text,
      ...(mediaLines.length ? ["", ...mediaLines] : []),
      "",
      "— staged from /social. Each link opens a one-tap confirm page — publishes once (expires in 12h):",
      ...links.map((link) => `${link.channel}: ${link.url}`),
    ].join("\n"),
    `social draft: ${product}`,
  );
  if (sent.ok) return { ok: true, via: sent.via, delivered: true, links };

  // No relay carried it — Hermes is parked, which is
  // the production norm. The stage still stands: the caller renders these links
  // and a human hands them to the approver. Deleting the rows here would make
  // approval impossible exactly when there is no chat destination. Handing the
  // links back to the stager grants nothing new — the same contributor gate
  // already offers direct publish one button over.
  return { ok: true, delivered: false, links, deliveryError: sent.error };
}

export interface AnsweredDraft {
  id: string;
  brand: string;
  brief: string;
  ar: string;
  en: string;
  mediaUrls: string[];
  requestedBy: string | null;
  /** 1-based depth in the refinement thread. Rendered as a "v{turn}" badge. */
  turn: number;
  /** What the last refinement asked for. Null on a first turn. */
  instruction: string | null;
  /** ISO — when the ask was filed. The queue orders oldest-first by this. */
  createdAt: string;
  answeredAt: string | null;
  /** The calendar slot it answers (`<brand>#NNN`), or null for an ad-hoc ask. */
  slot: string | null;
  /** Feature id the post is about, when the ask recorded one. */
  feature: string | null;
  /** ISO instant a content pack planned it for, or null. A hint only. */
  plannedFor: string | null;
}

export interface AnsweredDraftsResult {
  ok: boolean;
  drafts?: AnsweredDraft[];
  error?: string;
}

// All brands in one read: the queue is small (answered rows drain into
// consumed/dismissed), and filtering client-side means switching brand in the
// Hub never refetches.
//
// One turn per thread reaches this list without a filter for it: refining
// flips the parent to `superseded`, so only a thread's newest answer is ever
// `answered`. That is the whole reason refinement supersedes instead of
// inserting a sibling — a reviewer should see the current draft, not three
// versions of one post competing for the same slot.
export const ANSWERED_SELECT = {
  id: true,
  brand: true,
  brief: true,
  ar: true,
  en: true,
  mediaUrls: true,
  requestedBy: true,
  turn: true,
  instruction: true,
  createdAt: true,
  answeredAt: true,
  slot: true,
  feature: true,
  plannedFor: true,
} as const;

export function toAnsweredDraft(row: {
  id: string;
  brand: string;
  brief: string;
  ar: string | null;
  en: string | null;
  mediaUrls: string[];
  requestedBy: string | null;
  turn: number;
  instruction: string | null;
  createdAt: Date;
  answeredAt: Date | null;
  slot: string | null;
  feature: string | null;
  plannedFor?: Date | null;
}): AnsweredDraft {
  return {
    ...row,
    plannedFor: row.plannedFor?.toISOString() ?? null,
    ar: row.ar ?? "",
    en: row.en ?? "",
    createdAt: row.createdAt.toISOString(),
    answeredAt: row.answeredAt?.toISOString() ?? null,
  };
}

export async function listAnswered(): Promise<AnsweredDraftsResult> {  try {
    // A brand's editorial plan is loaded months ahead (balqalam: 90 answered
    // drafts at once), and oldest-first with a cap of 20 meant the plan
    // crowded every ad-hoc draft — and every other brand — out of the queue.
    // Planned drafts now join the queue when their slot falls due (overdue or
    // this week); the rest wait on the Calendar, one press from Publish.
    const dueKeys = PRODUCT_IDS.flatMap((b) => dueSlots(b).map((s) => s.key));
    const rows = await db.socialDraftRequest.findMany({
      where: {
        status: "answered",
        OR: [{ slot: null }, { slot: { in: dueKeys } }],
      },
      // Dated drafts first, soonest first; the rest keep oldest-first. The cap
      // is 120, not 40: one pack is a month of posts (30+ rows) and a brand
      // or two can arrive together, and ad-hoc asks must not fall off the end.
      orderBy: [
        { plannedFor: { sort: "asc", nulls: "last" } },
        { createdAt: "asc" },
      ],
      take: 120,
      select: ANSWERED_SELECT,
    });
    return { ok: true, drafts: rows.map(toAnsweredDraft) };
  } catch (err: unknown) {
    return internalFail(err, "Could not read the queue.");
  }
}

/**
 * The other two thirds of the publish queue.
 *
 * `listAnsweredDrafts` reads work that has not been decided yet; this reads
 * work that has — variants a human already approved, either waiting on the
 * cron drain (`scheduled`) or already on a platform (`published`). The search
 * bar's mode row spans all three, so a reviewer can answer "did that go out?"
 * without leaving the stage for the ledger on /social/measure.
 *
 * Read-only on purpose. These rows never load into the composer: a variant is
 * downstream of a SocialPiece, so re-approving one would mint a duplicate.
 */
export interface QueuedVariant {
  id: string;
  kind: "scheduled" | "published";
  brand: string;
  /** Channel id from components/root/social/config.ts. */
  channel: string;
  text: string;
  mediaUrls: string[];
  /** ISO — when it publishes (scheduled) or when it did (published). */
  when: string;
  /** A scheduled post is one card: every platform it still goes to. */
  channels?: string[];
  /** The paid boost on this post's Facebook variant, when it has one (kun#422). */
  ad?: AdMark;
  /** True when this post can take an ad: a Facebook video, waiting or live. */
  adEligible?: boolean;
}

export interface QueuedVariantsResult {
  ok: boolean;
  variants?: QueuedVariant[];
  error?: string;
}

// Scheduled rows are never cut by the published cap: each kind has its own
// query, so a long published history cannot push a waiting post out of view.
const SCHEDULED_CAP = 500;
const PUBLISHED_CAP = 40;
const FAILED_WINDOW_MS = 30 * 24 * 3600_000;

const QUEUE_SELECT = {
  id: true,
  channel: true,
  status: true,
  text: true,
  mediaUrls: true,
  scheduledFor: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  result: true,
  externalId: true,
  pieceId: true,
  piece: { select: { brand: true } },
} as const;

/** A row's result says the send got no answer: it may already be on the Page. */
function isUnknownResult(result: string | null | undefined): boolean {
  return (
    parseUnknownMark(result) !== null ||
    (result ?? "").startsWith(UNKNOWN_RESULT_PREFIX)
  );
}

/** The last error as a person reads it: the machine mark's timestamp is dropped. */
function readableError(result: string | null | undefined): string | null {
  if (!result || result === "ok") return null;
  const text =
    parseUnknownMark(result) !== null
      ? result.slice(result.indexOf(" — ") + 3)
      : result;
  return text.slice(0, 300);
}

/** The app's full queue row (`?all=1`). */
export interface QueueRow {
  id: string;
  kind: "scheduled" | "paused" | "sending" | "published" | "failed";
  brand: string;
  channel: string;
  text: string;
  mediaUrls: string[];
  when: string;
  error: string | null;
  url: string | null;
  /** True when no change is allowed: sending, published, or an unknown outcome. */
  locked: boolean;
  /** A scheduled post is one card: every platform it still goes to. */
  channels?: string[];
  /** The paid boost on this post's Facebook variant, when it has one (kun#422). */
  ad?: AdMark;
  /** True when this post can take an ad: a Facebook video, waiting or live. */
  adEligible?: boolean;
}

export interface QueueRowsResult {
  ok: boolean;
  variants?: QueueRow[];
  error?: string;
}

type QueueDbRow = {
  id: string;
  channel: string;
  status: string;
  text: string;
  mediaUrls: string[];
  scheduledFor: Date | null;
  publishedAt: Date | null;
  createdAt: Date;
  result: string | null;
  externalId: string | null;
  pieceId: string;
  piece: { brand: string };
};

/** True when `brand` is a brand in the registry (hidden ones included — they still own history). */
export function isKnownBrand(brand: unknown): boolean {
  return (
    typeof brand === "string" &&
    (PRODUCT_IDS as readonly string[]).includes(brand)
  );
}

/**
 * One card per scheduled post. Since kun#359 a post carries a variant per
 * platform, and the queue controls act on the whole post (siblings follow), so
 * the list shows the Facebook variant (else the first) with every channel.
 */
function onePerPost(rows: QueueDbRow[]): { row: QueueDbRow; channels: string[] }[] {
  const byPiece = new Map<string, { row: QueueDbRow; channels: string[] }>();
  for (const row of rows) {
    const card = byPiece.get(row.pieceId);
    if (!card) {
      byPiece.set(row.pieceId, { row, channels: [row.channel] });
      continue;
    }
    card.channels.push(row.channel);
    if (row.channel === "facebook") card.row = row;
  }
  return [...byPiece.values()];
}

async function readQueueRows(
  all: boolean,
  brand?: string,
): Promise<QueueDbRow[][]> {
  const since = new Date(Date.now() - FAILED_WINDOW_MS);
  const byBrand = brand ? { piece: { brand } } : {};
  return Promise.all([
    db.socialVariant.findMany({
      where: { status: "scheduled", ...byBrand },
      orderBy: { scheduledFor: "asc" },
      take: SCHEDULED_CAP,
      select: QUEUE_SELECT,
    }),
    db.socialVariant.findMany({
      where: { status: "published", ...byBrand },
      orderBy: { createdAt: "desc" },
      take: PUBLISHED_CAP,
      select: QUEUE_SELECT,
    }),
    ...(all
      ? [
          db.socialVariant.findMany({
            where: { status: "publishing", ...byBrand },
            orderBy: { createdAt: "asc" },
            take: 100,
            select: QUEUE_SELECT,
          }),
          db.socialVariant.findMany({
            where: { status: "failed", updatedAt: { gte: since }, ...byBrand },
            orderBy: { updatedAt: "desc" },
            take: 100,
            select: QUEUE_SELECT,
          }),
          // Paused posts stay in the app's queue (never in the public list):
          // the drain ignores them, a person resumes them.
          db.socialVariant.findMany({
            where: { status: "paused", ...byBrand },
            orderBy: { scheduledFor: "asc" },
            take: SCHEDULED_CAP,
            select: QUEUE_SELECT,
          }),
        ]
      : []),
  ]);
}

/** The ad fields of a queue card: only present when they say something, so older readers see the same rows. */
function adFields(
  row: QueueDbRow,
  marks: Map<string, AdMark>,
): { ad?: AdMark; adEligible?: boolean } {
  const ad = row.channel === "facebook" ? marks.get(row.id) : undefined;
  return {
    ...(ad ? { ad } : {}),
    ...(adEligibleVariant(row) ? { adEligible: true } : {}),
  };
}

export async function listQueued(brand?: string): Promise<QueuedVariantsResult> {
  try {
    const [scheduled, published] = await readQueueRows(false, brand);
    const cards = [
      ...onePerPost(scheduled),
      ...published.map((row) => ({ row, channels: undefined as string[] | undefined })),
    ];
    const marks = await adMarks(
      cards.filter((c) => c.row.channel === "facebook").map((c) => c.row.id),
    );
    const variants: QueuedVariant[] = cards.map(({ row, channels }) => {
      const isScheduled = row.status === "scheduled";
      return {
        ...(channels ? { channels } : {}),
        ...adFields(row, marks),
        id: row.id,
        kind: isScheduled ? ("scheduled" as const) : ("published" as const),
        brand: row.piece.brand,
        channel: row.channel,
        text: row.text,
        mediaUrls: row.mediaUrls,
        when: (isScheduled
          ? (row.scheduledFor ?? row.createdAt)
          : (row.publishedAt ?? row.createdAt)
        ).toISOString(),
      };
    });

    // Soonest-first for what has not happened, newest-first for what has —
    // both orderings answer "what is nearest to now", from opposite sides.
    variants.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "scheduled" ? -1 : 1;
      const delta = a.when.localeCompare(b.when);
      return a.kind === "scheduled" ? delta : -delta;
    });

    return { ok: true, variants };
  } catch (err: unknown) {
    return internalFail(err, "Could not read the queue.");
  }
}

/** Everything the app shows: waiting, sending, failed (30 days), and the newest published. */
export async function listQueueRows(brand?: string): Promise<QueueRowsResult> {
  try {
    const [scheduled, published, sending, failed, paused] = await readQueueRows(
      true,
      brand,
    );
    const rows: QueueRow[] = [];
    const marks = await adMarks(
      [scheduled, paused ?? [], sending, failed, published]
        .flat()
        .filter((r) => r.channel === "facebook")
        .map((r) => r.id),
    );
    const push = (
      kind: QueueRow["kind"],
      list: QueueDbRow[],
      channelsOf?: Map<string, string[]>,
    ): void => {
      for (const row of list) {
        const channels = channelsOf?.get(row.id);
        const at =
          kind === "published"
            ? (row.publishedAt ?? row.createdAt)
            : (row.scheduledFor ?? row.createdAt);
        rows.push({
          id: row.id,
          kind,
          brand: row.piece.brand,
          channel: row.channel,
          text: row.text,
          mediaUrls: row.mediaUrls,
          when: at.toISOString(),
          // A scheduled row that was tried before carries why it is retrying.
          error: kind === "failed" || kind === "scheduled" || kind === "paused" ? readableError(row.result) : null,
          url:
            kind === "published" && row.channel === "facebook" && row.externalId
              ? `https://www.facebook.com/${row.externalId}`
              : null,
          locked:
            kind === "sending" ||
            kind === "published" ||
            isUnknownResult(row.result),
          ...(channels ? { channels } : {}),
          ...adFields(row, marks),
        });
      }
    };
    const cards = onePerPost(scheduled);
    push(
      "scheduled",
      cards.map((c) => c.row),
      new Map(cards.map((c) => [c.row.id, c.channels])),
    );
    const pausedCards = onePerPost(paused ?? []);
    push(
      "paused",
      pausedCards.map((c) => c.row),
      new Map(pausedCards.map((c) => [c.row.id, c.channels])),
    );
    push("sending", sending);
    push("failed", failed);
    push("published", published);
    return { ok: true, variants: rows };
  } catch (err: unknown) {
    return internalFail(err, "Could not read the queue.");
  }
}

export interface BrandMedia {
  id: string;
  /** Human label for the tile's alt text and tooltip. */
  title: string;
  /** Public CDN URL — Graph fetches the bytes itself, so it must be reachable. */
  url: string;
  /**
   * The showroom's asset type (`reel`, `carousel`, `og`, `lifestyle`, …). The
   * composer's settings filter the library by it, so picking "Reel" as the
   * post's format stops offering hero stills. Carried from `library.json`
   * through the showroom's own reader, so there is one vocabulary rather than
   * two that drift.
   */
  type: string;
  /** Feature id the asset shows; null for a brand-wide asset. */
  feature: string | null;
}

/**
 * Media worth attaching to this brand's next post.
 *
 * The showroom already knows every generated asset and its brand; this is the
 * same data, narrowed to what a composer can actually use — a renderable URL —
 * so the publish stage can offer a few tiles inline instead of sending someone
 * to another route to copy a link back. Newest first: the asset made for the
 * campaign currently being written is almost always the one wanted.
 */
export async function listMedia(
  brand: unknown,
  feature?: unknown,
): Promise<{ ok: boolean; media?: BrandMedia[]; error?: string }> {  if (
    typeof brand !== "string" ||
    !(PRODUCT_IDS as readonly string[]).includes(brand)
  ) {
    return { ok: false, error: "Unknown product." };
  }

  const wanted =
    typeof feature === "string" && feature && feature !== "any"
      ? feature
      : null;

  try {
    // The library file plus everything the media team rendered or uploaded —
    // reading only library.json meant an upload never reached a post.
    const rendered = await listRenderedBriefs();
    const { assets } = getShowroomData(rendered.map(briefAsAsset));
    const mine = assets.filter(
      (a) => a.kind === "generated" && a.brand === brand && a.imageUrl,
    );
    // With a feature picked: assets made for it first, then brand-wide ones
    // that fit any post. Assets tagged for a DIFFERENT feature drop out — an
    // attendance screenshot is the wrong picture for an admission post.
    const toMedia = (a: (typeof mine)[number]): BrandMedia => ({
      id: a.id,
      title: a.title,
      url: a.imageUrl as string,
      type: a.type,
      feature: a.feature,
    });
    // The feature's real screens, published by shoot/record and named in its
    // SPOTLIGHT.md — proof posts need the shipped screen, never a mock.
    const screens: BrandMedia[] = wanted
      ? productMediaFor(brand, wanted)
          .slice(0, 8)
          .map((m) => ({
            id: `product:${m.id}`,
            title: m.alt.en || m.alt.ar || m.id,
            url: m.url,
            type: "product",
            feature: wanted,
          }))
      : [];
    const ranked = wanted
      ? [
          ...mine.filter((a) => a.feature === wanted).map(toMedia),
          ...screens,
          ...mine.filter((a) => a.feature === null).map(toMedia),
        ]
      : mine.map(toMedia);
    return { ok: true, media: ranked.slice(0, 24) };
  } catch (err: unknown) {
    return internalFail(err, "Could not read the library.");
  }
}

// ——— Calendar, measure, config: the machine's reads ———

export type CalendarState = "planned" | "drafted" | "queued" | "published";

export type CalendarSlot = PlanSlot & { state: CalendarState; draftId?: string };

export interface CalendarResult {
  ok: boolean;
  slots?: CalendarSlot[];
  error?: string;
}

// The calendar panel's rule: the most decided of a slot's live turns speaks
// for it — one approved turn makes the slot approved, whatever else is in
// review.
const STATE_RANK = ["consumed", "answered", "pending", "failed", "dismissed"];

// The panel's draft statuses on the contract's four-state vocabulary. A
// dismissed or failed turn leaves the slot open again, so it reads "planned".
function calendarStateOf(status: string | undefined): CalendarState {
  if (status === "consumed") return "published";
  if (status === "answered") return "drafted";
  if (status === "pending") return "queued";
  return "planned";
}

/** Pure join of a plan with its draft rows (`calendar-panel.tsx`'s derivation). */
export function joinSlots(
  plan: PlanSlot[],
  drafts: { id: string; slot: string; status: string }[],
): CalendarSlot[] {
  const best = new Map<string, { id: string; slot: string; status: string }>();
  for (const d of drafts) {
    const held = best.get(d.slot);
    if (
      !held ||
      STATE_RANK.indexOf(d.status) < STATE_RANK.indexOf(held.status)
    ) {
      best.set(d.slot, d);
    }
  }
  return plan.map((s) => {
    const d = best.get(s.key);
    const state = calendarStateOf(d?.status);
    return state === "planned" || !d
      ? { ...s, state }
      : { ...s, state, draftId: d.id };
  });
}

/** The dated plan of one brand (or every brand), each slot joined to its draft. */
export async function calendarSlots(brand?: unknown): Promise<CalendarResult> {
  if (
    brand !== undefined &&
    (typeof brand !== "string" ||
      !(PRODUCT_IDS as readonly string[]).includes(brand))
  ) {
    return { ok: false, error: "Unknown product." };
  }
  const brands = brand ? [brand as string] : [...PRODUCT_IDS];
  const plan = brands.flatMap((b) => planFor(b));
  try {
    const drafts = plan.length
      ? await db.socialDraftRequest.findMany({
          where: {
            slot: { in: plan.map((s) => s.key) },
            status: { not: "superseded" },
          },
          orderBy: { createdAt: "asc" },
          select: { id: true, slot: true, status: true },
        })
      : [];
    const slots = joinSlots(
      plan,
      drafts.map((d) => ({ id: d.id, slot: d.slot as string, status: d.status })),
    );

    // Dated drafts without a slot: drafted before approval, queued once
    // approved and scheduled, published after.
    const dated =
      (await db.socialDraftRequest.findMany({
        where: {
          brand: { in: brands },
          slot: null,
          plannedFor: { not: null },
          status: { in: ["answered", "consumed"] },
        },
        orderBy: { plannedFor: "asc" },
        select: {
          id: true,
          brand: true,
          brief: true,
          ar: true,
          en: true,
          feature: true,
          plannedFor: true,
          status: true,
        },
      })) ?? [];
    const consumed = dated.filter((d) => d.status === "consumed");
    const sent = consumed.length
      ? ((await db.socialVariant.findMany({
          where: {
            piece: { brand: { in: brands } },
            status: { in: ["scheduled", "paused", "publishing", "published"] },
            text: {
              in: consumed.flatMap((d) =>
                [d.ar, d.en].flatMap((t) => (t ? [t.trim()] : [])),
              ),
            },
          },
          select: { status: true, text: true, piece: { select: { brand: true } } },
        })) ?? [])
      : [];
    const stateOf = (d: (typeof dated)[number]): CalendarState => {
      if (d.status === "answered") return "drafted";
      const texts = [d.ar, d.en].flatMap((t) => (t ? [normText(t)] : []));
      const mine = sent.filter(
        (v) => v.piece.brand === d.brand && texts.includes(normText(v.text)),
      );
      if (mine.some((v) => v.status === "published")) return "published";
      if (mine.length > 0) return "queued";
      // Consumed but no variant carries its text (the copy was edited before
      // sending): a past planned time reads as published, a future one as queued.
      return d.plannedFor && d.plannedFor.getTime() <= Date.now()
        ? "published"
        : "queued";
    };
    const extra = datedDraftSlots(
      dated.flatMap((d) =>
        d.plannedFor ? [{ ...d, plannedFor: d.plannedFor, state: stateOf(d) }] : [],
      ),
    );
    return { ok: true, slots: [...slots, ...extra] };
  } catch (err: unknown) {
    return internalFail(err, "Could not read the calendar.");
  }
}

/** The last twenty variants, whatever their state — the Measure ledger's read. */
export function readLedger() {
  return db.socialVariant.findMany({
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      id: true,
      channel: true,
      status: true,
      text: true,
      scheduledFor: true,
      publishedAt: true,
      createdAt: true,
      piece: { select: { brand: true } },
      metrics: {
        orderBy: { fetchedAt: "desc" },
        take: 1,
        select: { reach: true, views: true },
      },
    },
  });
}

export type LedgerVariant = Awaited<ReturnType<typeof readLedger>>[number];

export interface MeasureRow {
  id: string;
  brand: string;
  channel: string;
  text: string;
  status: string;
  /** ISO — when it published, is scheduled for, or was filed. */
  when: string;
  /** "reach / views", or "—" before the first metrics read. */
  reach: string;
}

export function toMeasureRow(row: LedgerVariant): MeasureRow {
  const metric = row.metrics[0];
  return {
    id: row.id,
    brand: row.piece.brand,
    channel: row.channel,
    text: row.text,
    status: row.status,
    when: (row.publishedAt ?? row.scheduledFor ?? row.createdAt).toISOString(),
    reach: metric ? `${metric.reach} / ${metric.views}` : "—",
  };
}

export async function measureLedger(): Promise<{
  ok: boolean;
  rows?: MeasureRow[];
  error?: string;
}> {
  try {
    return { ok: true, rows: (await readLedger()).map(toMeasureRow) };
  } catch (err: unknown) {
    return internalFail(err, "Could not read the ledger.");
  }
}

export interface SocialConfigResult {
  ok: boolean;
  products: {
    id: string;
    label: { en: string; ar: string };
    /** Absolute https URLs, or null where the brand has no such artwork. */
    logo: string | null;
    avatar: string | null;
    logoInvertsOnDark: boolean;
    pageName: string | null;
  }[];
  channels: {
    id: string;
    label: { en: string; ar: string };
    wired: boolean;
    /** Products that can publish on it: the channel wired AND the brand's own destination set. */
    products: string[];
  }[];
}

/** A brand file as the app can fetch it: the registry stores site-relative paths. */
function brandAsset(path: string | undefined): string | null {
  return path ? `https://kun.databayt.org${path}` : null;
}

/** Brands and distribution channels, with what is actually wired. */
export function socialConfig(): SocialConfigResult {
  const products = PICKABLE_PRODUCTS;
  return {
    ok: true,
    products: products.map((p) => ({
      id: p.id,
      label: { en: p.label, ar: p.labelAr },
      logo: brandAsset(p.logo),
      avatar: brandAsset(p.avatar),
      logoInvertsOnDark: p.logoInvertsOnDark === true,
      pageName: p.pageName ?? null,
    })),
    channels: CHANNELS.filter((c) => c.kind === "distribution").map((c) => ({
      id: c.id,
      label: { en: c.label, ar: c.labelAr },
      wired: c.wired,
      products: products
        .filter((p) => productChannelWired(p.id, c.id, c.wired))
        .map((p) => p.id),
    })),
  };
}

// ——— The app's control of the queue: move, edit, unschedule, remove ———
//
// Nothing here ever delivers a post. Every write is conditional on the status
// (and on the unknown-outcome lock) in its WHERE, because the drain claims
// `scheduled -> publishing` on its own clock: the database arbitrates, never a
// read made earlier. A row the drain took first simply matches nothing.
//
// Attempts are never reset. A moved or edited row keeps what the drain already
// spent, so the 3-attempt ceiling still bounds the retries however often a
// person nudges it. Starting over takes a human approving again, which makes a
// new variant.

const QUEUE_CHANGED = "The queue changed. Reload it and try again.";
const MIN_LEAD_MS = 2 * 60_000;

/** Thrown inside a transaction to roll it back with a sentence for the person. */
class QueueRefusal extends Error {}

/** In a WHERE: not a row whose send got no answer (it may be on the Page). */
const NOT_UNKNOWN = {
  OR: [
    { result: null },
    { NOT: { result: { startsWith: UNKNOWN_RESULT_PREFIX } } },
  ],
};

const isoDate = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(new Date(v).getTime()), "That date could not be read.");

const queueText = z
  .string()
  .trim()
  .min(1, "Post content cannot be empty.")
  .max(4000, "Post is too long (max 4000 characters).");

const mediaUrlList = z
  .array(z.string().trim().url("A media link is not a valid URL.").max(2000))
  .max(10, "At most 10 media files per post.");

const moveItem = z
  .object({
    kind: z.enum(["scheduled", "draft"]),
    id: z.string().min(1, "Missing id."),
    // Null only for a draft that has no date yet.
    from: isoDate.nullable(),
    at: isoDate,
  })
  .refine((i) => i.kind === "draft" || i.from !== null, "A scheduled post needs its current time.");

const queueOpSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("move"),
    items: z
      .array(moveItem)
      .min(1, "Pick at least one post.")
      .max(50, "Move at most 50 posts at once.")
      .refine((items) => new Set(items.map((i) => i.id)).size === items.length, "The same post is listed twice."),
  }),
  z.object({
    op: z.literal("edit"),
    kind: z.enum(["scheduled", "draft"]),
    id: z.string().min(1, "Missing id."),
    text: queueText,
    lang: z.enum(["ar", "en"]).optional(),
    // Scheduled or paused posts only: replaces the media of the whole post.
    mediaUrls: mediaUrlList.optional(),
  }),
  z.object({ op: z.literal("pause"), id: z.string().min(1, "Missing id.") }),
  z.object({ op: z.literal("resume"), id: z.string().min(1, "Missing id.") }),
  z.object({
    op: z.literal("date"),
    id: z.string().min(1, "Missing id."),
    at: isoDate,
  }),
  z.object({ op: z.literal("unschedule"), id: z.string().min(1, "Missing id.") }),
  z.object({ op: z.literal("remove"), id: z.string().min(1, "Missing id.") }),
]);

export interface QueueChangeResult {
  ok: boolean;
  error?: string;
  /** How many rows changed. */
  count?: number;
  /** Unschedule: where the post went. */
  draft?: "returned" | "created" | "already-waiting" | "none";
}

export async function changeQueue(
  input: unknown,
  actor: SocialActor,
): Promise<QueueChangeResult> {
  const parsed = queueOpSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  const who = actor.login ?? "contributor";
  const op = parsed.data;
  try {
    switch (op.op) {
      case "move":
        return await moveQueued(op.items);
      case "edit":
        return await editQueued(op);
      case "pause":
        return await pauseQueued(op.id);
      case "resume":
        return await resumeQueued(op.id);
      case "date":
        return await redateQueued(op.id, op.at);
      case "unschedule":
        return await unscheduleQueued(op.id, who);
      case "remove":
        return await removeQueued(op.id, who);
    }
  } catch (err: unknown) {
    if (err instanceof QueueRefusal) return { ok: false, error: err.message };
    return internalFail(err, "Could not change the queue.");
  }
}

async function moveQueued(
  items: z.infer<typeof moveItem>[],
): Promise<QueueChangeResult> {
  const times = items.map((i) => new Date(i.at).getTime());
  if (times.some((t) => t < Date.now() + MIN_LEAD_MS)) {
    return { ok: false, error: "Pick a time at least 2 minutes from now." };
  }
  await db.$transaction(async (tx) => {
    const variantIds = items.filter((i) => i.kind === "scheduled").map((i) => i.id);
    const draftIds = items.filter((i) => i.kind === "draft").map((i) => i.id);
    const [variants, drafts] = await Promise.all([
      variantIds.length
        ? tx.socialVariant.findMany({
            where: { id: { in: variantIds } },
            select: { id: true, pieceId: true, piece: { select: { brand: true } } },
          })
        : [],
      draftIds.length
        ? tx.socialDraftRequest.findMany({
            where: { id: { in: draftIds } },
            select: { id: true, brand: true },
          })
        : [],
    ]);
    if (variants.length !== variantIds.length || drafts.length !== draftIds.length) {
      throw new QueueRefusal(QUEUE_CHANGED);
    }
    const brands = new Set([
      ...variants.map((v) => v.piece.brand),
      ...drafts.map((d) => d.brand),
    ]);
    if (brands.size > 1) {
      throw new QueueRefusal("Posts of different brands cannot be moved together.");
    }
    const pieceOf = new Map(variants.map((v) => [v.id, v.pieceId]));
    for (const item of items) {
      const at = new Date(item.at);
      const from = item.from === null ? null : new Date(item.from);
      // A scheduled post moves whole: every platform's variant at that time.
      const moved =
        item.kind === "scheduled"
          ? await tx.socialVariant.updateMany({
              where: {
                pieceId: pieceOf.get(item.id),
                status: "scheduled",
                scheduledFor: from,
                ...NOT_UNKNOWN,
              },
              data: { scheduledFor: at },
            })
          : // A draft only gets a planned time. Moving never approves it.
            await tx.socialDraftRequest.updateMany({
              where: { id: item.id, status: "answered", plannedFor: from },
              data: { plannedFor: at },
            });
      // One stale row undoes the whole batch: a half-moved day is worse than none.
      if (moved.count === 0) throw new QueueRefusal(QUEUE_CHANGED);
    }
  });
  return { ok: true, count: items.length };
}

async function editQueued(
  op: Extract<z.infer<typeof queueOpSchema>, { op: "edit" }>,
): Promise<QueueChangeResult> {
  if (op.kind === "scheduled") {
    const data = {
      text: op.text,
      ...(op.mediaUrls ? { mediaUrls: op.mediaUrls } : {}),
    };
    const done = await db.socialVariant.updateMany({
      where: { id: op.id, status: { in: HELD }, ...NOT_UNKNOWN },
      data,
    });
    if (done.count === 0) throw new QueueRefusal(await whyRefused(op.id));
    await followSiblings(op.id, data);
    return { ok: true, count: 1 };
  }
  if (!op.lang) return { ok: false, error: "Say which language this text is." };
  const done = await db.socialDraftRequest.updateMany({
    where: { id: op.id, status: "answered" },
    data: op.lang === "ar" ? { ar: op.text } : { en: op.text },
  });
  if (done.count === 0) throw new QueueRefusal(QUEUE_CHANGED);
  return { ok: true, count: 1 };
}

/** After a refused write: the sentence for a locked row, else "reload". Read only for the message. */
async function whyRefused(variantId: string): Promise<string> {
  const row = await db.socialVariant.findUnique({
    where: { id: variantId },
    select: { status: true, result: true },
  });
  if (row && isUnknownResult(row.result)) {
    return "This post may already be on the Page, so it cannot be changed. Check the Page first.";
  }
  if (row && (row.status === "publishing" || row.status === "published")) {
    return "This post is already going out, so it cannot be changed.";
  }
  return QUEUE_CHANGED;
}

/**
 * The other platforms of the same post follow a change made to one of them —
 * only those still waiting and not of unknown outcome; a sent one is history.
 */
async function followSiblings(
  variantId: string,
  data: {
    text?: string;
    mediaUrls?: string[];
    status?: "rejected" | "paused" | "scheduled";
    scheduledFor?: Date;
    result?: string;
  },
  tx: Pick<typeof db, "socialVariant"> = db,
  /** Which siblings follow: those in this status (default: waiting to go out). */
  from: "scheduled" | "paused" = "scheduled",
): Promise<void> {
  const row = await tx.socialVariant.findUnique({
    where: { id: variantId },
    select: { pieceId: true },
  });
  if (!row) return;
  await tx.socialVariant.updateMany({
    where: { pieceId: row.pieceId, id: { not: variantId }, status: from, ...NOT_UNKNOWN },
    data,
  });
}

/** Statuses a person may still edit or re-date: waiting for the drain, or held back. */
const HELD: ("scheduled" | "paused")[] = ["scheduled", "paused"];

/** Pause holds the whole post: the drain only reads `scheduled`, so nothing goes out. */
async function pauseQueued(id: string): Promise<QueueChangeResult> {
  const done = await db.socialVariant.updateMany({
    where: { id, status: "scheduled", ...NOT_UNKNOWN },
    data: { status: "paused" },
  });
  if (done.count === 0) throw new QueueRefusal(await whyRefused(id));
  await followSiblings(id, { status: "paused" });
  return { ok: true, count: 1 };
}

/** Resume returns a paused post to `scheduled`; a time already past moves to just ahead so it is not sent the instant it is released unseen. */
async function resumeQueued(id: string): Promise<QueueChangeResult> {
  const row = await db.socialVariant.findUnique({
    where: { id },
    select: { status: true, scheduledFor: true },
  });
  if (!row || row.status !== "paused") throw new QueueRefusal(QUEUE_CHANGED);
  const data = {
    status: "scheduled" as const,
    ...(resumeTime(row.scheduledFor, new Date())
      ? { scheduledFor: resumeTime(row.scheduledFor, new Date()) }
      : {}),
  };
  const done = await db.socialVariant.updateMany({
    where: { id, status: "paused", ...NOT_UNKNOWN },
    data,
  });
  if (done.count === 0) throw new QueueRefusal(await whyRefused(id));
  await followSiblings(id, data, db, "paused");
  return { ok: true, count: 1 };
}

/** Pure: the new time for a resumed post, or undefined to keep its own. */
export function resumeTime(scheduledFor: Date | null, now: Date): Date | undefined {
  if (scheduledFor && scheduledFor.getTime() >= now.getTime() + MIN_LEAD_MS) return undefined;
  return new Date(now.getTime() + MIN_LEAD_MS);
}

/** Change the time of one waiting or paused post; its platforms follow. */
async function redateQueued(id: string, at: string): Promise<QueueChangeResult> {
  const when = new Date(at);
  if (when.getTime() < Date.now() + MIN_LEAD_MS) {
    return { ok: false, error: "Pick a time at least 2 minutes from now." };
  }
  const row = await db.socialVariant.findUnique({ where: { id }, select: { status: true } });
  if (!row || (row.status !== "scheduled" && row.status !== "paused")) {
    throw new QueueRefusal(await whyRefused(id));
  }
  const done = await db.socialVariant.updateMany({
    where: { id, status: row.status, ...NOT_UNKNOWN },
    data: { scheduledFor: when },
  });
  if (done.count === 0) throw new QueueRefusal(await whyRefused(id));
  await followSiblings(id, { scheduledFor: when }, db, row.status);
  return { ok: true, count: 1 };
}

/** Delete: a scheduled, paused or failed post is rejected, with every sibling still held (scheduled or paused) — never a sent
 * one, never an unknown outcome. */
async function removeQueued(id: string, who: string): Promise<QueueChangeResult> {
  const data = { status: "rejected" as const, result: `removed by ${who}` };
  const done = await db.socialVariant.updateMany({
    where: { id, status: { in: ["scheduled", "paused", "failed"] }, ...NOT_UNKNOWN },
    data,
  });
  if (done.count === 0) throw new QueueRefusal(await whyRefused(id));
  await followSiblings(id, data);
  await followSiblings(id, data, db, "paused");
  // The draft it came from stays consumed: removing is a decision, not a return.
  return { ok: true, count: 1 };
}

async function unscheduleQueued(id: string, who: string): Promise<QueueChangeResult> {
  return db.$transaction(async (tx) => {
    const row = await tx.socialVariant.findUnique({
      where: { id },
      select: {
        status: true,
        channel: true,
        text: true,
        mediaUrls: true,
        scheduledFor: true,
        piece: {
          select: {
            brand: true,
            variants: { select: { id: true, status: true, result: true } },
          },
        },
      },
    });
    if (!row || (row.status !== "scheduled" && row.status !== "failed")) {
      throw new QueueRefusal(QUEUE_CHANGED);
    }
    // Conditional on the status read above and on the lock, both in the WHERE.
    const moved = await tx.socialVariant.updateMany({
      where: { id, status: row.status, ...NOT_UNKNOWN },
      data: { status: "rejected", result: `back to waiting by ${who}` },
    });
    if (moved.count === 0) throw new QueueRefusal(await whyRefused(id));
    await followSiblings(id, { status: "rejected", result: `back to waiting by ${who}` }, tx);

    // Approving sends to every channel of the post, so a draft may come back
    // only when no other channel of this piece has gone out or still will: a
    // sibling that is scheduled, sending, published or of unknown outcome
    // would get the post a second time. Then the post is just taken off.
    // Waiting siblings were just taken off with it (followSiblings); a sibling
    // still counts when it is sending, sent, or of unknown outcome.
    const elsewhere = row.piece.variants.some(
      (v) =>
        v.id !== id &&
        ((v.status === "scheduled" && isUnknownResult(v.result)) ||
          ["publishing", "published"].includes(v.status) ||
          (v.status === "failed" && isUnknownResult(v.result))),
    );
    if (elsewhere) return { ok: true, count: 1, draft: "none" as const };

    const wanted = normText(row.text);
    const matches = (r: { ar: string | null; en: string | null }): boolean =>
      (r.ar !== null && normText(r.ar) === wanted) ||
      (r.en !== null && normText(r.en) === wanted);
    const sameBrand = (status: "answered" | "consumed") =>
      tx.socialDraftRequest.findMany({
        where: { brand: row.piece.brand, status },
        orderBy: { createdAt: "desc" },
        take: 300,
        select: { id: true, ar: true, en: true },
      });

    // Already waiting with this very text (someone returned it earlier): done.
    if ((await sameBrand("answered")).some(matches)) {
      return { ok: true, count: 1, draft: "already-waiting" as const };
    }
    // Several consumed drafts can carry the same text; the newest is the one
    // this post was most likely approved from. Only one comes back.
    for (const draft of (await sameBrand("consumed")).filter(matches)) {
      const back = await tx.socialDraftRequest.updateMany({
        where: { id: draft.id, status: "consumed" },
        data: {
          status: "answered",
          plannedFor: row.scheduledFor,
          note: `back to waiting by ${who}`,
        },
      });
      if (back.count > 0) return { ok: true, count: 1, draft: "returned" as const };
    }

    // Edited since approval, or no draft matches: make a new waiting one.
    const lang = detectSocialLocale(row.text);
    await tx.socialDraftRequest.create({
      data: {
        brand: row.piece.brand,
        brief: "Back to waiting from the queue.",
        requestedBy: who,
        status: "answered",
        ...(lang === "ar" ? { ar: row.text } : { en: row.text }),
        mediaUrls: row.mediaUrls,
        plannedFor: row.scheduledFor,
        channel: row.channel,
        answeredAt: new Date(),
        note: `back to waiting by ${who}`,
      },
    });
    return { ok: true, count: 1, draft: "created" as const };
  });
}
