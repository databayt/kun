import { authenticate, isResponse, json } from "@/lib/machine/auth";
import { isViewError, loadTasks } from "@/lib/machine/views";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const res = await loadTasks(auth, new URL(request.url).searchParams.get("department"));
  return isViewError(res) ? json({ error: res.error }, res.status) : json(res);
}
