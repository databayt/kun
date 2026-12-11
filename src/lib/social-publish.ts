// Egress fan-out — one place that turns (product, channels, text) into actual
// posts. Shared by the contributor-gated Server Action (actions/post-social.ts),
// the token-gated approval route (api/social/publish), and the inbound Hermes
// relay (api/social/relay), so every route takes exactly the same transport path
// and the same per-product token resolution.
//
// Doctrine: this layer only delivers approved copy. It never writes copy.

import {
  CHANNELS,
  type ChannelId,
  type ChannelTransport,
} from "@/components/root/social/config";
import { productChannelWired, productWhatsapp } from "@/components/root/social/products";
import {
  findFacebookVideo,
  sendFacebookCarousel,
  sendFacebookPost,
  sendFacebookVideo,
  type VideoLookup,
} from "@/lib/facebook";
import { sendInstagramPost } from "@/lib/instagram";
import { sendLinkedInPost } from "@/lib/linkedin";
import { sendXPost } from "@/lib/x";
import { sendTikTokPost } from "@/lib/tiktok";
import type { TikTokPostOptions } from "@/lib/tiktok-options";
import { sendYouTubePost } from "@/lib/youtube";
import { sendSocialPost } from "@/lib/hermes";
import { stripUrlsFromBody } from "@/lib/craft";
import { applyUtm } from "@/lib/social-utm";
import { splitMedia } from "@/lib/media-kind";

export interface DeliverInput {
  product: string;
  text: string;
  channels: ChannelId[];
  /** The creator's choices from the TikTok post screen (privacy, interactions, disclosure). */
  tiktok?: TikTokPostOptions;
  /**
   * Ordered, publicly reachable media set — usually /higgs or /carousel
   * renders on the CDN. Images and/or one video; kind is inferred from the
   * extension (lib/media-kind.ts). Shapes a variant may carry: none, one
   * image, 2–10 images (album/carousel), or one video.
   */
  mediaUrls?: string[];
}

export interface ChannelOutcome {
  channel: ChannelId;
  ok: boolean;
  error?: string;
  /**
   * The send got no answer (timeout, dropped connection): the post may be
   * live. Not a failure to retry and not a success — see the video lookup.
   */
  unknown?: boolean;
  /**
   * Platform-side post id, where the API returns one.
   *
   * Without it a published post cannot be found again — so it cannot be
   * retracted, and metrics have nothing to attach to. Facebook gives a feed
   * post id.
   * Hermes relays asynchronously and returns nothing addressable.
   */
  externalId?: string;
}

export interface DeliverResult {
  /** True only when every requested channel landed. */
  ok: boolean;
  /** Joined failure summary — kept so existing callers keep working unchanged. */
  error?: string;
  /** Per-channel truth. A partial failure is the common case worth surfacing. */
  results: ChannelOutcome[];
  /** True when some channel's outcome is unknown (see ChannelOutcome.unknown). */
  unknown?: boolean;
}

/** The caption Facebook receives for `text` — what its video description will equal. */
export function facebookCaption(product: string, text: string): string {
  return socialCaption(product, "facebook", text);
}

const ASCII_DIGITS: Record<string, string> = {};
"٠١٢٣٤٥٦٧٨٩".split("").forEach((d, i) => (ASCII_DIGITS[d] = String(i)));
"۰۱۲۳۴۵۶۷۸۹".split("").forEach((d, i) => (ASCII_DIGITS[d] = String(i)));
const digitsOf = (s: string): string =>
  s.replace(/[٠-٩۰-۹]/g, (d) => ASCII_DIGITS[d]).replace(/\D/g, "");

/**
 * What a channel actually receives. Facebook and Instagram never carry a link
 * in the body: every URL is removed and the post ends with the brand's WhatsApp
 * number as plain text. Every other channel keeps its links, tagged with UTM.
 */
export function socialCaption(
  product: string,
  channel: string,
  text: string,
): string {
  if (channel !== "facebook" && channel !== "instagram") {
    return applyUtm(text, { channel, brand: product });
  }
  const body = stripUrlsFromBody(text);
  const number = productWhatsapp(product);
  if (!number) return body;
  // Last 9 digits: matches "050 455 9207", "+966 50 455 9207" and "966504559207" alike.
  const national = digitsOf(number).slice(-9);
  if (national && digitsOf(body).includes(national)) return body;
  return `${body}\n\nواتساب: ${number}`.trim();
}

/** Is this one video on the Page already? Same caption the send used. */
export function lookupFacebookVideo(
  product: string,
  text: string,
  sinceMs: number,
): Promise<VideoLookup> {
  return findFacebookVideo(facebookCaption(product, text), sinceMs, product);
}

function transportOf(id: ChannelId) {
  return CHANNELS.find((c) => c.id === id)?.transport;
}

