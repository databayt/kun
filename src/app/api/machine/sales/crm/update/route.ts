// POST /api/machine/sales/crm/update {repo,sub,id, one of stage|ownerId|phone, confirm?} → {ok:true} | {ok:false,reason:"confirm"|"use_paid"}.
import { isResponse, json } from "@/lib/machine/auth";
import { crmConfig, updateRecord, updateSchema } from "@/lib/machine/crm";
import { crmAuth, crmFailure, crmResult } from "@/lib/machine/crm-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const raw = await request.json().catch(() => undefined);
  const body = updateSchema.safeParse(raw);
  if (!body.success) return json({ error: "bad_request" }, 400);
  const auth = await crmAuth(request, body.data.repo);
  if (isResponse(auth)) return auth;
  try {
    return crmResult(await updateRecord(crmConfig(body.data.repo), body.data, auth.login));
  } catch (e) {
    return crmFailure(e);
  }
}
