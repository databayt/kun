// GET /api/machine/sales/crm?repo&sub&q — one board of a Twenty workspace (hogwarts | mkan | kun); never a phone or an email.
import { isResponse, json } from "@/lib/machine/auth";
import { crmConfig, listCrm, listQuerySchema } from "@/lib/machine/crm";
import { crmAuth, crmFailure } from "@/lib/machine/crm-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const u = new URL(request.url).searchParams;
  const q = listQuerySchema.safeParse({ repo: u.get("repo"), sub: u.get("sub"), q: u.get("q") ?? undefined });
  if (!q.success) return json({ error: "bad_request" }, 400);
  const auth = await crmAuth(request, q.data.repo);
  if (isResponse(auth)) return auth;
  try {
    return json(await listCrm(crmConfig(q.data.repo), q.data.repo, q.data.sub, q.data.q));
  } catch (e) {
    return crmFailure(e);
  }
}
