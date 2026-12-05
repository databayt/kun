// GET /api/machine/social/config — brands and distribution channels, with what is wired (kun#287).
import { isResponse } from "@/lib/machine/auth";
import { socialAuth, socialJson } from "@/lib/machine/social-route";
import { socialConfig } from "@/lib/social-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  return socialJson(socialConfig());
}
