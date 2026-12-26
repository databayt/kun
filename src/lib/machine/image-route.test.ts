import { beforeEach, describe, expect, it, vi } from "vitest";

const run = vi.fn();
let login = "";

vi.mock("@/lib/machine/auth", () => ({
  authenticate: async () => ({ login }),
  isResponse: (x: unknown) => x instanceof Response,
  json: (body: unknown, status = 200) => Response.json(body, { status }),
  readBody: async () => ({ prompt: "a red door" }),
}));
vi.mock("@/lib/machine/front-store", () => ({ prismaFrontStore: {} }));
vi.mock("@/lib/machine/image", () => ({ IMAGE_STATUS: { unavailable: 503 }, runImage: (...a: unknown[]) => run(...a) }));

import { POST } from "@/app/api/machine/image/route";

const post = () => POST(new Request("http://test/api/machine/image", { method: "POST" }));

describe("who may spend the team's picture money", () => {
  beforeEach(() => {
    run.mockReset().mockResolvedValue({ ok: true });
  });

  it("refuses a registered computer with no team profile, before any money is held", async () => {
    login = "some-stranger";
    expect((await post()).status).toBe(503);
    expect(run).not.toHaveBeenCalled();
  });

  it("serves a person with a profile", async () => {
    login = "samia";
    expect((await post()).status).toBe(200);
    expect(run).toHaveBeenCalledOnce();
  });
});
