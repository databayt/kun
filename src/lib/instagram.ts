// Instagram Graph API client — direct egress for the `instagram` channel.
//
// Publishing to an Instagram professional account is a container flow on the
// LINKED Facebook Page's token: create a media container from public URLs,
// wait until it is FINISHED, then publish it. Same doctrine as every relay:
// this layer only delivers approved copy — Claude writes it, a human approves.
//
// Three shapes, one exported sender (sendInstagramPost):
//   one image            → image container → media_publish
//   2–10 media           → one child container each (is_carousel_item) → a
//                          CAROUSEL parent that lists them → media_publish
//   one video (mp4/mov)  → REELS container → poll status_code → media_publish
// Reference: developers.facebook.com/docs/instagram-platform/content-publishing
//
// Media-first by platform contract: there is no text-only edge. deliverPost
// refuses an Instagram post without media before anything is sent.
//
// Images must be JPEG — Graph rejects PNG/WebP. The Worker has no image
// encoder (no sharp), so nothing is converted here: the CDN must serve a
// .jpg copy, and a rejected image surfaces Graph's own message as the error.
//
// Setup (one-time, per brand — see /docs/social/channels/instagram):
//   1. Link the brand's IG professional account to its Facebook Page.
//   2. Re-mint the Page token WITH instagram_basic + instagram_content_publish
//      (Graph Explorer, app "Gabriel"). Whether Standard Access
//      suffices is the open hypothesis this lane is gated on — the read scopes
//      needed no App Review (proven 2026-07-27), publish may behave the same.
//   3. GET /{page-id}?fields=instagram_business_account → the IG user id, into
//      INSTAGRAM_USER_ID_<PRODUCT>. The token stays the shared per-brand
//      FACEBOOK_PAGE_ACCESS_TOKEN_<PRODUCT> — one token per brand, both
//      channels ride it.

import { getFacebookConfig } from "@/lib/facebook";
import { mediaKind, splitMedia } from "@/lib/media-kind";

// Matches lib/facebook.ts — app 874547138717755's floor, served silently for
// anything aimed lower, so the pin states truth rather than choosing behavior.
const GRAPH_VERSION = "v25.0";

// .trim() guards against the stray trailing \n Vercel env vars can carry.
function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

export interface InstagramConfig {
  igUserId: string;
  token: string;
}

export async function getInstagramConfig(
  product?: string,
): Promise<InstagramConfig> {
  const id = (product ?? "hogwarts").toUpperCase();
  const { token } = await getFacebookConfig(product);
  return { igUserId: env(`INSTAGRAM_USER_ID_${id}`), token };
}

function notConfigured(product?: string): string {
  const id = (product ?? "hogwarts").toUpperCase();
  return `INSTAGRAM_USER_ID_${id} not set (and the Page token must carry instagram_content_publish) — see /docs/social/channels/instagram`;
}

// Graph errors look like { error: { message: "..." } } — surface the message,
// never the request URL (it carries the access token as a query param).
async function instagramError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return body?.error?.message ?? `Instagram Graph API error ${res.status}`;
}

export async function checkInstagramHealth(product?: string): Promise<{
  ok: boolean;
  username?: string;
  error?: string;
}> {
  const { igUserId, token } = await getInstagramConfig(product);
  if (!igUserId || !token) {
    return { ok: false, error: notConfigured(product) };
  }
  try {
    // The @username is the proof the id resolves to the right account — the
    // same crossed-token guard the Facebook row gets from the Page name.
    const url = new URL(
      `https://graph.facebook.com/${GRAPH_VERSION}/${igUserId}`,
    );
    url.searchParams.set("fields", "username");
    url.searchParams.set("access_token", token);
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) {
      return { ok: false, error: await instagramError(res) };
    }
    const data = (await res.json().catch(() => null)) as {
      username?: string;
    } | null;
    return { ok: true, username: data?.username };
  } catch (err: unknown) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Failed to reach the Instagram Graph API",
    };
  }
}

const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;

// Graph's own limit is 20 now; 10 is the house cap for every platform.
const MAX_CAROUSEL = 10;
// The drain runs inside one cron invocation, so the whole processing wait is
// bounded well under it. Graph advises ~once a minute for 5 min; a 4 s tick
// finishes small images fast and a reel almost always lands inside 150 s.
const POLL_INTERVAL_MS = 4000;
const POLL_CAP_MS = 150_000;

