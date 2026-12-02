import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { meetLinkSchema } from "@/lib/machine/contract";
import type { MeetLinkResponse } from "@/lib/machine/contract";
import { guestUrlFor } from "@/lib/machine/guest-link";
import { roomForUid } from "@/lib/machine/livekit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, meetLinkSchema);
  if (isResponse(body)) return body;

  const secret = process.env.LIVEKIT_API_SECRET?.trim();
  if (!secret) return json({ error: "meet_unconfigured" }, 503);

  const room = await roomForUid(body.uid);
  return json({ room, guestUrl: await guestUrlFor(secret, room, body.lang ?? "en") } satisfies MeetLinkResponse);
}
