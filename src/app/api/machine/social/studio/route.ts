// /api/machine/social/studio — the TikTok Studio lane's sender (scripts/social-tiktok-studio.mjs), kun#362.
// GET ?brand=<id>&channel=tiktok — the due scheduled variants (caption already shaped for the channel). Claims nothing.
// POST {action:"claim", id} — scheduled → publishing, atomically; the answer is the variant to send.
// POST {action:"report", id, ok, url?, externalId?, error?, unknown?, note?} — published, retried or failed (see lib/social-studio).
// The drain never touches these rows (TikTok is not a drain channel), so the sender is the only writer.
import { isResponse, json } from "@/lib/machine/auth";
import { rawBody, socialAuth } from "@/lib/machine/social-route";
import { listStudioDue, studioAction } from "@/lib/social-studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  const params = new URL(request.url).searchParams;
  const result = await listStudioDue(
    params.get("brand"),
    params.get("channel") ?? "tiktok",
  );
  return json(result, result.ok ? 200 : result.internal ? 500 : 400);
}

export async function POST(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  const result = await studioAction(await rawBody(request));
  return json(
    result,
    result.ok ? 200 : result.conflict ? 409 : result.internal ? 500 : 400,
  );
}
