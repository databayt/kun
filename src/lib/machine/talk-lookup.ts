/** The voice's reader: the kun MCP registry, called as the signed-in member (kun#491). Only the route imports this (it reaches the database). */
import { createServer } from "@/lib/mcp/tools";
import type { Server } from "@/lib/mcp/protocol";
import type { MachineAuth } from "./auth";
import { schoolMap } from "@/lib/mcp/support/cases";
import { DEPARTMENTS } from "./contract";
import { LOOKUP_TOOLS, SENDABLE, SEND_TO } from "./talk-read";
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

/** The tools whose argument descriptions the model keeps: without them it filtered by "urgent" or a department and said "none". */
const EXPLAINED = new Set(["open_issues"]);
const SEND = { type: "string", enum: [...DEPARTMENTS], description: "Only when this message asks for what you find to be sent or handed to that department" };
const sendable = (schema: Record<string, unknown>): Record<string, unknown> => ({ ...schema, properties: { ...(schema.properties as object | undefined), [SEND_TO]: SEND } });

/** What the member's own profile allows: a tool the registry hides from him is not offered, and not callable if the model names it. */
export function lookupFor(auth: MachineAuth, server: Server = createServer({ kind: "member", auth })): Lookup {
  const tools = server
    .listTools()
    .filter((t) => Object.hasOwn(LOOKUP_TOOLS, t.name))
    // With no school connected the case tools can only fail: they are not offered.
    .filter((t) => !t.name.endsWith("_case") && t.name !== "list_cases" ? true : Object.keys(schoolMap()).length > 0)
    .map((t) => {
      const schema = EXPLAINED.has(t.name) ? t.inputSchema : terse(t.inputSchema);
      return { name: t.name, description: LOOKUP_TOOLS[t.name], input_schema: SENDABLE.has(t.name) ? sendable(schema) : schema };
    });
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
