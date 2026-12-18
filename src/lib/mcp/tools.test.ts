import { beforeEach, describe, expect, it, vi } from "vitest";

const { searchChunks, readPath } = vi.hoisted(() => ({ searchChunks: vi.fn(async (_o: unknown) => []), readPath: vi.fn(async (..._a: unknown[]) => null) }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/knowledge/store", () => ({ AREAS: ["docs", "memory", "support", "code"], searchChunks, readPath }));
vi.mock("@/lib/delivery", () => ({ getDelivery: vi.fn() }));
vi.mock("@/lib/machine/github", () => ({ departmentBoard: vi.fn() }));
vi.mock("@/lib/machine/views", () => ({ loadTasks: vi.fn(), loadTeam: vi.fn(), isViewError: () => false }));

import type { MachineAuth } from "@/lib/machine/auth";
import { allowedScopes, createServer, toolsFor } from "./tools";
import type { Principal } from "./tools";

const bot: Principal = { kind: "bot", scope: "support" };
const member: Principal = { kind: "member", auth: { machineId: "m", login: "abdout", profile: { login: "abdout" } } as unknown as MachineAuth };

beforeEach(() => {
  searchChunks.mockClear();
  readPath.mockClear();
});

describe("scope filtering", () => {
  it("bots read only support + public chunks; members read all", () => {
    expect(allowedScopes(bot).sort()).toEqual(["public", "support"]);
    expect(allowedScopes(member).sort()).toEqual(["public", "support", "team"]);
  });
  it("bots see only the knowledge tools; members see everything", () => {
    expect(toolsFor(bot).map((t) => t.name)).toEqual(["search_knowledge", "read_doc", "search_kb", "find_route", "search_code", "get_video"]);
    expect(toolsFor(member).map((t) => t.name)).toEqual(["search_knowledge", "read_doc", "company_state", "my_tasks", "team", "propose_fact", "open_issues", "crm", "deploys", "hogwarts_price", "search_kb", "find_route", "search_code", "get_video", "list_cases", "get_case", "open_case"]);
  });
  it("a bot calling a team tool gets an unknown-tool error", async () => {
    for (const name of ["company_state", "my_tasks", "team", "propose_fact", "open_issues", "crm", "deploys", "hogwarts_price"]) await expect(createServer(bot).callTool(name, {})).rejects.toThrow();
  });
  it("searches pass the principal's scopes to the store", async () => {
    await createServer(bot).callTool("search_knowledge", { query: "رسوم", limit: 3 });
    expect(searchChunks).toHaveBeenLastCalledWith({ query: "رسوم", scopes: ["support", "public"], area: undefined, limit: 3 });
    await createServer(member).callTool("search_knowledge", { query: "x", scope: "memory" });
    expect(searchChunks.mock.lastCall?.[0]).toMatchObject({ scopes: ["public", "support", "team"], area: "memory", limit: 5 });
    await createServer(bot).callTool("read_doc", { path: "a.md" });
    expect(readPath).toHaveBeenLastCalledWith("a.md", ["support", "public"]);
  });
  it("bad arguments are a tool error, not a throw", async () => {
    const r = await createServer(member).callTool("search_knowledge", { query: "", limit: 99 });
    expect(r.isError).toBe(true);
  });
});
