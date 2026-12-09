// X API v2 client — direct egress for the `x` channel.
//
// OAuth 2.0 user token (Authorization Code + PKCE, scopes tweet.write +
// offline.access + media.write). POST https://api.x.com/2/tweets.
// Images: POST https://api.x.com/2/media/upload (multipart, media_category
// tweet_image, <=5 MB, <=4 per post), then media.media_ids on the tweet.
// Video needs the chunked upload flow, which is not built: refused by name.
//
// X rotates the refresh token on refresh — freshAccessToken saves the new one.

import { fetchImageBytes } from "@/lib/social-fetch-media";
import { freshAccessToken } from "@/lib/social-credentials";
import { splitMedia } from "@/lib/media-kind";

const API = "https://api.x.com/2";
export const X_MAX_CHARS = 280;
const URL_RE = /https?:\/\/\S+/g;

/** X counts every link as 23 characters whatever its length. */
export function tweetLength(text: string): number {
  return [...text.replace(URL_RE, "x".repeat(23))].length;
}

export interface XConfig {
  accountId: string;
  token: string;
  error?: string;
}

export async function getXConfig(product?: string): Promise<XConfig> {
  const t = await freshAccessToken(product ?? "balqalam", "x");
  if (!t.ok) return { accountId: "", token: "", error: t.error };
  return { accountId: t.accountId, token: t.accessToken };
}

async function xError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    detail?: string;
    title?: string;
    errors?: { message?: string }[];
  } | null;
  return (
    body?.detail ??
    body?.errors?.[0]?.message ??
    body?.title ??
    `X API error ${res.status}`
  );
}

export async function sendXPost({
  product,
  text,
  mediaUrls = [],
}: {
  product: string;
  text: string;
  mediaUrls?: string[];
}): Promise<{ ok: boolean; error?: string; externalId?: string }> {
  const { images, videos } = splitMedia(mediaUrls);
  if (videos.length > 0) {
    return { ok: false, error: "X video upload is not built (needs the chunked media flow) — text or up to 4 images only" };
  }
  if (images.length > 4) {
    return { ok: false, error: `X allows 4 images per post (got ${images.length})` };
  }
  const len = tweetLength(text);
  if (len > X_MAX_CHARS) {
    return { ok: false, error: `X posts are capped at ${X_MAX_CHARS} characters (got ${len})` };
  }
  const { token, error } = await getXConfig(product);
  if (!token) return { ok: false, error: error ?? `X not connected for ${product}` };

  try {
    const mediaIds: string[] = [];
    for (const url of images) {
      const img = await fetchImageBytes(url, 5 * 1024 * 1024);
      if (!img.ok) return { ok: false, error: img.error };
      const form = new FormData();
      form.set("media_category", "tweet_image");
      form.set(
        "media",
        new Blob([img.media.bytes as unknown as BlobPart], { type: img.media.contentType }),
        "image",
      );
      const up = await fetch(`${API}/media/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
        signal: AbortSignal.timeout(30000),
      });
      if (!up.ok) return { ok: false, error: await xError(up) };
      const id = ((await up.json().catch(() => null)) as { data?: { id?: string } } | null)?.data?.id;
      if (!id) return { ok: false, error: "X media upload returned no media id" };
      mediaIds.push(id);
    }

    const res = await fetch(`${API}/tweets`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        ...(mediaIds.length ? { media: { media_ids: mediaIds } } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { ok: false, error: await xError(res) };
    const body = (await res.json().catch(() => null)) as { data?: { id?: string } } | null;
    return { ok: true, externalId: body?.data?.id };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to send to X" };
  }
}
