import { authenticate, isResponse, json } from "@/lib/machine/auth";
import { showsOnIssuesTab } from "@/lib/machine/tasks";
import { isViewError, loadTasks } from "@/lib/machine/views";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const res = await loadTasks(auth, new URL(request.url).searchParams.get("department"));
  if (isViewError(res)) return json({ error: res.error }, res.status);
  // The Issues tab cutoff (kun#376): drop issues created before it and the standing/supervisor/hygiene ones.
  return json({
    ...res,
    mine: res.mine.filter((t) => showsOnIssuesTab(t)),
    board: res.board.filter((t) => showsOnIssuesTab(t)),
  });
}
