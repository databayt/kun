// GET /api/machine/sales/new?days=1..14 (default 1) → what the three CRM workspaces gained since the start of the first day (Kigali).
// Sales department only; a workspace that fails answers with its own `error`, the others still answer. Never a phone or an email.
import { isResponse, json } from "@/lib/machine/auth";
import { brandsFor, newToday, parseDays } from "@/lib/machine/sales-new";
import { salesAuth } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  if (!brandsFor(auth.profile).length) return json({ error: "forbidden" }, 403);
  const days = parseDays(new URL(request.url).searchParams.get("days"));
  return json(await newToday(auth.profile, days));
}
