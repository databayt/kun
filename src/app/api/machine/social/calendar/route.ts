// GET /api/machine/social/calendar[?brand=] — the dated plan, each slot joined to its draft (planned | drafted | queued | published).
import { isResponse } from "@/lib/machine/auth";
import { socialAuth, socialJson } from "@/lib/machine/social-route";
import { calendarSlots } from "@/lib/social-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  const brand = new URL(request.url).searchParams.get("brand") || undefined;
  return socialJson(await calendarSlots(brand));
}
