"use server";

import { z } from "zod";
import {
  ANSWERED_SELECT,
  createScheduledPiece,
  listAnswered,
  listMedia,
  listQueued,
  publishDirect,
  publishSchema,
  readDraft,
  recordPublishedPiece,
  refineDraft,
  requestDraft,
  schedule,
  stageReview,
  toAnsweredDraft,
  type AnsweredDraft,
  type AnsweredDraftsResult,
  type BrandMedia,
  type DraftReadResult,
  type DraftRequestResult,
  type PostResult,
  type QueuedVariantsResult,
  type ReviewResult,
  type ScheduleResult,
} from "@/lib/social-core";
import { auth } from "@/auth";
import { requireContributor } from "@/lib/auth-guard";
import { deliverPost } from "@/lib/social-publish";
import { getEgressStatus, type EgressStatus } from "@/lib/social-status";
import {
  isStorageConfigured,
  mediaUrlFor,
  presignMediaPut,
  putMedia,
} from "@/lib/s3";
import {
  dismissBrief,
  fileBrief,
  markRendered,
  recordUpload,
  type BriefRow,
} from "@/lib/social-media-brief";
import { db } from "@/lib/db";
import { ASSET_TYPES } from "@/components/root/social/showroom/taxonomy";
import { PRODUCT_IDS } from "@/components/root/social/products";
import { DISMISS_REASON_IDS } from "@/components/root/social/knobs";
import {
  conceptFor,
  mediaGapFor,
  productMediaFor,
  type Concept,
  type ProductMedia,
} from "@/lib/social-concept";
import {
  findSlot,
  type PlanSlot,
} from "@/components/root/social/plan";

export type { EgressStatus } from "@/lib/social-status";

// One action for all three transports. Three separate actions meant three
// POSTs and three `auth()` resolutions to paint one status panel; the probes
// were already parallel server-side, so only the round trips were wasted.
export async function verifyConnections(
  product?: string,
): Promise<EgressStatus> {
  const session = await auth();
  if (!session?.user) {
    const denied = {
      connected: false,
      error: "Unauthorized: Please sign in.",
    };
    return {
      hermes: denied,
      slack: denied,
      facebook: denied,
      instagram: denied,
    };
  }
  return getEgressStatus(product);
}

export type {
  AnsweredDraft,
  AnsweredDraftsResult,
  BrandMedia,
  DraftReadResult,
  DraftRequestResult,
  PostResult,
  QueuedVariant,
  QueuedVariantsResult,
  ReviewLink,
  ReviewResult,
  ScheduleResult,
} from "@/lib/social-core";

const FORBIDDEN = { ok: false as const, error: "Forbidden: contributors only." };

// The thin doors. Each body lives in @/lib/social-core, shared with the
// Machine app's /api/machine/social/* routes; what stays here is the session
// and the contributor gate.

// The agent window's ask. It does NOT call the Anthropic API: the engine's
// billing posture is subscription-only, so no API key has credits to spend
// (verified against production 2026-07-30 — see the decision record). The ask
// is queued and a Claude Code session on a human's machine answers it against
// the Max pool, then the window reads the answer back.
export async function requestSocialDraft(
  input: unknown,
): Promise<DraftRequestResult> {
  const session = await auth();
  if (!(await requireContributor())) return FORBIDDEN;
  return requestDraft(input, { login: session?.user?.email ?? undefined });
}

/** The next turn of a conversation — refining supersedes the parent, never mutates it. */
export async function refineSocialDraft(
  input: unknown,
): Promise<DraftRequestResult> {
  const session = await auth();
  if (!(await requireContributor())) return FORBIDDEN;
  return refineDraft(input, { login: session?.user?.email ?? undefined });
}

/** The window's poll. Contributor-gated like everything else on this surface. */
export async function readSocialDraft(id: unknown): Promise<DraftReadResult> {
  if (!(await requireContributor())) return FORBIDDEN;
  return readDraft(id);
}

export async function publishPostDirect(input: unknown): Promise<PostResult> {
  if (!(await requireContributor())) return FORBIDDEN;
  return publishDirect(input);
}

// Writes variants straight to `scheduled` — scheduling IS the approval.
export async function schedulePost(input: unknown): Promise<ScheduleResult> {
  if (!(await requireContributor())) return FORBIDDEN;
  return schedule(input);
}

