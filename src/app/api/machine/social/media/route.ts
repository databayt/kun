// GET /api/machine/social/media?brand=&feature= — media worth attaching to the brand's next post (listBrandMedia).
import { isResponse } from "@/lib/machine/auth";
import { socialAuth, socialJson } from "@/lib/machine/social-route";
import { listMedia } from "@/lib/social-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await socialAuth(request);
  if (isResponse(auth)) return auth;
  const q = new URL(request.url).searchParams;
  return socialJson(await listMedia(q.get("brand") ?? undefined, q.get("feature") ?? undefined));
}
