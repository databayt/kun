import { z } from "zod";
import type { TurnEvent } from "@/components/root/chatbot/types";
import { chatCapMicro, chatCreate } from "@/lib/chatbot/claude";
import { cookieHeader, meterKey, resolveViewer } from "@/lib/chatbot/owner";
import { MAX_MESSAGE_CHARS, runTurn } from "@/lib/chatbot/run";
import { prismaChatStore } from "@/lib/chatbot/store";
import { readPath, searchChunks } from "@/lib/knowledge/store";
import { prismaFrontStore } from "@/lib/machine/front-store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const bodySchema = z.object({
  threadId: z.string().uuid().nullish(),
  message: z.string().min(1).max(MAX_MESSAGE_CHARS),
  lang: z.enum(["ar", "en"]).default("en"),
});

/** One chat turn as newline-delimited JSON (`TurnEvent`): a step per tool as it runs, then the thread and the reply. */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad_request" }, { status: 400 });
  const { threadId, message, lang } = parsed.data;

  const viewer = await resolveViewer({ write: true });
  const meter = await meterKey(viewer, new Date());
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // The reader may leave mid-turn; the turn still finishes and is saved.
      const emit = (e: TurnEvent) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
        } catch {}
      };
      try {
        await runTurn(
          {
            create: chatCreate(process.env),
            spendStore: prismaFrontStore,
            cap: chatCapMicro(process.env),
            chats: prismaChatStore,
            knowledge: { search: searchChunks, read: readPath },
            now: () => new Date(),
          },
          { ownerKey: viewer.ownerKey!, meterKey: meter, signedIn: viewer.signedIn, threadId: threadId ?? null, text: message, lang },
          emit,
        );
      } catch (err) {
        console.error("[chatbot] turn crashed", err);
        emit({ type: "unavailable" });
      } finally {
        try {
          controller.close();
        } catch {}
      }
    },
  });
  const headers = new Headers({ "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" });
  if (viewer.newCookie) headers.append("Set-Cookie", cookieHeader(viewer.newCookie));
  return new Response(stream, { headers });
}
