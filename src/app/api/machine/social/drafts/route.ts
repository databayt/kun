// GET /api/machine/social/drafts — answered drafts waiting for review (listAnsweredDrafts).
import { isResponse } from "@/lib/machine/auth";
import { socialAuth, socialJson } from "@/lib/machine/social-route";
import { listAnswered } from "@/lib/social-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  return socialJson(await listAnswered());
}
