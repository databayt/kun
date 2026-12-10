// TikTok Content Posting API client — direct egress for the `tiktok` channel.
//
// Video only. Flow: POST creator_info/query for the privacy levels THIS account
// may use, then POST /v2/post/publish/video/init/ with source PULL_FROM_URL —
// TikTok fetches the video itself, so the URL's domain/prefix must be verified
// in the TikTok developer portal (else url_ownership_unverified).
//
// Unaudited apps can only post to private accounts / SELF_ONLY. Until
// TIKTOK_APP_AUDITED=true we ask for SELF_ONLY only; once audited we prefer
// PUBLIC_TO_EVERYONE when the creator's options include it. The chosen level is
// always one creator_info returned, or the post is refused (privacy_level_option_mismatch).
//
// TikTok rotates the refresh token on refresh — freshAccessToken saves the new one.

import { freshAccessToken } from "@/lib/social-credentials";
import { splitMedia } from "@/lib/media-kind";
import {
  buildPostInfo,
  guardTikTokOptions,
  isAudited,
  parseCreatorInfo,
  tiktokOptionsSchema,
  type TikTokCreator,
  type TikTokPostOptions,
} from "@/lib/tiktok-options";

const API = "https://open.tiktokapis.com/v2/post/publish";
const MAX_TITLE = 2200;

export interface TikTokConfig {
  accountId: string;
  token: string;
  error?: string;
}

export async function getTikTokConfig(product?: string): Promise<TikTokConfig> {
  const t = await freshAccessToken(product ?? "balqalam", "tiktok");
  if (!t.ok) return { accountId: "", token: "", error: t.error };
  return { accountId: t.accountId, token: t.accessToken };
}

export function choosePrivacy(
  options: string[],
  audited: boolean,
): string | null {
  if (audited && options.includes("PUBLIC_TO_EVERYONE")) return "PUBLIC_TO_EVERYONE";
  return options.includes("SELF_ONLY") ? "SELF_ONLY" : null;
}

interface TikTokBody<T> {
  data?: T;
  error?: { code?: string; message?: string };
}

function tiktokError(status: number, body: TikTokBody<unknown> | null): string {
  const code = body?.error?.code;
  const msg = body?.error?.message;
  if (code && code !== "ok") return msg ? `${code}: ${msg}` : code;
  return `TikTok API error ${status}`;
}

/**
 * creator_info for the brand's connected account — fetched fresh, never cached:
 * the guidelines require the options shown to be the ones TikTok offers at the
 * moment of posting. An error code (spam_risk_*, reached_active_user_cap …)
 * means the creator can't post now; its text is the reason to show.
 */
export async function fetchCreatorInfo(
  product: string,
): Promise<{ ok: true; creator: TikTokCreator } | { ok: false; error: string }> {
  const { token, error } = await getTikTokConfig(product);
  if (!token) return { ok: false, error: error ?? `TikTok not connected for ${product}` };
  try {
    const res = await fetch(`${API}/creator_info/query/`, {
      method: "POST",
      headers: authHeaders(token),
      signal: AbortSignal.timeout(10000),
    });
    const body = (await res.json().catch(() => null)) as TikTokBody<
      Record<string, unknown>
    > | null;
    if (!res.ok || (body?.error?.code && body.error.code !== "ok")) {
      return { ok: false, error: tiktokError(res.status, body) };
    }
    return { ok: true, creator: parseCreatorInfo(body?.data) };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to reach TikTok" };
  }
}

export interface TikTokPublishStatus {
  status: string;
  failReason?: string;
  postId?: string;
}

