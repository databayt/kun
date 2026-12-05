// GET  /api/machine/social/draft?id= — poll one draft ask (readSocialDraft).
// POST /api/machine/social/draft — queue a draft ask (requestSocialDraft). Inline Gemini drafting is metered per machine login.
import { isResponse } from "@/lib/machine/auth";
import { rawBody, socialAuth, socialJson } from "@/lib/machine/social-route";
import { readDraft, requestDraft } from "@/lib/social-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  return socialJson(await readDraft(new URL(request.url).searchParams.get("id") ?? undefined));
}

export async function POST(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  return socialJson(await requestDraft(await rawBody(request), { login: auth.login }));
}
