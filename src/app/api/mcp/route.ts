// The company's remote MCP server: https://kun.databayt.org/api/mcp (Streamable HTTP, stateless, JSON replies only).
// Teammates present their machine token; bots a token whose sha256 is listed in MCP_SUPPORT_TOKEN_SHA256.
import { authenticate, isResponse, sha256Hex } from "@/lib/machine/auth";
import { createServer } from "@/lib/mcp/tools";
import type { Principal } from "@/lib/mcp/tools";
import { handleRpc, parseError } from "@/lib/mcp/protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };
const unauthorized = () =>
  Response.json({ error: "unauthorized" }, { status: 401, headers: { ...NO_STORE, "www-authenticate": 'Bearer realm="kun"' } });

async function principal(request: Request): Promise<Principal | Response> {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "");
  if (!m) return unauthorized();
  const bots = (process.env.MCP_SUPPORT_TOKEN_SHA256 ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (bots.length && bots.includes(await sha256Hex(m[1]))) return { kind: "bot", scope: "support" };
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth.status === 401 ? unauthorized() : auth;
  return { kind: "member", auth };
}

export async function POST(request: Request): Promise<Response> {
  const who = await principal(request);
  if (isResponse(who)) return who;
  const payload: unknown = await request.json().catch(() => undefined);
  if (payload === undefined) return Response.json(parseError(), { status: 400, headers: NO_STORE });
  const out = await handleRpc(payload, createServer(who));
  return out.body === undefined ? new Response(null, { status: 202, headers: NO_STORE }) : Response.json(out.body, { status: out.status, headers: NO_STORE });
}

const notAllowed = () => new Response(null, { status: 405, headers: { allow: "POST", ...NO_STORE } });
export const GET = notAllowed;
export const DELETE = notAllowed;
