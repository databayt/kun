// GET /api/machine/social/queue[?brand=<id>] — scheduled and published variants; ?all=1 adds sending and failed, with error/url/locked.
// POST — move, edit, unschedule or remove a queued post (changeQueue). Never delivers.
import { isResponse } from "@/lib/machine/auth";
import { rawBody, socialAuth, socialJson } from "@/lib/machine/social-route";
import { changeQueue, isKnownBrand, listQueued, listQueueRows } from "@/lib/social-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  const params = new URL(request.url).searchParams;
  const all = params.get("all") === "1";
  // ?brand=<id> filters server-side; absent, the whole queue as before.
  const raw = params.get("brand") || undefined;
  if (raw !== undefined && !isKnownBrand(raw)) {
    return Response.json(
      { ok: false, error: `Unknown brand: ${raw.slice(0, 40)}` },
      { status: 400 },
    );
  }
  return socialJson(all ? await listQueueRows(raw) : await listQueued(raw));
}

export async function POST(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  return socialJson(await changeQueue(await rawBody(request), { login: auth.login }));
}
