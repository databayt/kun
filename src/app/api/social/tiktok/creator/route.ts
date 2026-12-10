// creator_info for a brand's connected TikTok account, fetched fresh each call.
//
//   POST /api/social/tiktok/creator   { "brand": "<product id>" }
//
// The post screen calls this whenever the TikTok panel opens: TikTok's Content
// Sharing Guidelines require the nickname, the privacy options and the
// comment/duet/stitch availability shown to the creator to be the ones TikTok
// reports at the moment of posting, so nothing here is cached. Marketing-gated,
// like the rest of the lane that posts as a brand.

import { NextResponse } from "next/server";
import { PRODUCT_IDS } from "@/components/root/social/products";
import { requireMarketing } from "@/lib/auth-guard";
import { fetchCreatorInfo } from "@/lib/tiktok";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (!(await requireMarketing())) {
    return NextResponse.json(
      { ok: false, error: "Only the marketing department can post as a brand." },
      { status: 403 },
    );
  }
  const body = (await request.json().catch(() => null)) as { brand?: unknown } | null;
  const brand = typeof body?.brand === "string" ? body.brand : "";
  if (!(PRODUCT_IDS as readonly string[]).includes(brand)) {
    return NextResponse.json({ ok: false, error: "Unknown brand." }, { status: 400 });
  }
  const out = await fetchCreatorInfo(brand);
  // 200 with ok:false for a creator who can't post now — the reason is data
  // for the screen, not a transport failure.
  return NextResponse.json(out, { headers: { "cache-control": "no-store" } });
}
