import { getCloudflareContext } from "@opennextjs/cloudflare";
import { authenticate, isResponse } from "@/lib/machine/auth";
import type { TalkEvent } from "@/lib/machine/contract";
import { prismaFrontStore } from "@/lib/machine/front-store";
import { realStream, runTalk } from "@/lib/machine/talk";
import { buildVoiceBrief, realVoiceBriefDeps, whoYouAre } from "@/lib/machine/voice-brief";
import type { Department } from "@/lib/machine/contract";

/** One short brief per login/dept/repo/lang, refreshed in the background after ten minutes; stale is served meanwhile. */
const briefCache = new Map<string, { at: number; text: string }>();
const BRIEF_TTL_MS = 10 * 60_000;
const building = new Set<string>();

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const line = (e: TalkEvent) => `data: ${JSON.stringify(e)}\n\n`;

/**
 * POST /api/machine/talk — the live voice brain (Haiku on the front lane's key and monthly cap). Body: { text, lang, history, dept?, repo? }.
 * Answers text/event-stream: delta*, handoff?, done — or one error event. Auth failures keep their normal non-200 answers.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const raw: unknown = await request.json().catch(() => undefined);

  const env = process.env;
  const events = runTalk(
    {
      env,
      stream: () => realStream(env),
      store: prismaFrontStore,
      now: () => new Date(),
      brief: async (who) => {
        const key = `${who.login}|${who.dept ?? ""}|${who.repo ?? ""}|${who.lang}`;
        const hit = briefCache.get(key);
        const fresh = hit && Date.now() - hit.at < BRIEF_TTL_MS;
        if (!fresh && !building.has(key)) {
          building.add(key);
          // Built off the turn's path: this turn never waits for it; the next one reads it from the cache.
          const job = buildVoiceBrief(realVoiceBriefDeps(auth), { login: who.login, dept: who.dept as Department | undefined, repo: who.repo, lang: who.lang, size: "short" })
            .then(({ brief }) => {
              if (briefCache.size > 200) briefCache.clear();
              briefCache.set(key, { at: Date.now(), text: brief });
            })
            .catch(() => undefined)
            .finally(() => building.delete(key));
          // On Workers the isolate may stop when the response ends: keep it alive for the build.
          try {
            getCloudflareContext().ctx.waitUntil(job);
          } catch {
            /* not on Workers (local dev): the promise just runs */
          }
        }
        // A stale brief beats none; with none yet, who Kun is (no I/O).
        return hit?.text ?? whoYouAre(who.lang);
      },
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
