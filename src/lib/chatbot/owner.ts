import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import { currentContributor } from "@/components/auth/auth";

const COOKIE = "kun_chat";
const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");

export interface Viewer {
  /** ChatThread.ownerKey; null when a visitor has no cookie yet and nothing asked to write. */
  ownerKey: string | null;
  signedIn: boolean;
  /** A visitor's first write sets this cookie on the response. */
  newCookie: string | null;
}

/**
 * Who a chat belongs to. A contributor: their id, so chats follow them. A visitor: an httpOnly cookie kept here only as a
 * sha256, so the chats stay in that browser. Reads never mint a cookie; `write` does.
 */
export async function resolveViewer({ write }: { write: boolean }): Promise<Viewer> {
  const contributor = await currentContributor().catch(() => undefined);
  if (contributor) return { ownerKey: `u:${contributor.id}`, signedIn: true, newCookie: null };
  const existing = (await cookies()).get(COOKIE)?.value;
  if (existing && /^[0-9a-f-]{36}$/.test(existing)) return { ownerKey: `a:${sha(existing)}`, signedIn: false, newCookie: null };
  if (!write) return { ownerKey: null, signedIn: false, newCookie: null };
  const fresh = randomUUID();
  return { ownerKey: `a:${sha(fresh)}`, signedIn: false, newCookie: fresh };
}

export function cookieHeader(value: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE}=${value}; Path=/; Max-Age=${60 * 60 * 24 * 365}; HttpOnly; SameSite=Lax${secure}`;
}

/**
 * Whose daily allowance a turn uses. A visitor can drop the cookie, so theirs is counted by address: Cloudflare's own header
 * first, since x-forwarded-for can be sent by the client. Hashed with the day and a server secret, so no address is stored.
 */
export async function meterKey(viewer: Viewer, now: Date): Promise<string> {
  const day = now.toISOString().slice(0, 10);
  if (viewer.signedIn) return `chat-day:${day}:${viewer.ownerKey}`;
  const h = await headers();
  const ip = h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  return `chat-day:${day}:ip:${sha(`${day}:${ip}:${process.env.AUTH_SECRET ?? ""}`).slice(0, 32)}`;
}
