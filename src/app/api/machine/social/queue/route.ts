// GET /api/machine/social/queue — scheduled and published variants; ?all=1 adds sending and failed, with error/url/locked.
// POST — move, edit, unschedule or remove a queued post (changeQueue). Never delivers.
import { isResponse } from "@/lib/machine/auth";
import { rawBody, socialAuth, socialJson } from "@/lib/machine/social-route";
import { changeQueue, listQueued, listQueueRows } from "@/lib/social-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  const all = new URL(request.url).searchParams.get("all") === "1";
  return socialJson(all ? await listQueueRows() : await listQueued());
}

export async function POST(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  return socialJson(await changeQueue(await rawBody(request), { login: auth.login }));
}
