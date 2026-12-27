import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveViewer } from "@/lib/chatbot/owner";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };
type Ctx = { params: Promise<{ id: string }> };

/** The where clause for a chat this viewer owns, or null. */
async function owned({ params }: Ctx) {
  const { id } = await params;
  const { ownerKey } = await resolveViewer({ write: false });
  return ownerKey && z.string().uuid().safeParse(id).success ? { id, ownerKey } : null;
}

const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404, headers });

/** One chat with its latest 200 messages, oldest first. */
export async function GET(_req: Request, ctx: Ctx) {
  const where = await owned(ctx);
  const thread =
    where &&
    (await db.chatThread.findFirst({
      where,
      select: {
        id: true,
        messages: { orderBy: { createdAt: "desc" }, take: 200, select: { id: true, role: true, content: true, steps: true, feedback: true } },
      },
    }));
  if (!thread) return notFound();
  return NextResponse.json({ id: thread.id, messages: thread.messages.reverse() }, { headers });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const where = await owned(ctx);
  if (!where) return notFound();
  const { count } = await db.chatThread.deleteMany({ where });
  return NextResponse.json({ ok: count > 0 }, { headers });
}
