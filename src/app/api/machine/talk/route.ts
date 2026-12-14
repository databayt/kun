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

// kun runs as several instances, and a request that meets one for the first time waits about a second before this file
// runs (kun#469). Each instance counts its own talk requests so a turn can say whether it was the one that started it.
// Set on a request, never at module load: a Worker's clock does not run there.
let served = 0;
let firstAt = 0;
function instance(now: number): { n: number; age: number } {
  if (!firstAt) firstAt = now;
  served += 1;
  return { n: served, age: now - firstAt };
}

/**
 * GET /api/machine/talk — a wake. The Kun app sends several at once when a conversation starts (machine#218), so the
 * instances are running and know the token before a turn meets them. No model, no ledger, no words: 204.
 */
export async function GET(request: Request): Promise<Response> {
  instance(Date.now());
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

/**
 * POST /api/machine/talk — the live voice brain (Haiku on the front lane's key and monthly cap). Body: { text, lang, history, dept?, repo? }.
 * Answers text/event-stream: delta*, handoff?, done — or one error event. Auth failures keep their normal non-200 answers.
 * One `timing` event follows the first delta or handoff: where the wait went, in numbers and codes (kun#462).
 * The header `x-kun-try: cache` marks the prompt's stable head for the prompt cache: a switch for measuring it.
 */
export async function POST(request: Request): Promise<Response> {
  const arrived = Date.now();
  const inst = instance(arrived);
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
      inst,
      cache: request.headers.get("x-kun-try") === "cache",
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
