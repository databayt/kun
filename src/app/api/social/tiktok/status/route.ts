// One poll of TikTok's publish status for a post just sent.
//
//   POST /api/social/tiktok/status   { "brand": "<product id>", "publishId": "<id>" }
//
// The post screen polls this after Post until PUBLISH_COMPLETE or FAILED, as the
// guidelines ask ("may take a few minutes to process"). Marketing-gated.

import { NextResponse } from "next/server";
import { PRODUCT_IDS } from "@/components/root/social/products";
import { requireMarketing } from "@/lib/auth-guard";
import { fetchPublishStatus } from "@/lib/tiktok";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (!(await requireMarketing())) {
    return NextResponse.json(
      { ok: false, error: "Only the marketing department can post as a brand." },
      { status: 403 },
    );
  }
  const body = (await request.json().catch(() => null)) as {
    brand?: unknown;
    publishId?: unknown;
  } | null;
  const brand = typeof body?.brand === "string" ? body.brand : "";
  const publishId = typeof body?.publishId === "string" ? body.publishId.trim() : "";
  if (!(PRODUCT_IDS as readonly string[]).includes(brand)) {
    return NextResponse.json({ ok: false, error: "Unknown brand." }, { status: 400 });
  }
  if (!publishId || publishId.length > 200) {
    return NextResponse.json({ ok: false, error: "Missing publishId." }, { status: 400 });
  }
  const out = await fetchPublishStatus(brand, publishId);
  return NextResponse.json(out, { headers: { "cache-control": "no-store" } });
}
