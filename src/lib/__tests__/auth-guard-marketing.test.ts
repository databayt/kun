import { beforeEach, describe, expect, it, vi } from "vitest";

const current = vi.fn();
vi.mock("@/components/auth/auth", () => ({
  currentContributor: () => current(),
  requireContributor: async () => Boolean(await current()),
}));

import { requireMarketing } from "@/lib/auth-guard";

describe("requireMarketing", () => {
  beforeEach(() => current.mockReset());

  it("refuses a visitor who is not signed in", async () => {
    current.mockResolvedValue(undefined);
    expect(await requireMarketing()).toBe(false);
  });

  it("allows a contributor whose profile lists marketing", async () => {
    current.mockResolvedValue({ id: "abdout" });
    expect(await requireMarketing()).toBe(true);
  });

  it("refuses a contributor outside marketing", async () => {
    current.mockResolvedValue({ id: "sedon" });
    expect(await requireMarketing()).toBe(false);
  });

  it("fails closed when the contributor has no team profile", async () => {
    current.mockResolvedValue({ id: "nobody" });
    expect(await requireMarketing()).toBe(false);
  });
});
