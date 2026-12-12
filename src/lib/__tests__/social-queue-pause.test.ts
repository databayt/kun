import { beforeEach, describe, expect, it, vi } from "vitest";

const { socialVariant } = vi.hoisted(() => ({
  socialVariant: { updateMany: vi.fn(), findUnique: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: { socialVariant } }));
import { changeQueue, resumeTime } from "@/lib/social-core";

const actor = { login: "abdout" };

beforeEach(() => {
  socialVariant.updateMany.mockReset();
  socialVariant.findUnique.mockReset();
});

describe("resumeTime", () => {
  const now = new Date("2027-01-01T10:00:00Z");
  it("keeps a time that is still ahead", () => {
    expect(resumeTime(new Date("2027-01-01T12:00:00Z"), now)).toBeUndefined();
  });
  it("moves a past or missing time just ahead of now", () => {
    const at = new Date("2027-01-01T10:02:00Z");
    expect(resumeTime(new Date("2026-12-30T00:00:00Z"), now)).toEqual(at);
    expect(resumeTime(null, now)).toEqual(at);
  });
});

describe("changeQueue pause / resume / date", () => {
  it("pause only matches a scheduled row, so a published post is refused", async () => {
    socialVariant.updateMany.mockResolvedValueOnce({ count: 0 });
    socialVariant.findUnique.mockResolvedValueOnce({ status: "published", result: null });
    const r = await changeQueue({ op: "pause", id: "v1" }, actor);
    expect(r.ok).toBe(false);
    expect(socialVariant.updateMany.mock.calls[0][0].where.status).toBe("scheduled");
    expect(socialVariant.updateMany.mock.calls[0][0].data).toEqual({ status: "paused" });
  });

  it("resume refuses a row that is not paused", async () => {
    socialVariant.findUnique.mockResolvedValueOnce({ status: "scheduled", scheduledFor: null });
    const r = await changeQueue({ op: "resume", id: "v1" }, actor);
    expect(r.ok).toBe(false);
    expect(socialVariant.updateMany).not.toHaveBeenCalled();
  });

  it("resume returns a paused row to scheduled", async () => {
    socialVariant.findUnique
      .mockResolvedValueOnce({ status: "paused", scheduledFor: new Date(Date.now() + 3_600_000) })
      .mockResolvedValueOnce({ pieceId: "p1" });
    socialVariant.updateMany.mockResolvedValue({ count: 1 });
    const r = await changeQueue({ op: "resume", id: "v1" }, actor);
    expect(r.ok).toBe(true);
    expect(socialVariant.updateMany.mock.calls[0][0].where.status).toBe("paused");
    expect(socialVariant.updateMany.mock.calls[0][0].data.status).toBe("scheduled");
  });

  it("date refuses a time under two minutes ahead", async () => {
    const r = await changeQueue({ op: "date", id: "v1", at: new Date().toISOString() }, actor);
    expect(r.ok).toBe(false);
    expect(socialVariant.updateMany).not.toHaveBeenCalled();
  });

  it("edit rejects a bad media link", async () => {
    const r = await changeQueue(
      { op: "edit", kind: "scheduled", id: "v1", text: "hi", mediaUrls: ["nope"] },
      actor,
    );
    expect(r.ok).toBe(false);
  });
});
