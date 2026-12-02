// PUBLIC: no machine token. The invite link's key (`k`, an HMAC of the room) is the credential.
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { guestJoinSchema } from "@/lib/machine/contract";
import type { GuestJoinResponse } from "@/lib/machine/contract";
import { signToken, verifyGuestKey } from "@/lib/machine/livekit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TTL_SECONDS = 2 * 60 * 60;

let limiter: Ratelimit | null | undefined;
function getLimiter(): Ratelimit | null {
  if (limiter !== undefined) return limiter;
  limiter =
    process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
      ? new Ratelimit({
          redis: Redis.fromEnv(),
          limiter: Ratelimit.slidingWindow(10, "1 m"),
          prefix: "@upstash/ratelimit/meet-guest",
        })
      : null; // no Redis (local dev): fail open
  return limiter;
}

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

export async function POST(request: Request): Promise<Response> {
  const ip =
    request.headers.get("cf-connecting-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";
  const rl = getLimiter();
  if (rl) {
    const r = await rl.limit(ip).catch(() => null);
    if (r && !r.success)
      return reply({ error: "rate_limited" }, 429, {
        "retry-after": String(Math.max(1, Math.ceil((r.reset - Date.now()) / 1000))),
      });
  }

  const parsed = guestJoinSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) return reply({ error: "bad_request" }, 400);
  const { room, k, name } = parsed.data;

  const url = process.env.LIVEKIT_URL?.trim();
  const apiKey = process.env.LIVEKIT_API_KEY?.trim();
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();
  if (!url || !apiKey || !apiSecret) return reply({ error: "meet_unconfigured" }, 503);

  if (!(await verifyGuestKey(apiSecret, room, k))) return reply({ error: "bad_link" }, 403);

  const identity = "guest-" + [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const now = Math.floor(Date.now() / 1000);
  const token = await signToken({
    apiKey,
    apiSecret,
    identity,
    name: `${name} (guest)`.slice(0, 70).trim(),
    room,
    ttlSeconds: TTL_SECONDS,
    now,
  });
  return reply({
    url,
    token,
    room,
    expiresAt: new Date((now + TTL_SECONDS) * 1000).toISOString(),
  } satisfies GuestJoinResponse);
}
