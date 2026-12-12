// GET /api/machine/social/ads[?brand=<id>] — every paid boost, newest first, with spend/reach/plays and the limits.
// POST — add, enable, disable, budget or remove an ad (changeAd). A new ad on a published post spends real money at once.
import { isResponse } from "@/lib/machine/auth";
import { rawBody, socialAuth, socialJson } from "@/lib/machine/social-route";
import { isKnownBrand } from "@/lib/social-core";
import { changeAd, listAds } from "@/lib/social-ads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  const raw = new URL(request.url).searchParams.get("brand") || undefined;
  if (raw !== undefined && !isKnownBrand(raw)) {
    return Response.json(
      { ok: false, error: `Unknown brand: ${raw.slice(0, 40)}` },
      { status: 400 },
    );
  }
  return socialJson(await listAds(raw));
}

export async function POST(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  return socialJson(await changeAd(await rawBody(request), { login: auth.login }));
}
