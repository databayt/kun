import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveViewer } from "@/lib/chatbot/owner";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ messageId: z.string().uuid(), kind: z.enum(["good", "bad"]).nullable() });

/** A thumb on one of the viewer's own answers. */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  const viewer = await resolveViewer({ write: false });
  if (!parsed.success || !viewer.ownerKey) return NextResponse.json({ ok: false }, { status: 400 });
  const { count } = await db.chatMessage.updateMany({
    where: { id: parsed.data.messageId, role: "ASSISTANT", thread: { ownerKey: viewer.ownerKey } },
    data: { feedback: parsed.data.kind },
  });
  return NextResponse.json({ ok: count > 0 });
}
