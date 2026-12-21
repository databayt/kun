// GET /api/machine/sales/funnel → {brands: [{brand, version, stages: [{id, goal, owner, parts: [{path, label, lang, text}]}]}]},
// compiled from the newest departments/sales/funnel/<brand>/v<n>.json. Any machine with the sales department.
import { isResponse, json } from "@/lib/machine/auth";
import { salesAuth } from "@/lib/machine/sales-route";
import { compileFunnels } from "@/lib/machine/sales-words";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  return json({ brands: compileFunnels() });
}
