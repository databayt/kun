// POST /api/machine/sales/funding/status {id, status, note?} — moves one program on the Funding board as the caller's login.
// Only PREPARING | SUBMITTED | INTERVIEW | ACCEPTED | REJECTED | CLAIMED; anything else is 400.
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { fundingStatusSchema, moveStatus, twentyDatabaytFromEnv } from "@/lib/machine/funding";
import { crmFailure, salesAuth } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, fundingStatusSchema);
  if (isResponse(body)) return body;
  const cfg = twentyDatabaytFromEnv();
  if (!cfg.key) return json({ error: "crm_not_configured" }, 503);
  try {
    return json({ ok: true, ...(await moveStatus(cfg, body, auth.login)) });
  } catch (e) {
    return crmFailure(e);
  }
}
