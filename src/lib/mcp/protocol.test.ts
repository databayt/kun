import { describe, expect, it } from "vitest";
import { UnknownToolError, handleRpc, textResult } from "./protocol";
import type { Server } from "./protocol";

const server: Server = {
  info: { name: "kun", version: "1.0.0" },
  instructions: "search first",
  listTools: () => [{ name: "echo", description: "d", inputSchema: { type: "object" } }],
  async callTool(name, args) {
    if (name === "boom") throw new Error("kaput");
    if (name !== "echo") throw new UnknownToolError(name);
    return textResult(JSON.stringify(args));
  },
};
const rpc = (method: string, params?: unknown, id: number | string = 1) => ({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (m: unknown): Promise<any> => (await handleRpc(m, server)).body;

describe("initialize", () => {
  it("echoes a supported version and advertises tools", async () => {
    const r = await body(rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "c", version: "1" } }));
    expect(r.result.protocolVersion).toBe("2025-03-26");
    expect(r.result.capabilities).toEqual({ tools: {} });
    expect(r.result.serverInfo).toEqual({ name: "kun", version: "1.0.0" });
    expect(r.result.instructions).toBe("search first");
  });
  it("falls back to the latest version for an unknown one", async () => {
    expect((await body(rpc("initialize", { protocolVersion: "1999-01-01" }))).result.protocolVersion).toBe("2025-06-18");
  });
});

describe("methods", () => {
  it("ping, tools/list", async () => {
    expect((await body(rpc("ping"))).result).toEqual({});
    expect((await body(rpc("tools/list"))).result.tools[0].name).toBe("echo");
  });
  it("tools/call returns the result; a throwing tool becomes isError", async () => {
    expect((await body(rpc("tools/call", { name: "echo", arguments: { a: 1 } }))).result.content[0].text).toBe('{"a":1}');
    const r = await body(rpc("tools/call", { name: "boom" }));
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toBe("kaput");
  });
  it("an unknown tool is -32602; a missing name is -32602", async () => {
    expect((await body(rpc("tools/call", { name: "nope" }))).error.code).toBe(-32602);
    expect((await body(rpc("tools/call", {}))).error.code).toBe(-32602);
  });
  it("an unknown method is -32601 and keeps the id", async () => {
    const r = await body(rpc("resources/list", undefined, "abc"));
    expect(r.error.code).toBe(-32601);
    expect(r.id).toBe("abc");
  });
  it("a malformed message is -32600", async () => {
    expect((await body({ method: "ping", id: 1 })).error.code).toBe(-32600);
    expect((await body("hi")).error.code).toBe(-32600);
  });
});

describe("notifications and batches", () => {
  it("a notification is 202 with no body", async () => {
    expect(await handleRpc({ jsonrpc: "2.0", method: "notifications/initialized" }, server)).toEqual({ status: 202 });
  });
  it("a batch answers each request and skips notifications", async () => {
    const out = await handleRpc([rpc("ping", undefined, 1), { jsonrpc: "2.0", method: "notifications/cancelled" }, rpc("tools/list", undefined, 2)], server);
    expect(out.status).toBe(200);
    expect((out.body as { id: number }[]).map((r) => r.id)).toEqual([1, 2]);
  });
  it("a batch of only notifications is 202; an empty batch is 400", async () => {
    expect((await handleRpc([{ jsonrpc: "2.0", method: "notifications/x" }], server)).status).toBe(202);
    expect((await handleRpc([], server)).status).toBe(400);
  });
});
