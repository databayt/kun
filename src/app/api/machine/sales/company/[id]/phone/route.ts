// GET /api/machine/sales/company/:id/phone → {digits} for the one click of "Open WhatsApp". Never logged, never stored.
import { isResponse, json } from "@/lib/machine/auth";
import { companyPhone, twentyFromEnv, validCompanyId } from "@/lib/machine/sales";
import { crmFailure, salesAuth } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const { id } = await ctx.params;
  if (!validCompanyId(id)) return json({ error: "bad_request" }, 400);
  try {
    return json({ digits: await companyPhone(twentyFromEnv(), id) });
  } catch (e) {
    return crmFailure(e);
  }
}
