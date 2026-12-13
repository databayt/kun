import { beforeEach, describe, expect, it, vi } from "vitest";

const findUnique = vi.fn();
vi.mock("@/lib/db", () => ({ db: { machine: { findUnique: (a: unknown) => findUnique(a) } } }));
vi.mock("@/lib/social-core", () => ({ socialStatus: (r: { ok: boolean }) => (r.ok ? 200 : 400) }));

import { canUseMarketing, socialAuth, socialJson } from "./social-route";
import { forgetMachines, sha256Hex } from "./auth";

const req = (token?: string) => new Request("http://x/api/machine/social/config", { headers: token ? { authorization: `Bearer ${token}` } : {} });
const machine = (departments: string[]) => ({ id: "m1", login: "ali", name: "Ali", os: "mac", github: "ali", department: null, departments });

beforeEach(() => {
  findUnique.mockReset();
  forgetMachines();
});

describe("socialAuth", () => {
  it("401 without a token and for an unknown token", async () => {
    findUnique.mockResolvedValue(null);
    for (const t of [undefined, "nope"]) {
      const r = await socialAuth(req(t));
      expect(r).toBeInstanceOf(Response);
      expect((r as Response).status).toBe(401);
    }
  });
  it("403 forbidden without the marketing department", async () => {
    findUnique.mockResolvedValue(machine(["sales"]));
    const r = (await socialAuth(req("tok"))) as Response;
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ error: "forbidden" });
    expect(findUnique.mock.calls[0][0].where.tokenHash).toBe(await sha256Hex("tok"));
  });
  it("passes a marketing machine with its login", async () => {
    findUnique.mockResolvedValue(machine(["marketing"]));
    const r = await socialAuth(req("tok"));
    expect(r).not.toBeInstanceOf(Response);
    expect((r as { login: string }).login).toBe("ali");
  });
});

describe("canUseMarketing / socialJson", () => {
  it("reads the department list", () => {
    expect(canUseMarketing({ departments: ["marketing"] } as never)).toBe(true);
    expect(canUseMarketing({ departments: ["sales"] } as never)).toBe(false);
  });
  it("answers the core result with no-store", async () => {
    const r = socialJson({ ok: true });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
});
