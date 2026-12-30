import { after } from "next/server";
import { getDelivery } from "@/lib/delivery";
import { openList } from "@/lib/mcp/read/issues-search";
import { authenticate, isResponse } from "@/lib/machine/auth";
import type { TalkEvent } from "@/lib/machine/contract";
import { prismaFrontStore } from "@/lib/machine/front-store";
import { realStream, runTalk } from "@/lib/machine/talk";
import { shortBrief } from "@/lib/machine/talk-brief";
import { lookupFor } from "@/lib/machine/talk-lookup";
import { questionNotes } from "@/lib/machine/talk-place";

/**
 * How long a turn waits for a brief that exists nowhere yet (the app warms it when a conversation starts). Measured
 * 14 Dec 2026 (databayt/machine#218): sixteen briefs nobody had warmed, timed through the warm route, nine built in
 * 59 to 89 ms and six in 2,377 to 2,575 ms, nothing in between. A turn that waited 1,200 ms got no brief for it both
 * times it was seen, so the long wait only delayed the turn.
 */
const BRIEF_BUDGET_MS = 250;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Looking things up mid-answer (kun#491): TALK_LOOKUP=on for everyone; the header asks for it on one request, so it can be timed first.
const looksUp = (r: Request) => process.env.TALK_LOOKUP === "on" || r.headers.get("x-kun-try") === "lookup";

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
  // The delivery report and the issue list take longer to read than a spoken answer should wait: both are made ready as the talk starts.
  if (looksUp(request)) after(() => Promise.allSettled([getDelivery(), openList()]).then(() => undefined));
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

/**
 * POST /api/machine/talk — the live voice brain (Haiku on the front lane's key and monthly cap). Body: { text, lang, history, dept?, repo?, screen?, time?, chat?, computer? }.
 * Answers text/event-stream: delta*, (handoff | computer)?, done — or one error event. Auth failures keep their normal non-200 answers.
 * One `timing` event follows the first delta or handoff: where the wait went, in numbers and codes (kun#462).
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
      lookup: looksUp(request) ? lookupFor(auth) : undefined,
      arrived,
      authMs,
      inst,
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