// The other half of the human gate: signed single-use links for an approver.
export async function stageForReview(input: unknown): Promise<ReviewResult> {
  if (!(await requireContributor())) return FORBIDDEN;
  return stageReview(input);
}

// ——— The review queue ———
//
// /social/publish is a review surface, not a composer: answered draft asks
// queue up here, a contributor loads one, fine-tunes, and approves. Approval
// in the Hub IS the human gate for this lane.

export async function listAnsweredDrafts(): Promise<AnsweredDraftsResult> {
  if (!(await requireContributor())) return FORBIDDEN;
  return listAnswered();
}

/** Scheduled and published variants — read-only, never loaded into the composer. */
export async function listQueuedVariants(): Promise<QueuedVariantsResult> {
  if (!(await requireContributor())) return FORBIDDEN;
  return listQueued();
}

/** Media worth attaching to this brand's next post, newest first. */
export async function listBrandMedia(
  brand: unknown,
  feature?: unknown,
): Promise<{ ok: boolean; media?: BrandMedia[]; error?: string }> {
  if (!(await requireContributor())) return FORBIDDEN;
  return listMedia(brand, feature);
}

/**
 * One answered draft by id — the Calendar's "Publish" link, which may point at
 * a slot not yet due and so not in the queue read.
 */
export async function readAnsweredDraft(
  id: unknown,
): Promise<{ ok: boolean; draft?: AnsweredDraft; error?: string }> {
  if (!(await requireContributor())) {
    return { ok: false, error: "Forbidden: contributors only." };
  }
  if (typeof id !== "string" || !id) return { ok: false, error: "Invalid id." };
  const row = await db.socialDraftRequest.findFirst({
    where: { id, status: "answered" },
    select: ANSWERED_SELECT,
  });
  return row
    ? { ok: true, draft: toAnsweredDraft(row) }
    : { ok: false, error: "That draft is no longer waiting for review." };
}

export interface DraftReference {
  id: string;
  /** First line of the Arabic copy — enough to recognize the post by. */
  excerpt: string;
  /** consumed = it shipped. answered = it is still in review. */
  shipped: boolean;
}

/**
 * Candidates for "write it like this one".
 *
 * Approved drafts first and by recency, because a post that cleared the human
 * gate is the strongest evidence of what this brand's voice sounds like when it
 * works — which is exactly what a reference is for. Dismissed and superseded
 * copy is excluded on the same logic: a reviewer already said it was wrong, and
 * offering it as inspiration would recycle the failure.
 */
