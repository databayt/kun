// POST /api/machine/sales/crm/add {repo,sub,name,phone?,city?,confirm?} → {ok:true,id} | {ok:false,reason:"duplicate" (same phone) | "similar" (name; confirm passes it),matches}; hogwarts and kun leads only.
import { isResponse, json } from "@/lib/machine/auth";
import { crmConfig, addRecord, addSchema } from "@/lib/machine/crm";
import { crmAuth, crmFailure, crmResult } from "@/lib/machine/crm-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const raw = await request.json().catch(() => undefined);
  const body = addSchema.safeParse(raw);
  if (!body.success) return json({ error: "bad_request" }, 400);
  const auth = await crmAuth(request, body.data.repo);
  if (isResponse(auth)) return auth;
  try {
    return crmResult(await addRecord(crmConfig(body.data.repo), body.data, auth.login));
  } catch (e) {
    return crmFailure(e);
  }
}
