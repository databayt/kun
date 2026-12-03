// POST /api/machine/sales/paid {companyId} — stage → PAID in Twenty as the caller's login.
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { logTouch, paidSchema, twentyFromEnv } from "@/lib/machine/sales";
import { crmFailure, salesAuth } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, paidSchema);
  if (isResponse(body)) return body;
  try {
    return json({ ok: true, ...(await logTouch(twentyFromEnv(), { companyId: body.companyId, kind: "paid" }, auth.login)) });
  } catch (e) {
    return crmFailure(e);
  }
}