export async function listDraftReferences(
  brand: unknown,
): Promise<{ ok: boolean; references?: DraftReference[]; error?: string }> {
  if (!(await requireContributor())) {
    return { ok: false, error: "Forbidden: contributors only." };
  }
  if (
    typeof brand !== "string" ||
    !(PRODUCT_IDS as readonly string[]).includes(brand)
  ) {
    return { ok: false, error: "Unknown product." };
  }

  try {
    const rows = await db.socialDraftRequest.findMany({
      where: {
        brand,
        status: { in: ["consumed", "answered"] },
        ar: { not: null },
      },
      orderBy: { answeredAt: "desc" },
      take: 12,
      select: { id: true, ar: true, status: true },
    });
    return {
      ok: true,
      references: rows
        .map((row) => ({
          id: row.id,
          excerpt: (row.ar ?? "").split("\n")[0]!.slice(0, 80),
          shipped: row.status === "consumed",
        }))
        // Shipped first, recency preserved inside each group (sort is stable).
        // Done here rather than as an `orderBy` on status: Prisma sorts enums by
        // DECLARATION order, so the SQL version would silently re-rank the day
        // someone reorders DraftRequestStatus for an unrelated reason.
        .sort((a, b) => Number(b.shipped) - Number(a.shipped)),
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : "Could not read the references.",
    };
  }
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

export async function approveDraft(input: unknown): Promise<ApproveResult> {
  const session = await auth();
  const email = session?.user?.email ?? "contributor";
  if (!(await requireContributor())) {
    return { ok: false, error: "Forbidden: contributors only." };
  }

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
  const { product, text, channels, mediaUrls, scheduledFor } = parsed.data;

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
  const claimed = await db.socialDraftRequest.updateMany({
    where: { id: meta.data.draftId, status: "answered" },
    data: { status: "consumed", note: `approved by ${email}` },
  });
  if (claimed.count === 0) {
    return {
      ok: false,
      error: "Already handled — someone else decided this draft.",
    };
  }

  if (when) {
    try {
      const count = await createScheduledPiece(
        product,
        text,
        channels,
        mediaUrls,
        when,
      );
      return { ok: true, count, at: when.toISOString() };
    } catch (err: unknown) {
      // Nothing was published — hand the draft back so approval can be
      // retried once the write path recovers.
      const error =
        err instanceof Error ? err.message : "Could not schedule the post.";
      await db.socialDraftRequest
        .updateMany({
          where: { id: meta.data.draftId, status: "consumed" },
          data: { status: "answered", note: `approve failed: ${error}` },
        })
        .catch(() => {});
      return { ok: false, error };
    }
  }

  const result = await deliverPost({
    product,
    text,
    channels: [...channels],
    mediaUrls,
  });
  await recordPublishedPiece(product, text, mediaUrls, result.results);

  // Total failure: nothing reached any platform, so the draft goes back to
  // the queue with the reason. A PARTIAL failure stays consumed — the post is
  // public somewhere, and a re-approve would double-post the channels that
  // landed (the recorded variants carry the per-channel truth).
  if (!result.results.some((outcome) => outcome.ok)) {
    await db.socialDraftRequest
      .updateMany({
        where: { id: meta.data.draftId, status: "consumed" },
        data: {
          status: "answered",
          note: `approve failed: ${result.error ?? "unknown error"}`,
        },
      })
      .catch(() => {});
  }

  return result;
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

export async function dismissDraft(
  input: unknown,
): Promise<{ ok: boolean; error?: string }> {
  const session = await auth();
  const email = session?.user?.email ?? "contributor";
  if (!(await requireContributor())) {
    return { ok: false, error: "Forbidden: contributors only." };
  }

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
      note: `dismissed by ${email}${parsed.data.note ? `: ${parsed.data.note}` : ""}`,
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

// ── The media brief queue ───────────────────────────────────────────────────
//
// The Media stage's third lane. Higgsfield spends credits and the carousel
// engine renders HTML; this one hands a compiled prompt to a person holding a
// ChatGPT seat and takes the image back. The seat cannot be called — a consumer
// plan carries no API key — so the queue exists to make that person's work a
// list instead of an invention.

const fileBriefSchema = z.object({
  brand: z.string().trim().min(1),
  assetType: z.string().trim().min(1),
  subject: z
    .string()
    .trim()
    .min(8, "Say what the scene is — one line.")
    .max(400),
});

export async function fileMediaBrief(
  input: unknown,
): Promise<{ ok: boolean; error?: string; brief?: BriefRow }> {
  if (!(await requireContributor())) {
    return { ok: false, error: "Forbidden: contributors only." };
  }

  const parsed = fileBriefSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  try {
    const brief = await fileBrief(
      parsed.data.brand,
      parsed.data.assetType,
      parsed.data.subject,
    );
    return { ok: true, brief };
  } catch (err) {
    // compileBrief throws by design when the type belongs to another lane —
    // that message names the lane, so it is the useful thing to surface.
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : "Could not compile the brief.",
    };
  }
}

const MAX_RENDER_BYTES = 4 * 1024 * 1024;
const RENDER_TYPES = ["image/webp", "image/png", "image/jpeg"];

/**
 * FormData rather than a JSON body: the payload is an image, and a base64 hop
 * through a Server Action argument would inflate it by a third for nothing.
 */
export async function submitMediaRender(
  form: FormData,
): Promise<{ ok: boolean; error?: string; url?: string }> {
  const session = await auth();
  const email = session?.user?.email ?? "contributor";
  if (!(await requireContributor())) {
    return { ok: false, error: "Forbidden: contributors only." };
  }

  const briefId = String(form.get("briefId") ?? "").trim();
  const file = form.get("file");
  if (!briefId) return { ok: false, error: "Which brief is this for?" };
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "No image attached." };
  }
  if (!RENDER_TYPES.includes(file.type)) {
    return {
      ok: false,
      error: `Unsupported image type: ${file.type || "unknown"}.`,
    };
  }
  if (file.size > MAX_RENDER_BYTES) {
    return { ok: false, error: "Image is over 4MB even after re-encoding." };
  }
  if (!isStorageConfigured()) {
    return {
      ok: false,
      error:
        "Object storage is not configured — set AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY.",
    };
  }

  // Read the brief first: it names the brand, which is the storage prefix, and
  // its status is the guard against two people uploading against one ask.
  const brief = await db.socialMediaBrief.findUnique({
    where: { id: briefId },
    select: { id: true, brand: true, assetType: true, status: true },
  });
  if (!brief) return { ok: false, error: "No such brief." };
  if (brief.status !== "pending") {
    return {
      ok: false,
      error: "Already handled — someone else rendered this.",
    };
  }

  const ext = file.type.split("/")[1] ?? "webp";
  const bytes = new Uint8Array(await file.arrayBuffer());

  try {
    const stored = await putMedia(
      brief.brand,
      brief.id.slice(0, 12),
      `${brief.assetType}.${ext}`,
      bytes,
      file.type,
    );
    await markRendered(brief.id, stored.url, email);
    return { ok: true, url: stored.url };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Upload failed.",
    };
  }
}

