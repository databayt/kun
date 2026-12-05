// GET /api/machine/sales/pipeline → {companies: [{id, name, stage, ownerId, owner}]} the open companies (not cold, not lost), read from Twenty now.
import { isResponse, json } from "@/lib/machine/auth";
import { openPipeline, twentyFromEnv } from "@/lib/machine/sales";
import { crmFailure, salesAuth } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  try {
    return json({ companies: await openPipeline(twentyFromEnv()) });
  } catch (e) {
    return crmFailure(e);
  }
}
