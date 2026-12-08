// POST /api/machine/sales/crm/note {repo,sub,id,note} → {ok:true}.
import { isResponse, json } from "@/lib/machine/auth";
import { crmConfig, noteRecord, noteSchema } from "@/lib/machine/crm";
import { crmAuth, crmFailure } from "@/lib/machine/crm-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const raw = await request.json().catch(() => undefined);
  const body = noteSchema.safeParse(raw);
  if (!body.success) return json({ error: "bad_request" }, 400);
  const auth = await crmAuth(request, body.data.repo);
  if (isResponse(auth)) return auth;
  try {
    await noteRecord(crmConfig(body.data.repo), body.data, auth.login);
    return json({ ok: true });
  } catch (e) {
    return crmFailure(e);
  }
}