export async function dismissMediaBrief(
  input: unknown,
): Promise<{ ok: boolean; error?: string }> {
  const session = await auth();
  const email = session?.user?.email ?? "contributor";
  if (!(await requireContributor())) {
    return { ok: false, error: "Forbidden: contributors only." };
  }

  const parsed = z.object({ id: z.string().trim().min(1) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid input." };

  await dismissBrief(parsed.data.id, `dismissed by ${email}`);
  return { ok: true };
}

import {
  generateStudioImageCore,
  type GenerateStudioImageInput,
  type GenerateStudioImageResult,
} from "@/lib/studio-image";

export async function generateStudioImage(
  input: GenerateStudioImageInput,
): Promise<GenerateStudioImageResult> {
  // Server Actions are public POST endpoints and do not traverse proxy.ts's
  // matcher, so the Hub's page guard never sees this call. Without the check
  // here there is none: this was the only exported action in the file missing
  // it, and the only one that can reach a paid renderer.
  if (!(await requireContributor())) {
    return { ok: false, error: "Forbidden: contributors only." };
  }

  return generateStudioImageCore(input);
}

export interface ConceptReadResult {
  ok: boolean;
  /** The calendar slot, when one was asked for and exists. */
  slot?: PlanSlot;
  /** The feature's concept note, when the brand has one for it. */
  concept?: Concept;
  /** Real product screens on the CDN for the feature, Arabic first. */
  screens?: ProductMedia[];
  /** When there are no screens: the routes to film and the shoot command. */
  gap?: { routes: string[]; command: string };
  error?: string;
}

/**
 * The Draft stage's concept card: what a writer reads before writing. Either
 * key may be absent — a slot implies its feature, a feature alone is an
 * ad-hoc post about it.
 */
export async function readConcept(input: {
  product: string;
  feature?: string;
  slot?: string;
}): Promise<ConceptReadResult> {
  if (!(await requireContributor())) {
    return { ok: false, error: "Forbidden: contributors only." };
  }
  const slot = input.slot ? findSlot(input.slot) : null;
  if (slot && !slot.key.startsWith(`${input.product}#`)) {
    return { ok: false, error: "That slot belongs to another brand." };
  }
  const feature = input.feature || slot?.feature;
  const concept = conceptFor(input.product, feature);
  const screens = productMediaFor(input.product, feature).slice(0, 8);
  const gap = screens.length ? null : mediaGapFor(input.product, feature);
  return {
    ok: true,
    ...(slot && { slot }),
    ...(concept && { concept }),
    ...(screens.length > 0 && { screens }),
    ...(gap && { gap }),
  };
}

// ── Free-standing uploads ───────────────────────────────────────────────────
//
// The media team's own lane: finished images and videos put on the shelf for
// a brand (and optionally a feature), waiting for a post — no brief first.
// Images ride the server action (≤4MB, the body limit); videos go browser →
// S3 on a presigned PUT and are recorded after the bytes land.

const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
const VIDEO_EXT: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

const uploadMetaSchema = z.object({
  product: z.enum(PRODUCT_IDS, { message: "Unknown product." }),
  feature: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/, "Unknown feature.")
    .nullable()
    .optional(),
  caption: z
    .string()
    .trim()
    .min(2, "Say in a few words what it shows.")
    .max(200, "Keep the caption under 200 characters."),
  assetType: z.enum(ASSET_TYPES).optional(),
});

function uploadId(): string {
  return `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export async function uploadMedia(
  form: FormData,
): Promise<{ ok: boolean; error?: string; url?: string }> {
  const session = await auth();
  const email = session?.user?.email ?? "contributor";
  if (!(await requireContributor())) {
    return { ok: false, error: "Forbidden: contributors only." };
  }
  const meta = uploadMetaSchema.safeParse({
    product: form.get("product"),
    feature: form.get("feature") || null,
    caption: form.get("caption"),
    assetType: form.get("assetType") || undefined,
  });
  if (!meta.success) {
    return { ok: false, error: meta.error.issues[0]?.message ?? "Invalid upload." };
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "No image attached." };
  }
  if (!RENDER_TYPES.includes(file.type)) {
    return { ok: false, error: `Unsupported image type: ${file.type || "unknown"}.` };
  }
  if (file.size > MAX_RENDER_BYTES) {
    return { ok: false, error: "Image is over 4MB — export it smaller, or as WebP." };
  }
  if (!isStorageConfigured()) {
    return { ok: false, error: "Object storage is not configured on this deployment." };
  }
  try {
    const id = uploadId();
    const ext = file.type.split("/")[1] ?? "webp";
    const stored = await putMedia(
      meta.data.product,
      id,
      `${meta.data.feature ?? "brand"}.${ext}`,
      new Uint8Array(await file.arrayBuffer()),
      file.type,
    );
    await recordUpload({
      brand: meta.data.product,
      assetType: meta.data.assetType ?? "product",
      subject: meta.data.caption,
      feature: meta.data.feature ?? null,
      kind: "image",
      url: stored.url,
      by: email,
    });
    return { ok: true, url: stored.url };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Upload failed." };
  }
}

export async function presignMediaUpload(input: {
  product: string;
  contentType: string;
  size: number;
}): Promise<{ ok: boolean; error?: string; uploadUrl?: string; key?: string }> {
  if (!(await requireContributor())) {
    return { ok: false, error: "Forbidden: contributors only." };
  }
  if (!(PRODUCT_IDS as readonly string[]).includes(input.product)) {
    return { ok: false, error: "Unknown product." };
  }
  if (!VIDEO_TYPES.includes(input.contentType)) {
    return { ok: false, error: "Videos must be MP4, WebM or MOV." };
  }
  if (!(input.size > 0) || input.size > MAX_VIDEO_BYTES) {
    return { ok: false, error: "Videos must be under 200MB." };
  }
  if (!isStorageConfigured()) {
    return { ok: false, error: "Object storage is not configured on this deployment." };
  }
  try {
    const signed = await presignMediaPut(
      input.product,
      uploadId(),
      `video.${VIDEO_EXT[input.contentType]}`,
      input.contentType,
    );
    return { ok: true, uploadUrl: signed.uploadUrl, key: signed.key };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not sign the upload." };
  }
}

/** Records a video the browser already PUT to S3 under a presigned key. */
export async function confirmMediaUpload(input: {
  product: string;
  key: string;
  feature?: string | null;
  caption: string;
}): Promise<{ ok: boolean; error?: string; url?: string }> {
  const session = await auth();
  const email = session?.user?.email ?? "contributor";
  if (!(await requireContributor())) {
    return { ok: false, error: "Forbidden: contributors only." };
  }
  const meta = uploadMetaSchema.safeParse({
    product: input.product,
    feature: input.feature || null,
    caption: input.caption,
  });
  if (!meta.success) {
    return { ok: false, error: meta.error.issues[0]?.message ?? "Invalid upload." };
  }
  // The key must be one presignMediaUpload minted for this brand — never a
  // URL the client chose.
  const url = input.key.startsWith(`media/${meta.data.product}/u`)
    ? mediaUrlFor(input.key)
    : null;
  if (!url) return { ok: false, error: "That upload key is not ours." };
  try {
    await recordUpload({
      brand: meta.data.product,
      assetType: "reel",
      subject: meta.data.caption,
      feature: meta.data.feature ?? null,
      kind: "video",
      url,
      by: email,
    });
    return { ok: true, url };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not record the upload." };
  }
}
