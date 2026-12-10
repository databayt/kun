// What a person chooses on the "Post to TikTok" screen, as data.
//
// TikTok's Content Sharing Guidelines make the creator — not the integration —
// the one who decides privacy, comment/duet/stitch and the commercial-content
// disclosure, and they require the options on screen to come from a fresh
// creator_info/query. This file is the pure half of that: the shapes, the
// mapping of creator_info into a creator, the rules that make a combination
// postable, and the post_info body. No server imports, so the client panel, the
// route handlers and the adapter all read the same rules.
//
// https://developers.tiktok.com/doc/content-sharing-guidelines

import { z } from "zod";

export const TIKTOK_PRIVACY_LEVELS = [
  "PUBLIC_TO_EVERYONE",
  "MUTUAL_FOLLOW_FRIENDS",
  "FOLLOWER_OF_CREATOR",
  "SELF_ONLY",
] as const;
export type TikTokPrivacy = (typeof TIKTOK_PRIVACY_LEVELS)[number];

/** The creator as creator_info/query describes them — what the panel renders. */
export interface TikTokCreator {
  nickname: string;
  username: string;
  avatarUrl: string | null;
  /** Exactly what TikTok returned. The dropdown is built from this and nothing else. */
  privacyOptions: string[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  /** 0 when TikTok did not say — treated as "no known limit". */
  maxVideoSeconds: number;
}

/** creator_info `data` -> creator. Tolerant of missing fields: absent means "not disabled". */
export function parseCreatorInfo(data: unknown): TikTokCreator {
  const d = (data ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    nickname: str(d.creator_nickname),
    username: str(d.creator_username),
    avatarUrl: str(d.creator_avatar_url) || null,
    privacyOptions: Array.isArray(d.privacy_level_options)
      ? d.privacy_level_options.filter((o): o is string => typeof o === "string")
      : [],
    commentDisabled: d.comment_disabled === true,
    duetDisabled: d.duet_disabled === true,
    stitchDisabled: d.stitch_disabled === true,
    maxVideoSeconds:
      typeof d.max_video_post_duration_sec === "number"
        ? d.max_video_post_duration_sec
        : 0,
  };
}

/** What reaches the server: the creator's own choices, one field per post_info field. */
export const tiktokOptionsSchema = z
  .object({
    privacy_level: z.enum(TIKTOK_PRIVACY_LEVELS),
    disable_comment: z.boolean(),
    disable_duet: z.boolean(),
    disable_stitch: z.boolean(),
    /** "Branded content" — a paid partnership with a third party. */
    brand_content_toggle: z.boolean(),
    /** "Your brand" — promoting the creator's own business. */
    brand_organic_toggle: z.boolean(),
  })
  .refine(
    (o) => !(o.brand_content_toggle && o.privacy_level === "SELF_ONLY"),
    "Branded content visibility can't be private.",
  );
export type TikTokPostOptions = z.infer<typeof tiktokOptionsSchema>;

export function isAudited(env: string | undefined): boolean {
  return (env ?? "").trim() === "true";
}

/**
 * Is this the creator's own, postable choice? Returns the refusal or null.
 *
 * Not silently corrected: a level the creator did not pick is never sent in
 * place of the one they did.
 */
export function guardTikTokOptions(
  options: TikTokPostOptions,
  ctx: { audited: boolean; allowed?: string[] },
): string | null {
  if (options.brand_content_toggle && options.privacy_level === "SELF_ONLY") {
    return "Branded content visibility can't be private.";
  }
  if (ctx.allowed && !ctx.allowed.includes(options.privacy_level)) {
    return `TikTok does not offer "${options.privacy_level}" for this account right now.`;
  }
  if (!ctx.audited && options.privacy_level !== "SELF_ONLY") {
    return "This TikTok app is not audited yet, so posts can only be private (SELF_ONLY). Choose \"Only me\" or wait for the audit.";
  }
  return null;
}

/**
 * The post_info body. A toggle TikTok reports as disabled for the account is
 * forced to "disabled" rather than trusted from the client.
 */
export function buildPostInfo(
  title: string,
  options: TikTokPostOptions,
  creator?: Pick<TikTokCreator, "commentDisabled" | "duetDisabled" | "stitchDisabled">,
) {
  return {
    title,
    privacy_level: options.privacy_level,
    disable_comment: options.disable_comment || Boolean(creator?.commentDisabled),
    disable_duet: options.disable_duet || Boolean(creator?.duetDisabled),
    disable_stitch: options.disable_stitch || Boolean(creator?.stitchDisabled),
    brand_content_toggle: options.brand_content_toggle,
    brand_organic_toggle: options.brand_organic_toggle,
  };
}

/** The panel's state. `privacy: null` is "nothing chosen" — there is no default. */
export interface TikTokForm {
  privacy: string | null;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  disclose: boolean;
  yourBrand: boolean;
  brandedContent: boolean;
}

export const EMPTY_TIKTOK_FORM: TikTokForm = {
  privacy: null,
  allowComment: false,
  allowDuet: false,
  allowStitch: false,
  disclose: false,
  yourBrand: false,
  brandedContent: false,
};

export type TikTokProblem =
  | "no-creator"
  | "privacy"
  | "disclose"
  | "duration"
  | "title-too-long";

/** Why Post is off, as a stable id the panel turns into words; null when it can go. */
export function tiktokProblem(
  form: TikTokForm,
  creator: TikTokCreator | null,
  videoSeconds: number | null,
): TikTokProblem | null {
  if (!creator) return "no-creator";
  if (!form.privacy || !creator.privacyOptions.includes(form.privacy)) {
    return "privacy";
  }
  if (form.disclose && !form.yourBrand && !form.brandedContent) {
    return "disclose";
  }
  if (
    creator.maxVideoSeconds > 0 &&
    videoSeconds !== null &&
    videoSeconds > creator.maxVideoSeconds
  ) {
    return "duration";
  }
  return null;
}

/** The form as server options, or null while it is not postable. */
export function toTikTokOptions(form: TikTokForm): TikTokPostOptions | null {
  if (!form.privacy) return null;
  const parsed = tiktokOptionsSchema.safeParse({
    privacy_level: form.privacy,
    disable_comment: !form.allowComment,
    disable_duet: !form.allowDuet,
    disable_stitch: !form.allowStitch,
    brand_content_toggle: form.disclose && form.brandedContent,
    brand_organic_toggle: form.disclose && form.yourBrand,
  });
  return parsed.success ? parsed.data : null;
}

/** Statuses publish/status/fetch returns. */
export const TIKTOK_DONE = "PUBLISH_COMPLETE";
export const TIKTOK_FAILED = "FAILED";
export function tiktokStatusIsFinal(status: string): boolean {
  return status === TIKTOK_DONE || status === TIKTOK_FAILED;
}
