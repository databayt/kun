// The fan-out rule, pure: no database and no server-only imports, so the
// Worker (lib/social-core.ts) and Mac-side scripts (scripts/social-fanout.ts)
// share one rule.

import { defaultChannels } from "@/components/root/social/config";
import { splitMedia } from "@/lib/media-kind";

/**
 * The channels a scheduled piece fans out to: what was picked, plus the
 * brand's default channels it lacks. Only when Facebook was picked — a post
 * aimed elsewhere on purpose is not widened. Instagram needs media, TikTok
 * exactly one video; a default that cannot carry this media is skipped
 * rather than created to fail. `enabled` (the loop config's per-brand networks)
 * replaces the brand's default channels when given; absent, behaviour is unchanged. Text is stored raw, like every variant:
 * deliverPost shapes it per channel (socialCaption) at send time.
 */
export function withDefaultChannels(
  product: string,
  channels: readonly string[],
  mediaUrls: string[],
  enabled?: readonly string[],
): string[] {
  if (!channels.includes("facebook")) return [...channels];
  const { images, videos } = splitMedia(mediaUrls);
  const out = [...channels];
  for (const channel of enabled ?? defaultChannels(product)) {
    if (out.includes(channel)) continue;
    if (channel === "instagram" && mediaUrls.length === 0) continue;
    if (channel === "tiktok" && !(videos.length === 1 && images.length === 0)) {
      continue;
    }
    out.push(channel);
  }
  return out;
}
