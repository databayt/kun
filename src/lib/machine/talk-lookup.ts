/** The voice's reader: the kun MCP registry, called as the signed-in member (kun#491). Only the route imports this (it reaches the database). */
import { createServer } from "@/lib/mcp/tools";
import type { Server } from "@/lib/mcp/protocol";
import type { MachineAuth } from "./auth";
import { LOOKUP_TOOLS } from "./talk-read";
import type { Lookup } from "./talk-read";

/** A schema with the long property descriptions taken out: the model sees names, types and enums. */
function terse(schema: Record<string, unknown>): Record<string, unknown> {
  const props = schema.properties as Record<string, Record<string, unknown>> | undefined;
  if (!props) return schema;
  return {
    ...schema,
    properties: Object.fromEntries(Object.entries(props).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).filter(([f]) => f !== "description"))])),
  };
}

/** What the member's own profile allows: a tool the registry hides from him is not offered, and not callable if the model names it. */
export function lookupFor(auth: MachineAuth, server: Server = createServer({ kind: "member", auth })): Lookup {
  const tools = server
    .listTools()
    .filter((t) => Object.hasOwn(LOOKUP_TOOLS, t.name))
    .map((t) => ({ name: t.name, description: LOOKUP_TOOLS[t.name], input_schema: terse(t.inputSchema) }));
  const allowed = new Set(tools.map((t) => t.name));
  return {
    tools,
    async call(name, args) {
      if (!allowed.has(name)) throw new Error("not offered");
      const r = await server.callTool(name, args);
      return { text: r.content.map((c) => c.text).join("\n"), error: !!r.isError };
    },
  };
}
