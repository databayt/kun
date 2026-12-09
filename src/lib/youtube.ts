// YouTube Data API v3 client — direct egress for the `youtube` channel.
//
// Video only: videos.insert via the resumable upload protocol. Start a session
// (POST /upload/youtube/v3/videos?uploadType=resumable, metadata as JSON), take
// the Location header, then PUT the video bytes streamed from the media URL.
// title = first line of the copy (<=100 chars), description = the full copy.
//
// Google never reissues a refresh token on refresh; freshAccessToken keeps the
// stored one. Uploads from an unaudited API project are forced private by
// YouTube; YOUTUBE_PRIVACY (default public) is the privacy we ask for.

import { freshAccessToken } from "@/lib/social-credentials";
import { splitMedia } from "@/lib/media-kind";

const UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos";

export interface YouTubeConfig {
  accountId: string;
  token: string;
  error?: string;
}

export async function getYouTubeConfig(product?: string): Promise<YouTubeConfig> {
  const t = await freshAccessToken(product ?? "balqalam", "youtube");
  if (!t.ok) return { accountId: "", token: "", error: t.error };
  return { accountId: t.accountId, token: t.accessToken };
}

export function youtubeTitle(text: string): string {
  const first = text.split(/\r?\n/).find((l) => l.trim())?.trim() ?? "";
  return [...first].slice(0, 100).join("");
}

async function youtubeError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return body?.error?.message ?? `YouTube API error ${res.status}`;
}

export async function sendYouTubePost({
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
    return { ok: false, error: "a video is required — YouTube has no text-only or image posts" };
  }
  const title = youtubeTitle(text);
  if (!title) return { ok: false, error: "YouTube needs a title — the copy is empty" };
  const { token, error } = await getYouTubeConfig(product);
  if (!token) return { ok: false, error: error ?? `YouTube not connected for ${product}` };

  try {
    const source = await fetch(videos[0], { signal: AbortSignal.timeout(30000) });
    if (!source.ok || !source.body) {
      return { ok: false, error: `video fetch answered ${source.status}` };
    }
    const length = source.headers.get("content-length");
    const type = source.headers.get("content-type")?.split(";")[0] || "video/mp4";

    const start = await fetch(`${UPLOAD}?uploadType=resumable&part=snippet,status`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        ...(length ? { "X-Upload-Content-Length": length } : {}),
        "X-Upload-Content-Type": type,
      },
      body: JSON.stringify({
        snippet: { title, description: text.slice(0, 5000) },
        status: {
          privacyStatus: (process.env.YOUTUBE_PRIVACY ?? "").trim() || "public",
          selfDeclaredMadeForKids: false,
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!start.ok) return { ok: false, error: await youtubeError(start) };
    const session = start.headers.get("location");
    if (!session) return { ok: false, error: "YouTube returned no resumable upload URL" };

    const put = await fetch(session, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": type,
        ...(length ? { "Content-Length": length } : {}),
      },
      body: source.body,
      // Node's fetch needs this to send a stream body.
      duplex: "half",
      signal: AbortSignal.timeout(300000),
    } as RequestInit);
    if (!put.ok) return { ok: false, error: await youtubeError(put) };
    const body = (await put.json().catch(() => null)) as { id?: string } | null;
    return { ok: true, externalId: body?.id };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to send to YouTube" };
  }
}
