import { authenticate, isResponse, json } from "@/lib/machine/auth";
import { DEPARTMENTS } from "@/lib/machine/contract";
import { loadTeam } from "@/lib/machine/views";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const dept = new URL(request.url).searchParams.get("department");
  if (dept && !(DEPARTMENTS as readonly string[]).includes(dept))
    return json({ error: "bad_department" }, 400);
  return json(await loadTeam(dept));
}