export interface InstagramResult {
  ok: boolean;
  error?: string;
  externalId?: string;
  /** media_publish was CALLED. False means nothing can be live: a retry is safe. */
  published?: boolean;
  /**
   * media_publish was called and got no answer (timeout, dropped connection):
   * the post may be live. The drain must not resend it.
   */
  unknown?: boolean;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

// POST a JSON body to a Graph edge. The token rides in the body, never the URL.
function post(
  edge: string,
  body: Record<string, unknown>,
  token: string,
  timeoutMs: number,
): Promise<Response> {
  return fetch(`${GRAPH}/${edge}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, access_token: token }),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function createContainer(
  igUserId: string,
  body: Record<string, unknown>,
  token: string,
): Promise<{ id: string } | { error: string }> {
  // Graph downloads the media server-side before it answers, hence the long cap.
  const res = await post(`${igUserId}/media`, body, token, 25000);
  if (!res.ok) return { error: await instagramError(res) };
  const created = (await res.json().catch(() => null)) as {
    id?: string;
  } | null;
  return created?.id
    ? { id: created.id }
    : { error: "Instagram returned no container id" };
}

type Waited = { ok: true } | { ok: false; error: string };

// Poll GET /{container-id}?fields=status_code,status until FINISHED. ERROR and
// EXPIRED are final; `status` carries Graph's human reason. `deadline` is an
// absolute time so a carousel's children share one budget instead of each
// getting a fresh 150 s.
async function waitFinished(
  id: string,
  token: string,
  deadline: number,
): Promise<Waited> {
  for (;;) {
    const url = new URL(`${GRAPH}/${id}`);
    url.searchParams.set("fields", "status_code,status");
    url.searchParams.set("access_token", token);
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { ok: false, error: await instagramError(res) };
    const data = (await res.json().catch(() => null)) as {
      status_code?: string;
      status?: string;
    } | null;
    const code = data?.status_code;
    if (code === "FINISHED") return { ok: true };
    if (code === "ERROR" || code === "EXPIRED") {
      return {
        ok: false,
        error: `Instagram container ${code}${data?.status ? `: ${data.status}` : ""}`,
      };
    }
    // IN_PROGRESS (or a PUBLISHED we did not expect): keep waiting.
    if (Date.now() + POLL_INTERVAL_MS > deadline) {
      return {
        ok: false,
        error: `Instagram container still processing after ${Math.round(POLL_CAP_MS / 1000)}s`,
      };
    }
    await sleep(POLL_INTERVAL_MS);
  }
}

// The only call that can make a post live — kept apart so `published` and
// `unknown` are decided in exactly one place.
async function publishContainer(
  igUserId: string,
  creationId: string,
  token: string,
): Promise<InstagramResult> {
  try {
    const publish = await post(
      `${igUserId}/media_publish`,
      { creation_id: creationId },
      token,
      15000,
    );
    if (!publish.ok) {
      // An explicit Graph refusal: it answered, so nothing went live.
      return {
        ok: false,
        error: await instagramError(publish),
        published: true,
      };
    }
    // Keep the media id — without it the post cannot be found again, so it
    // cannot be retracted or have metrics attached later.
    const body = (await publish.json().catch(() => null)) as {
      id?: string;
    } | null;
    return { ok: true, externalId: body?.id, published: true };
  } catch (err: unknown) {
    // No answer: the post may be live. Never a plain failure to retry.
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to send to Instagram",
      published: true,
      unknown: true,
    };
  }
}

// `mediaUrls` must be PUBLICLY reachable — Graph fetches them itself during
// container creation. Caption cap is 2200; the platform rejects longer and the
// error flows back as this channel's outcome rather than being pre-truncated
// into silent edits. Nothing is live until media_publish, so every failure
// before it returns `published: false` and is safe to retry.
export async function sendInstagramPost(
  text: string,
  product?: string,
  mediaUrls: string[] = [],
): Promise<InstagramResult> {
  const { igUserId, token } = await getInstagramConfig(product);
  if (!igUserId || !token) {
    return { ok: false, error: notConfigured(product) };
  }
  // Graph's docs say JPEG; our slides are PNG. A CDN PNG uploaded by the pack
  // has a same-name .jpg (scripts/social-pack.mjs), and that is what we send.
  // A PNG without one goes as it is: the 2026-12-11 probe saw Graph accept PNG.
  mediaUrls = await Promise.all(mediaUrls.map(jpegIfPresent));
  if (mediaUrls.length === 0) {
    // deliverPost refuses earlier and by name; this guard is for any future
    // caller that reaches the client directly.
    return {
      ok: false,
      error: "media is required — Instagram has no text-only posts",
    };
  }
  if (mediaUrls.length > MAX_CAROUSEL) {
    return {
      ok: false,
      error: `Instagram carousels take at most ${MAX_CAROUSEL} items — got ${mediaUrls.length}`,
    };
  }
  const { videos } = splitMedia(mediaUrls);
  if (videos.length > 0 && mediaUrls.length === 1 && !isReelUrl(videos[0])) {
    // webm/m4v are videos to us but not to Graph (MOV/MP4 only).
    return { ok: false, error: "Instagram reels must be mp4 or mov" };
  }

  try {
    const deadline = Date.now() + POLL_CAP_MS;
    let creationId: string;

    if (mediaUrls.length === 1 && videos.length === 1) {
      // Reel: video processing is asynchronous, so the container is polled.
      const reel = await createContainer(
        igUserId,
        {
          media_type: "REELS",
          video_url: videos[0],
          caption: text,
          share_to_feed: true,
        },
        token,
      );
      if ("error" in reel) return { ok: false, error: reel.error, published: false };
      const ready = await waitFinished(reel.id, token, deadline);
      if (!ready.ok) return { ok: false, error: ready.error, published: false };
      creationId = reel.id;
    } else if (mediaUrls.length === 1) {
      const image = await createContainer(
        igUserId,
        { image_url: mediaUrls[0], caption: text },
        token,
      );
      if ("error" in image) return { ok: false, error: image.error, published: false };
      // Image containers are normally ready at once, but Graph can still say
      // IN_PROGRESS; the poll costs one request in the common case.
      const ready = await waitFinished(image.id, token, deadline);
      if (!ready.ok) return { ok: false, error: ready.error, published: false };
      creationId = image.id;
    } else {
      // Carousel. Children carry no caption (Graph: "not supported on images
      // or videos in carousels") — it goes on the parent. Reels cannot be
      // children, so a video child is a plain VIDEO.
      const children = await Promise.all(
        mediaUrls.map((url) =>
          createContainer(
            igUserId,
            mediaKind(url) === "video"
              ? { media_type: "VIDEO", video_url: url, is_carousel_item: true }
              : { image_url: url, is_carousel_item: true },
            token,
          ),
        ),
      );
      const failed = children.find((c) => "error" in c);
      if (failed && "error" in failed) {
        return { ok: false, error: failed.error, published: false };
      }
      const ids = children.map((c) => ("id" in c ? c.id : ""));
      const waited = await Promise.all(
        ids.map((id) => waitFinished(id, token, deadline)),
      );
      const bad = waited.find((w) => !w.ok);
      if (bad && !bad.ok) return { ok: false, error: bad.error, published: false };

      const parent = await createContainer(
        igUserId,
        { media_type: "CAROUSEL", children: ids.join(","), caption: text },
        token,
      );
      if ("error" in parent) return { ok: false, error: parent.error, published: false };
      const ready = await waitFinished(parent.id, token, deadline);
      if (!ready.ok) return { ok: false, error: ready.error, published: false };
      creationId = parent.id;
    }

    return await publishContainer(igUserId, creationId, token);
  } catch (err: unknown) {
    // Only reachable before media_publish (publishContainer catches its own).
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to send to Instagram",
      published: false,
    };
  }
}

function isReelUrl(url: string): boolean {
  const path = url.split(/[?#]/, 1)[0] ?? "";
  return /\.(mp4|mov)$/i.test(path);
}

/** A PNG on cdn.databayt.org → its .jpg sibling; anything else unchanged. */
export function instagramImageUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname === "cdn.databayt.org" && /\.png$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\.png$/i, ".jpg");
      return u.toString();
    }
  } catch {
    // not a URL: leave it for Graph to refuse by name
  }
  return url;
}

/** The .jpg sibling when the CDN serves it, else the URL unchanged. */
async function jpegIfPresent(url: string): Promise<string> {
  const jpeg = instagramImageUrl(url);
  if (jpeg === url) return url;
  try {
    const res = await fetch(jpeg, { method: "HEAD", signal: AbortSignal.timeout(5000) });
    return res.ok ? jpeg : url;
  } catch {
    return url;
  }
}
