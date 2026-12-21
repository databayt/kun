// GET /api/machine/sales/openers?brand=hogwarts|mkan|kun|databayt → {items: [{brand, lane, id, lang, channel, angle, active, text}]}, active first.
// The hogwarts schools come from the Mac's pushed variants, the other lanes from departments/sales/openers/<brand>/*.json. No brand = all.
import { isResponse, json } from "@/lib/machine/auth";
import { getState } from "@/lib/machine/sales";
import { salesAuth, salesStore } from "@/lib/machine/sales-route";
import { FUNNEL_BRANDS, openersFor } from "@/lib/machine/sales-words";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const brand = new URL(request.url).searchParams.get("brand");
  if (brand && !(FUNNEL_BRANDS as readonly string[]).includes(brand)) return json({ error: "bad_request" }, 400);
  const variants = brand && brand !== "hogwarts" ? null : ((await getState(salesStore()))?.variants ?? null);
  return json({ items: openersFor(brand || null, variants) });
}
