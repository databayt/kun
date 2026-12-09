// LinkedIn Posts API client — direct egress for the `linkedin` channel.
//
// Posts as an ORGANIZATION (company or showcase page): author is
// urn:li:organization:<id>, the id being the credential's accountId. Needs the
// w_organization_social scope and a token from a member who administers the page.
// Text, or text + ONE image (Images API initializeUpload, then PUT the bytes).
// Video, documents and multi-image are not built; they are refused by name.
//
// Credentials: SocialCredential (brand, "linkedin"), connected at
// /api/social/connect/linkedin?brand=<id>. Access tokens last ~60 days; without
// a programmatic refresh token (partner-only) the canary warns before expiry.

import { fetchImageBytes } from "@/lib/social-fetch-media";
import { freshAccessToken } from "@/lib/social-credentials";
import { splitMedia } from "@/lib/media-kind";

// Versioned APIs sunset ~12 months after release; override without a deploy.
function version(): string {
  return (process.env.LINKEDIN_API_VERSION ?? "").trim() || "202611";
}

const API = "https://api.linkedin.com/rest";
const MAX_COMMENTARY = 3000;

export interface LinkedInConfig {
  accountId: string;
  token: string;
  /** Why the lane is not usable — absent when it is. */
  error?: string;
}

export async function getLinkedInConfig(
  product?: string,
): Promise<LinkedInConfig> {
  const t = await freshAccessToken(product ?? "balqalam", "linkedin");
  if (!t.ok) return { accountId: "", token: "", error: t.error };
  return { accountId: t.accountId, token: t.accessToken };
}

/** The "little" text format reserves these; unescaped they truncate or mutate a post. */
export function escapeCommentary(text: string): string {
  return text.replace(/[\\|{}@[\]()<>*_~]/g, (c) => `\\${c}`);
}

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "LinkedIn-Version": version(),
    "X-Restli-Protocol-Version": "2.0.0",
  };
}

async function linkedinError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    message?: string;
  } | null;
  return body?.message ?? `LinkedIn API error ${res.status}`;
}

export async function sendLinkedInPost({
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
    return { ok: false, error: "LinkedIn video posts are not built — text or one image only" };
  }
  if (images.length > 1) {
    return { ok: false, error: "LinkedIn multi-image posts are not built — one image only" };
  }
  if (text.length > MAX_COMMENTARY) {
    return { ok: false, error: `LinkedIn commentary is capped at ${MAX_COMMENTARY} characters (got ${text.length})` };
  }
  const { accountId, token, error } = await getLinkedInConfig(product);
  if (!token || !accountId) {
    return { ok: false, error: error ?? `LinkedIn organization id missing for ${product} — reconnect with ?account=<org id>` };
  }
  const author = `urn:li:organization:${accountId}`;

  try {
    let imageUrn: string | undefined;
    if (images[0]) {
      const img = await fetchImageBytes(images[0], 8 * 1024 * 1024);
      if (!img.ok) return { ok: false, error: img.error };
      const init = await fetch(`${API}/images?action=initializeUpload`, {
        method: "POST",
        headers: { ...headers(token), "Content-Type": "application/json" },
        body: JSON.stringify({ initializeUploadRequest: { owner: author } }),
        signal: AbortSignal.timeout(15000),
      });
      if (!init.ok) return { ok: false, error: await linkedinError(init) };
      const slot = (await init.json().catch(() => null)) as {
        value?: { uploadUrl?: string; image?: string };
      } | null;
      const uploadUrl = slot?.value?.uploadUrl;
      imageUrn = slot?.value?.image;
      if (!uploadUrl || !imageUrn) {
        return { ok: false, error: "LinkedIn initializeUpload returned no upload URL" };
      }
      const put = await fetch(uploadUrl, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": img.media.contentType },
        body: img.media.bytes as unknown as BodyInit,
        signal: AbortSignal.timeout(30000),
      });
      if (!put.ok) return { ok: false, error: `LinkedIn image upload failed (${put.status})` };
    }

    const res = await fetch(`${API}/posts`, {
      method: "POST",
      headers: { ...headers(token), "Content-Type": "application/json" },
      body: JSON.stringify({
        author,
        commentary: escapeCommentary(text),
        visibility: "PUBLIC",
        distribution: {
          feedDistribution: "MAIN_FEED",
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        ...(imageUrn ? { content: { media: { id: imageUrn } } } : {}),
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { ok: false, error: await linkedinError(res) };
    // 201 with the post URN in x-restli-id.
    return { ok: true, externalId: res.headers.get("x-restli-id") ?? undefined };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to send to LinkedIn" };
  }
}
