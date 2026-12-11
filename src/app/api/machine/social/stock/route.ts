// GET /api/machine/social/stock[?brand=<id>] — weeks of posts left per brand, the gap to the
// 3-week floor, and the drafts waiting in review with and without media (readStock).
import { isResponse } from "@/lib/machine/auth";
import { socialAuth, socialJson } from "@/lib/machine/social-route";
import { isKnownBrand } from "@/lib/social-core";
import { readStock } from "@/lib/social-stock";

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
  return socialJson(await readStock(raw ? [raw] : undefined));
}
