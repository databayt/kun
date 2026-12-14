import { authenticate, isResponse } from "@/lib/machine/auth";
import type { TalkEvent } from "@/lib/machine/contract";
import { prismaFrontStore } from "@/lib/machine/front-store";
import { realStream, runTalk } from "@/lib/machine/talk";
import { shortBrief } from "@/lib/machine/talk-brief";
import { questionNotes } from "@/lib/machine/talk-place";

/** How long a turn waits for a brief that exists nowhere yet (the app warms it when a conversation starts). */
const BRIEF_BUDGET_MS = 1_200;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const line = (e: TalkEvent) => `data: ${JSON.stringify(e)}\n\n`;

/**
 * POST /api/machine/talk — the live voice brain (Haiku on the front lane's key and monthly cap). Body: { text, lang, history, dept?, repo? }.
 * Answers text/event-stream: delta*, handoff?, done — or one error event. Auth failures keep their normal non-200 answers.
 * One `timing` event follows the first delta or handoff: where the wait went, in numbers and codes (kun#462).
 */
export async function POST(request: Request): Promise<Response> {
  const arrived = Date.now();
  const auth = await authenticate(request);
  const authMs = Date.now() - arrived;
  if (isResponse(auth)) return auth;
  const raw: unknown = await request.json().catch(() => undefined);

  const env = process.env;
  const events = runTalk(
    {
      env,
      stream: () => realStream(env),
      store: prismaFrontStore,
      now: () => new Date(),
      brief: (who, seen) => shortBrief(auth, who, BRIEF_BUDGET_MS, seen),
      context: (q) => questionNotes(auth, q.text, q.place),
      arrived,
      authMs,
    },
    auth.login,
    raw,
  );
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await events.next();
        if (next.done) return controller.close();
        controller.enqueue(encoder.encode(line(next.value)));
      } catch {
        controller.enqueue(encoder.encode(line({ type: "error", reason: "model_error" })));
        controller.close();
      }
    },
    async cancel() {
      await events.return(undefined);
    },
  });
  return new Response(body, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" },
  });
}
