// GET /api/machine/sales/mkan/{funnel|viewings|brokers} — the Mkan tabs of Sales, read from mkan's feed; masked there, never a full phone or a tenant's name.
import { isResponse, json } from "@/lib/machine/auth";
import { crmAuth } from "@/lib/machine/crm-route";
import { fetchMkanFeed, isMkanView } from "@/lib/machine/mkan-feed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ view: string }> }): Promise<Response> {
  const { view } = await ctx.params;
  if (!isMkanView(view)) return json({ error: "not_found" }, 404);
  const auth = await crmAuth(request, "mkan");
  if (isResponse(auth)) return auth;
  const r = await fetchMkanFeed(view);
  return r.ok ? json(r.body) : json({ error: r.error }, r.status);
}
