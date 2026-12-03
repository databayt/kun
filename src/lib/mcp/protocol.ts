// MCP over Streamable HTTP, stateless, JSON responses only: JSON-RPC 2.0 handling with no I/O of its own.
// The route (src/app/api/mcp/route.ts) authenticates and builds a Server for the caller; this file only speaks the protocol.

export const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26"] as const;
export const LATEST_VERSION = SUPPORTED_VERSIONS[0];

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}
export interface ToolResult {
  content: { type: "text"; text: string }[];
  isError?: boolean;
}
export interface Server {
  info: { name: string; version: string };
  instructions: string;
  listTools(): ToolDef[];
  /** Throws UnknownToolError for a name the caller may not see; any other throw becomes an isError result. */
  callTool(name: string, args: Record<string, unknown>): Promise<ToolResult>;
}

export class UnknownToolError extends Error {}

export const ERR = { parse: -32700, request: -32600, method: -32601, params: -32602, internal: -32603 } as const;

type Id = string | number | null;
interface RpcResponse {
  jsonrpc: "2.0";
  id: Id;
  result?: unknown;
  error?: { code: number; message: string };
}

const ok = (id: Id, result: unknown): RpcResponse => ({ jsonrpc: "2.0", id, result });
const fail = (id: Id, code: number, message: string): RpcResponse => ({ jsonrpc: "2.0", id, error: { code, message } });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const textResult = (text: string, isError = false): ToolResult => ({ content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) });

/** One JSON-RPC message; null when it needs no reply (a notification, or a response from the client). */
export async function handleMessage(msg: unknown, server: Server): Promise<RpcResponse | null> {
  if (!isObj(msg) || msg.jsonrpc !== "2.0") return fail(null, ERR.request, "Invalid Request");
  const hasId = "id" in msg && (typeof msg.id === "string" || typeof msg.id === "number");
  if (typeof msg.method !== "string") return "result" in msg || "error" in msg ? null : fail(hasId ? (msg.id as Id) : null, ERR.request, "Invalid Request");
  if (!hasId) return null; // a notification (notifications/initialized, …)
  const id = msg.id as Id;
  const params = isObj(msg.params) ? msg.params : {};
  switch (msg.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const version = (SUPPORTED_VERSIONS as readonly string[]).includes(asked) ? asked : LATEST_VERSION;
      return ok(id, { protocolVersion: version, capabilities: { tools: {} }, serverInfo: server.info, instructions: server.instructions });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: server.listTools() });
    case "tools/call": {
      if (typeof params.name !== "string") return fail(id, ERR.params, "name is required");
      if (params.arguments !== undefined && !isObj(params.arguments)) return fail(id, ERR.params, "arguments must be an object");
      try {
        return ok(id, await server.callTool(params.name, (params.arguments as Record<string, unknown> | undefined) ?? {}));
      } catch (e) {
        if (e instanceof UnknownToolError) return fail(id, ERR.params, `Unknown tool: ${params.name}`);
        return ok(id, textResult(e instanceof Error ? e.message : "tool failed", true));
      }
    }
    default:
      return fail(id, ERR.method, `Method not found: ${msg.method}`);
  }
}

/** The HTTP answer for a POST body: status + JSON body (none for 202). */
export async function handleRpc(payload: unknown, server: Server): Promise<{ status: number; body?: unknown }> {
  if (Array.isArray(payload)) {
    if (payload.length === 0) return { status: 400, body: fail(null, ERR.request, "Invalid Request") };
    const replies = (await Promise.all(payload.map((m) => handleMessage(m, server)))).filter((r): r is RpcResponse => r !== null);
    return replies.length ? { status: 200, body: replies } : { status: 202 };
  }
  const reply = await handleMessage(payload, server);
  return reply ? { status: 200, body: reply } : { status: 202 };
}

export const parseError = () => fail(null, ERR.parse, "Parse error");
