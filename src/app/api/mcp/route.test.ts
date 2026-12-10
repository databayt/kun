import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: { machine: { findUnique: vi.fn(async () => null) } } }));
vi.mock("@/lib/knowledge/store", () => ({ AREAS: ["docs", "memory", "support", "code"], searchChunks: vi.fn(async () => []), readPath: vi.fn(async () => null) }));
vi.mock("@/lib/machine/views", () => ({ loadTasks: vi.fn(), loadTeam: vi.fn(), isViewError: () => false }));

import { DELETE, GET, POST } from "./route";

const TOKEN = "bot-token-123";
const post = (body: unknown, token?: string) =>
  POST(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  process.env.MCP_SUPPORT_TOKEN_SHA256 = `deadbeef, ${createHash("sha256").update(TOKEN).digest("hex")}`;
});

describe("/api/mcp", () => {
  it("401 with WWW-Authenticate without a token, and for an unknown token", async () => {
    for (const t of [undefined, "nope"]) {
      const r = await post({ jsonrpc: "2.0", id: 1, method: "ping" }, t);
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toMatch(/^Bearer/);
    }
  });
  it("a bot token initializes and lists only the knowledge tools", async () => {
    const init = await (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, TOKEN)).json();
    expect(init.result.protocolVersion).toBe("2025-06-18");
    const list = await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, TOKEN)).json();
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(["search_knowledge", "read_doc", "search_kb", "find_route", "search_code", "get_video"]);
    const call = await (await post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "my_tasks" } }, TOKEN)).json();
    expect(call.error.code).toBe(-32602);
  });
  it("a sha:school entry binds the bot to a school and unlocks the case tools", async () => {
    process.env.MCP_SUPPORT_TOKEN_SHA256 = `${createHash("sha256").update(TOKEN).digest("hex")}:alabidae`;
    const list = await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, TOKEN)).json();
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(["search_knowledge", "read_doc", "search_kb", "find_route", "search_code", "get_video", "list_cases", "get_case", "open_case"]);
  });
  it("a notification is 202; bad JSON is 400 -32700", async () => {
    expect((await post({ jsonrpc: "2.0", method: "notifications/initialized" }, TOKEN)).status).toBe(202);
    const bad = await post("{nope", TOKEN);
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe(-32700);
  });
  it("GET and DELETE are 405", () => {
    expect(GET().status).toBe(405);
    expect(DELETE().status).toBe(405);
  });
});