/** One poll of publish/status/fetch for a publish_id. */
export async function fetchPublishStatus(
  product: string,
  publishId: string,
): Promise<{ ok: true; status: TikTokPublishStatus } | { ok: false; error: string }> {
  const { token, error } = await getTikTokConfig(product);
  if (!token) return { ok: false, error: error ?? `TikTok not connected for ${product}` };
  try {
    const res = await fetch(`${API}/status/fetch/`, {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({ publish_id: publishId }),
      signal: AbortSignal.timeout(10000),
    });
    const body = (await res.json().catch(() => null)) as TikTokBody<{
      status?: string;
      fail_reason?: string;
      publicaly_available_post_id?: Array<string | number>;
    }> | null;
    if (!res.ok || (body?.error?.code && body.error.code !== "ok")) {
      return { ok: false, error: tiktokError(res.status, body) };
    }
    const d = body?.data;
    return {
      ok: true,
      status: {
        status: d?.status ?? "PROCESSING_DOWNLOAD",
        failReason: d?.fail_reason,
        postId: d?.publicaly_available_post_id?.[0]?.toString(),
      },
    };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to reach TikTok" };
  }
}

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json; charset=UTF-8",
  };
}

export async function sendTikTokPost({
  product,
  text,
  mediaUrls = [],
  options,
}: {
  product: string;
  text: string;
  mediaUrls?: string[];
  /**
   * The creator's own choices from the post screen. Absent only for paths with
   * no screen (an approval link, the relay): those keep the old behaviour of
   * choosing the most private level the audit state allows.
   */
  options?: TikTokPostOptions;
}): Promise<{ ok: boolean; error?: string; externalId?: string }> {
  const { images, videos } = splitMedia(mediaUrls);
  if (videos.length !== 1 || images.length > 0) {
    return {
      ok: false,
      error: "a video is required — TikTok has no text-only or image posts here",
    };
  }
  if ([...text].length > MAX_TITLE) {
    return { ok: false, error: `TikTok captions are capped at ${MAX_TITLE} characters` };
  }
  const { token, error } = await getTikTokConfig(product);
  if (!token) return { ok: false, error: error ?? `TikTok not connected for ${product}` };

  const headers = authHeaders(token);
  let chosen: TikTokPostOptions | undefined;
  if (options) {
    const parsed = tiktokOptionsSchema.safeParse(options);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid TikTok options." };
    }
    chosen = parsed.data;
    // Refused up front, before any request: an unaudited app can only post
    // SELF_ONLY, and we will not quietly turn the creator's pick into that.
    const early = guardTikTokOptions(chosen, { audited: isAudited(process.env.TIKTOK_APP_AUDITED) });
    if (early) return { ok: false, error: early };
  }
  try {
    const info = await fetch(`${API}/creator_info/query/`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(10000),
    });
    const infoBody = (await info.json().catch(() => null)) as TikTokBody<
      Record<string, unknown>
    > | null;
    if (!info.ok || (infoBody?.error?.code && infoBody.error.code !== "ok")) {
      return { ok: false, error: tiktokError(info.status, infoBody) };
    }
    const audited = isAudited(process.env.TIKTOK_APP_AUDITED);
    const creator = parseCreatorInfo(infoBody?.data);
    let postInfo: ReturnType<typeof buildPostInfo> | { title: string; privacy_level: string };
    if (chosen) {
      const refusal = guardTikTokOptions(chosen, { audited, allowed: creator.privacyOptions });
      if (refusal) return { ok: false, error: refusal };
      postInfo = buildPostInfo(text, chosen, creator);
    } else {
      const fallback = choosePrivacy(creator.privacyOptions, audited);
      if (!fallback) {
        return { ok: false, error: "TikTok creator_info offered no usable privacy level" };
      }
      postInfo = { title: text, privacy_level: fallback };
    }
    const privacy = postInfo.privacy_level;

    const res = await fetch(`${API}/video/init/`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        post_info: postInfo,
        source_info: { source: "PULL_FROM_URL", video_url: videos[0] },
      }),
      signal: AbortSignal.timeout(20000),
    });
    const body = (await res.json().catch(() => null)) as TikTokBody<{
      publish_id?: string;
    }> | null;
    if (!res.ok || (body?.error?.code && body.error.code !== "ok")) {
      return { ok: false, error: tiktokError(res.status, body) };
    }
    if (privacy !== "PUBLIC_TO_EVERYONE") {
      console.warn(`[tiktok] ${product}: posted with privacy ${privacy} (app not audited)`);
    }
    return { ok: true, externalId: body?.data?.publish_id };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to send to TikTok" };
  }
}
