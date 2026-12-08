// POST /api/machine/social/dismiss — reject an answered draft (dismissDraft).
import { isResponse } from "@/lib/machine/auth";
import { rawBody, socialAuth, socialJson } from "@/lib/machine/social-route";
import { dismiss } from "@/lib/social-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  return socialJson(await dismiss(await rawBody(request), { login: auth.login }));
}
