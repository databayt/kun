// POST /api/machine/social/approve — approve an answered draft, now or scheduled (approveDraft).
import { isResponse } from "@/lib/machine/auth";
import { rawBody, socialAuth, socialJson } from "@/lib/machine/social-route";
import { approve } from "@/lib/social-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  return socialJson(await approve(await rawBody(request), { login: auth.login }));
}
