// GET /api/machine/sales/crm/phone?repo&sub&id → {digits}: the one place a phone leaves the Worker, to one request, logged nowhere.
import { isResponse, json } from "@/lib/machine/auth";
import { crmConfig, crmPhone, phoneQuerySchema } from "@/lib/machine/crm";
import { crmAuth, crmFailure } from "@/lib/machine/crm-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const u = new URL(request.url).searchParams;
  const q = phoneQuerySchema.safeParse({ repo: u.get("repo"), sub: u.get("sub"), id: u.get("id") });
  if (!q.success) return json({ error: "bad_request" }, 400);
  const auth = await crmAuth(request, q.data.repo);
  if (isResponse(auth)) return auth;
  try {
    return json({ digits: await crmPhone(crmConfig(q.data.repo), q.data.repo, q.data.sub, q.data.id) });
  } catch (e) {
    return crmFailure(e);
  }
}
