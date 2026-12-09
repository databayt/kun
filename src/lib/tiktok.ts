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

export async function sendTikTokPost({
  product,
  text,
  mediaUrls = [],
}: {
  product: string;
  text: string;
  mediaUrls?: string[];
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

  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json; charset=UTF-8",
  };
  try {
    const info = await fetch(`${API}/creator_info/query/`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(10000),
    });
    const infoBody = (await info.json().catch(() => null)) as TikTokBody<{
      privacy_level_options?: string[];
    }> | null;
    if (!info.ok || (infoBody?.error?.code && infoBody.error.code !== "ok")) {
      return { ok: false, error: tiktokError(info.status, infoBody) };
    }
    const audited = (process.env.TIKTOK_APP_AUDITED ?? "").trim() === "true";
    const privacy = choosePrivacy(infoBody?.data?.privacy_level_options ?? [], audited);
    if (!privacy) {
      return { ok: false, error: "TikTok creator_info offered no usable privacy level" };
    }

    const res = await fetch(`${API}/video/init/`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        post_info: { title: text, privacy_level: privacy },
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
