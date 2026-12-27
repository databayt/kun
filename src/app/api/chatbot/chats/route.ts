import { NextResponse, type NextRequest } from "next/server";
import { resolveViewer } from "@/lib/chatbot/owner";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const PAGE = 30;
const headers = { "Cache-Control": "no-store" };

/** This viewer's chats, newest first, 30 at a time (`?before=<updatedAt>` for the next page). */
export async function GET(req: NextRequest) {
  const viewer = await resolveViewer({ write: false });
  if (!viewer.ownerKey) return NextResponse.json({ chats: [], next: null, signedIn: false }, { headers });
  const raw = req.nextUrl.searchParams.get("before");
  const before = raw && !Number.isNaN(Date.parse(raw)) ? new Date(raw) : null;
  const rows = await db.chatThread.findMany({
    where: { ownerKey: viewer.ownerKey, ...(before ? { updatedAt: { lt: before } } : {}) },
    orderBy: { updatedAt: "desc" },
    take: PAGE + 1,
    select: { id: true, title: true, lang: true, updatedAt: true },
  });
  const chats = rows.slice(0, PAGE).map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() }));
  return NextResponse.json({ chats, next: rows.length > PAGE ? chats.at(-1)!.updatedAt : null, signedIn: viewer.signedIn }, { headers });
}
