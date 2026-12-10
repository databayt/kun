// GET /api/machine/sales/chats/:companyId → {messages: [{direction, text, by, status, createdAt}]}, the last 200, oldest first.
import { isResponse, json } from "@/lib/machine/auth";
import { lineFromEnv, lineRest, normalizeMessages } from "@/lib/machine/sales-line";
import { lineFailure, salesAuth } from "@/lib/machine/sales-route";
import { validCompanyId } from "@/lib/machine/sales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ companyId: string }> }): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const { companyId } = await ctx.params;
  if (!validCompanyId(companyId)) return json({ error: "bad_request" }, 400);
  try {
    return json({ messages: normalizeMessages(await lineRest(lineFromEnv(), "GET", `chats/${companyId}`)) });
  } catch (e) {
    return lineFailure(e);
  }
}
