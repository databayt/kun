import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { meetSchema } from "@/lib/machine/contract";
import type { MeetResponse } from "@/lib/machine/contract";
import { guestUrlFor } from "@/lib/machine/guest-link";
import { roomForUid, signToken } from "@/lib/machine/livekit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TTL_SECONDS = 2 * 60 * 60;

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, meetSchema);
  if (isResponse(body)) return body;

  const url = process.env.LIVEKIT_URL?.trim();
  const apiKey = process.env.LIVEKIT_API_KEY?.trim();
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();
  if (!url || !apiKey || !apiSecret) return json({ error: "meet_unconfigured" }, 503);

  const room = await roomForUid(body.uid);
  const now = Math.floor(Date.now() / 1000);
  const token = await signToken({
    apiKey,
    apiSecret,
    identity: auth.login,
    name: auth.profile.name?.trim() || auth.login,
    room,
    ttlSeconds: TTL_SECONDS,
    now,
  });
  return json({
    url,
    token,
    room,
    expiresAt: new Date((now + TTL_SECONDS) * 1000).toISOString(),
    guestUrl: await guestUrlFor(apiSecret, room),
  } satisfies MeetResponse);
}
