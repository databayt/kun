import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { PRIVATE_REPOS, receiptSchema } from "@/lib/machine/contract";
import type { ClaimResponse } from "@/lib/machine/contract";
import { refusePublic } from "@/lib/machine/guard";
import {
  addLabels,
  comment,
  commentBodies,
  readTask,
  removeLabels,
} from "@/lib/machine/github";
import {
  formatReceipt,
  hasReceiptId,
  receiptRefusal,
  splitId,
} from "@/lib/machine/tasks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// No pull requests: review = status:review + one run-receipt comment. Only the holder posts it;
// only the CEO closes the issue.
export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, receiptSchema);
  if (isResponse(body)) return body;
  const p = splitId(body.id)!;
  try {
    const read = await readTask(body.id);
    // A retry after a timeout: the comment may already be there. Say ok (before the holder/status checks, which a
    // first success has already changed) so the machine clears its outbox, and post nothing twice.
    if (
      body.receiptId &&
      read &&
      read.task.holder === auth.login &&
      hasReceiptId(await commentBodies(p.repo, p.number), body.receiptId)
    )
      return json({ ok: true, task: read.task } satisfies ClaimResponse);
    const refusal = receiptRefusal(read?.task ?? null, auth.login);
    if (refusal)
      return json({ ok: false, ...refusal } satisfies ClaimResponse, 409);
    // A public repo never gets private text (phones, keys, commission terms): post nothing, say why.
    const text = formatReceipt(body, auth.login);
    if (!PRIVATE_REPOS.includes(p.repo)) {
      const reason = refusePublic({ body: text });
      if (reason) return json({ error: "private", reason }, 422);
    }
    // Comment first: if it fails nothing has changed.
    await comment(p.repo, p.number, text);
    await removeLabels(p.repo, p.number, ["status:in-progress"]);
    await addLabels(p.repo, p.number, ["status:review"]);
    return json({
      ok: true,
      task: (await readTask(body.id))?.task ?? read!.task,
    } satisfies ClaimResponse);
  } catch {
    return json({ error: "upstream" }, 502);
  }
}
