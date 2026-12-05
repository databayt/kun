// POST /api/machine/sales/names {ids: uuid[] (<=400)} → {companies: [{id, name, stage, ownerId, owner}]} read from Twenty now; nothing stored.
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { namesOf, namesSchema, twentyFromEnv } from "@/lib/machine/sales";
import { crmFailure, salesAuth } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, namesSchema);
  if (isResponse(body)) return body;
  try {
    return json({ companies: await namesOf(twentyFromEnv(), body.ids) });
  } catch (e) {
    return crmFailure(e);
  }
}