export async function deliverPost({
  product,
  text,
  channels,
  mediaUrls = [],
  tiktok,
}: DeliverInput): Promise<DeliverResult> {
  // Group by transport in ONE pass, before anything else.
  //
  // Filtering into three independent arrays let a channel whose transport
  // matched none of them fall out of every bucket: `results` came back empty,
  // `failures` was empty too, and the function returned ok:true having sent
  // nothing — after which the drain writes `published`. Grouping once, then
  // asserting the outcome count at the end, makes that unrepresentable.
  const byTransport = new Map<ChannelTransport, ChannelId[]>();
  const unknown: ChannelId[] = [];
  for (const id of channels) {
    const transport = transportOf(id);
    if (!transport) {
      unknown.push(id);
      continue;
    }
    byTransport.set(transport, [...(byTransport.get(transport) ?? []), id]);
  }
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `Unknown channel: ${unknown.join(", ")}.`,
      results: unknown.map((channel) => ({
        channel,
        ok: false,
        error: "unknown channel",
      })),
    };
  }

  // Copy-out channels are refused first, and by name. WhatsApp has no organic
  // posting API for Channels or broadcast lists — that is not a credential we
  // are missing, it is a capability Meta does not offer. Saying so beats the
  // generic "not wired" message, and refusing here is what stops a row being
  // recorded as published when nothing reached anyone. /publish renders the
  // copy-out block a human forwards.
  const manualChannels = byTransport.get("manual") ?? [];
  if (manualChannels.length > 0) {
    return {
      ok: false,
      error: `${manualChannels.join(", ")}: copy-out only — publish by hand via /publish.`,
      results: manualChannels.map((channel) => ({
        channel,
        ok: false,
        error: "copy-out only — no posting API exists",
      })),
    };
  }

  // Instagram is image-first by platform contract: the Graph flow publishes an
  // image container and no text-only edge exists. Refused here, by name and
  // before anything is delivered, so a mixed selection cannot half-land with
  // the Instagram leg silently missing.
  const instagramNoMedia =
    mediaUrls.length === 0 ? (byTransport.get("instagram") ?? []) : [];
  if (instagramNoMedia.length > 0) {
    return {
      ok: false,
      error: `${instagramNoMedia.join(", ")}: an image is required — Instagram has no text-only posts.`,
      results: instagramNoMedia.map((channel) => ({
        channel,
        ok: false,
        error: "an image is required — no text-only posts",
      })),
    };
  }

  // TikTok and YouTube take a video and nothing else. Same treatment as
  // Instagram: refuse the whole selection by name before anything is sent.
  const videoOnly = [
    ...(byTransport.get("tiktok") ?? []),
    ...(byTransport.get("youtube") ?? []),
  ];
  if (videoOnly.length > 0 && splitMedia(mediaUrls).videos.length !== 1) {
    return {
      ok: false,
      error: `${videoOnly.join(", ")}: one video is required — no text-only or image posts.`,
      results: videoOnly.map((channel) => ({
        channel,
        ok: false,
        error: "one video is required — no text-only or image posts",
      })),
    };
  }

  // Payload-shape gates — about the media set, not any one channel, so a
  // refusal covers every requested channel and nothing is delivered anywhere.
  // The platforms themselves draw these lines: no edge mixes photos and video
  // in one post, none takes two videos, and Graph caps a
  // multi-photo post at 10.
  const { images, videos } = splitMedia(mediaUrls);
  const refuseAll = (error: string): DeliverResult => ({
    ok: false,
    error,
    results: channels.map((channel) => ({ channel, ok: false, error })),
  });
  if (images.length > 0 && videos.length > 0) {
    return refuseAll(
      "mixed image and video in one post — split into two posts",
    );
  }
  if (videos.length > 1) {
    return refuseAll(`one video per post (got ${videos.length})`);
  }
  if (images.length > 10) {
    return refuseAll(
      `platforms cap a multi-photo post at 10 images (got ${images.length})`,
    );
  }

  // Belt-and-braces: the caller validated, but this is the last gate before a
  // public brand page, so re-refuse any channel this brand isn't wired for.
  const unwired = channels.filter(
    (id) =>
      !productChannelWired(
        product,
        id,
        Boolean(CHANNELS.find((c) => c.id === id)?.wired),
      ),
  );
  if (unwired.length > 0) {
    return {
      ok: false,
      error: `${unwired.join(", ")} not wired for ${product}.`,
      results: unwired.map((channel) => ({
        channel,
        ok: false,
        error: `not wired for ${product}`,
      })),
    };
  }

  // Facebook and Instagram go straight to their official APIs; the rest relay
  // through the Hermes gateway in one webhook call. Slack is never here — it is
  // the communication channel, reached by the review lane, never an audience.
  const facebookChannels = byTransport.get("facebook") ?? [];
  const instagramChannels = byTransport.get("instagram") ?? [];
  const linkedinChannels = byTransport.get("linkedin") ?? [];
  const xChannels = byTransport.get("x") ?? [];
  const tiktokChannels = byTransport.get("tiktok") ?? [];
  const youtubeChannels = byTransport.get("youtube") ?? [];
  const hermesChannels = byTransport.get("hermes") ?? [];

  // The transports are independent destinations — running them in
  // sequence made a multi-channel post pay every timeout back to back.
  // Tagged per channel, not once for the batch: utm_source is precisely what
  // makes each platform's traffic separable at the far end.
  const utm = (channel: string) => socialCaption(product, channel, text);

  // Route by media shape — the gates above guarantee all-images XOR one
  // video, so each transport picks exactly one edge: text, single photo,
  // album/carousel (2–10), or video.
  const sendFacebook = (caption: string) => {
    if (videos.length === 1)
      return sendFacebookVideo(caption, videos[0], product);
    if (images.length >= 2)
      return sendFacebookCarousel(caption, images, product);
    return sendFacebookPost(caption, product, images[0]);
  };

  const [
    facebookOut,
    instagramOut,
    linkedinOut,
    xOut,
    tiktokOut,
    youtubeOut,
    hermesOut,
  ] = await Promise.all(
    [
      facebookChannels.length > 0 ? sendFacebook(utm("facebook")) : null,
      instagramChannels.length > 0
        ? // The whole set: one image, a 2–10 carousel, or one reel — the
          // client picks the container flow from the media shape.
          sendInstagramPost(utm("instagram"), product, mediaUrls)
        : null,
      linkedinChannels.length > 0
        ? sendLinkedInPost({ product, text: utm("linkedin"), mediaUrls })
        : null,
      xChannels.length > 0
        ? sendXPost({ product, text: utm("x"), mediaUrls })
        : null,
      tiktokChannels.length > 0
        ? sendTikTokPost({ product, text: utm("tiktok"), mediaUrls, options: tiktok })
        : null,
      youtubeChannels.length > 0
        ? sendYouTubePost({ product, text: utm("youtube"), mediaUrls })
        : null,
      hermesChannels.length > 0
        ? sendSocialPost({
            // One relay call covers N channels, so the first is the honest
            // attribution; per-channel tagging for these arrives with the queue
            // lane, which hands Hermes one variant at a time.
            text: utm(hermesChannels[0]),
            channels: hermesChannels,
            // Gateway contract is single-URL (lane parked) — first item only.
            mediaUrl: mediaUrls[0],
          })
        : null,
    ],
  );

  // One Hermes call covers N channels, so its verdict applies to all of them.
  const results: ChannelOutcome[] = [
    ...facebookChannels.map((channel) => ({
      channel,
      ok: Boolean(facebookOut?.ok),
      error: facebookOut?.error,
      externalId: facebookOut?.externalId,
      ...(facebookOut && "unknown" in facebookOut && facebookOut.unknown
        ? { unknown: true }
        : {}),
    })),
    ...instagramChannels.map((channel) => ({
      channel,
      ok: Boolean(instagramOut?.ok),
      error: instagramOut?.error,
      externalId: instagramOut?.externalId,
      // media_publish got no answer: the post may be live (see the drain).
      ...(instagramOut?.unknown ? { unknown: true } : {}),
    })),
    ...(
      [
        [linkedinChannels, linkedinOut],
        [xChannels, xOut],
        [tiktokChannels, tiktokOut],
        [youtubeChannels, youtubeOut],
      ] as const
    ).flatMap(([chs, out]) =>
      chs.map((channel) => ({
        channel,
        ok: Boolean(out?.ok),
        error: out?.error,
        externalId: out?.externalId,
      })),
    ),
    ...hermesChannels.map((channel) => ({
      channel,
      ok: Boolean(hermesOut?.ok),
      error: hermesOut?.error,
    })),
  ];

  // Every requested channel must produce exactly one outcome. A transport
  // added without a fan-out branch above would otherwise sail through as a
  // silent success — the one failure mode in this file that reaches a caller
  // as "published" while nothing was sent.
  if (results.length !== channels.length) {
    return {
      ok: false,
      error: `internal: ${channels.length} channel(s) requested, ${results.length} outcome(s) produced`,
      results,
    };
  }

  const failures = results.filter((r) => !r.ok);
  if (failures.length > 0) {
    return {
      ok: false,
      error: failures.map((f) => `${f.channel}: ${f.error}`).join(" · "),
      results,
      ...(failures.some((f) => f.unknown) ? { unknown: true } : {}),
    };
  }
  return { ok: true, results };
}
