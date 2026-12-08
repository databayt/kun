// POST /api/machine/social/schedule — scheduling IS the approval: variants are written scheduled, the drain sends them (schedulePost).
import { isResponse } from "@/lib/machine/auth";
import { rawBody, socialAuth, socialJson } from "@/lib/machine/social-route";
import { schedule } from "@/lib/social-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  return socialJson(await schedule(await rawBody(request), { login: auth.login }));
}
