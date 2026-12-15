// /api/machine/reports/<path> — the report service's judge routes for a signed-in machine (rules in lib/machine/report-loop.ts).
import { authenticate, isResponse } from "@/lib/machine/auth";
import { forward } from "@/lib/machine/report-loop";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request, ctx: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  return forward(request, (await ctx.params).path, auth);
}

export { handle as GET, handle as POST };
