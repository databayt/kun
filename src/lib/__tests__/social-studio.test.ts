import { beforeEach, describe, expect, it, vi } from "vitest";

// The TikTok Studio lane (kun#362). The database is mocked — these tests never reach Neon — so they pin the
// WHEREs the code sends (the claim races on exactly those) and the state each report writes.

const find = vi.fn();
const findOne = vi.fn();
const update = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    socialVariant: {
      findMany: (a: unknown) => find(a),
      findUnique: (a: unknown) => findOne(a),
      updateMany: (a: unknown) => update(a),
    },
  },
}));
const review = vi.fn(async () => ({ ok: true }));
vi.mock("@/lib/social-review", () => ({
  sendReview: (...a: unknown[]) => review(...(a as [])),
}));

import {
  STUDIO_MAX_ATTEMPTS,
  idFromUrl,
  isHeld,
  listStudioDue,
  studioAction,
  studioBackoffMs,
} from "@/lib/social-studio";

const VIDEO = "https://cdn.databayt.org/balqalam/reel/launch.mp4";
const row = (o: Record<string, unknown> = {}) => ({
  id: "v1",
  channel: "tiktok",
  status: "scheduled",
  text: "كلمنا https://balqalam.com/ar",
  mediaUrl: null,
  mediaUrls: [VIDEO],
  scheduledFor: new Date("2026-12-12T10:00:00.000Z"),
  attempts: 0,
  result: null,
  piece: { brand: "balqalam", aiGenerated: false },
  ...o,
});

beforeEach(() => {
  for (const m of [find, findOne, update, review]) m.mockReset();
  review.mockResolvedValue({ ok: true });
  update.mockResolvedValue({ count: 1 });
});

describe("listStudioDue", () => {
  it("asks for this brand's due scheduled tiktok rows only", async () => {
    find.mockResolvedValue([row()]);
    const out = await listStudioDue("balqalam", "tiktok");
    expect(out.ok).toBe(true);
    const where = find.mock.calls[0][0].where;
    expect(where.status).toBe("scheduled");
    expect(where.channel).toBe("tiktok");
    expect(where.piece).toEqual({ brand: "balqalam" });
    expect(where.scheduledFor.lte).toBeInstanceOf(Date);
  });

  it("returns id, shaped text, media and time; the single video is flagged", async () => {
    find.mockResolvedValue([row()]);
    const [v] = (await listStudioDue("balqalam", "tiktok")).variants!;
    expect(v).toMatchObject({
      id: "v1",
      brand: "balqalam",
      mediaUrls: [VIDEO],
      video: true,
      scheduledFor: "2026-12-12T10:00:00.000Z",
    });
    // the caption is what deliverPost's per-channel shaping gives TikTok (links kept, UTM-tagged)
    expect(v.text).toContain("utm_source=tiktok");
  });

  it("flags an image set as not a video, and falls back to the legacy single-media column", async () => {
    find.mockResolvedValue([
      row({
        id: "a",
        mediaUrls: [
          "https://cdn.databayt.org/a.png",
          "https://cdn.databayt.org/b.png",
        ],
      }),
      row({ id: "b", mediaUrls: [], mediaUrl: VIDEO }),
    ]);
    const out = (await listStudioDue("balqalam", "tiktok")).variants!;
    expect(out.find((v) => v.id === "a")!.video).toBe(false);
    expect(out.find((v) => v.id === "b")).toMatchObject({
      video: true,
      mediaUrls: [VIDEO],
    });
  });

  it("holds back a row whose last send may have posted, and says so", async () => {
    find.mockResolvedValue([
      row({ id: "ok" }),
      row({
        id: "u",
        result: "unknown: Post clicked — look at the TikTok account",
      }),
      row({ id: "r", result: "reaped: returned to schedule" }),
      row({ id: "e", result: "caption did not take" }),
    ]);
    const out = await listStudioDue("balqalam", "tiktok");
    expect(out.variants!.map((v) => v.id)).toEqual(["ok", "e"]);
    expect(out.held!.map((h) => h.id)).toEqual(["u", "r"]);
  });

  it("refuses an unknown brand and any channel but tiktok", async () => {
    expect((await listStudioDue("nope", "tiktok")).ok).toBe(false);
    expect((await listStudioDue(null, "tiktok")).ok).toBe(false);
    expect((await listStudioDue("balqalam", "facebook")).ok).toBe(false);
    expect(find).not.toHaveBeenCalled();
  });

  it("answers an internal failure without leaking it", async () => {
    find.mockRejectedValue(new Error("connection string postgres://secret"));
    const out = await listStudioDue("balqalam", "tiktok");
    expect(out).toMatchObject({ ok: false, internal: true });
    expect(JSON.stringify(out)).not.toContain("secret");
  });
});

describe("claim", () => {
  it("is one conditional update with status scheduled in the WHERE, and bumps attempts", async () => {
    findOne.mockResolvedValue(row({ status: "publishing", attempts: 1 }));
    const out = await studioAction({ action: "claim", id: "v1" });
    expect(out.ok).toBe(true);
    expect(out.variant!.id).toBe("v1");
    expect(update).toHaveBeenCalledTimes(1);
    const arg = update.mock.calls[0][0];
    expect(arg.where).toMatchObject({
      id: "v1",
      status: "scheduled",
      channel: { in: ["tiktok"] },
    });
    expect(arg.where.scheduledFor.lte).toBeInstanceOf(Date);
    expect(arg.data).toMatchObject({
      status: "publishing",
      attempts: { increment: 1 },
    });
  });

  it("the WHERE also excludes held rows without dropping NULL results", async () => {
    findOne.mockResolvedValue(row());
    await studioAction({ action: "claim", id: "v1" });
    const or = update.mock.calls[0][0].where.OR;
    expect(or[0]).toEqual({ result: null });
    expect(JSON.stringify(or[1])).toContain("unknown:");
    expect(JSON.stringify(or[1])).toContain("reaped");
  });

  it("a lost race is a conflict and returns no variant", async () => {
    update.mockResolvedValue({ count: 0 });
    const out = await studioAction({ action: "claim", id: "v1" });
    expect(out).toMatchObject({ ok: false, conflict: true });
    expect(out.variant).toBeUndefined();
    expect(findOne).not.toHaveBeenCalled();
  });

  it("rejects a malformed body before touching the database", async () => {
    for (const bad of [
      undefined,
      null,
      {},
      { action: "claim" },
      { action: "claim", id: "" },
      { action: "nuke", id: "v1" },
    ]) {
      expect((await studioAction(bad)).ok).toBe(false);
    }
    expect(update).not.toHaveBeenCalled();
  });
});

describe("report", () => {
  const sent = (o: Record<string, unknown> = {}) =>
    row({ status: "publishing", attempts: 1, ...o });

  it("ok → published with the post id taken from the url", async () => {
    findOne.mockResolvedValue(sent());
    const out = await studioAction({
      action: "report",
      id: "v1",
      ok: true,
      url: "https://www.tiktok.com/@balqalam/video/7312345678901234567",
    });
    expect(out).toMatchObject({ ok: true, status: "published" });
    const arg = update.mock.calls[0][0];
    expect(arg.where).toEqual({ id: "v1", status: "publishing" });
    expect(arg.data).toMatchObject({
      status: "published",
      result: "ok",
      externalId: "7312345678901234567",
    });
    expect(arg.data.publishedAt).toBeInstanceOf(Date);
  });

  it("ok without a url keeps the note (the Studio screenshot path) in result", async () => {
    findOne.mockResolvedValue(sent());
    await studioAction({
      action: "report",
      id: "v1",
      ok: true,
      note: "screenshot /tmp/x.upload.png",
    });
    const data = update.mock.calls[0][0].data;
    expect(data.result).toBe("ok: screenshot /tmp/x.upload.png");
    expect(data.externalId).toBeUndefined();
  });

  it("a failure with attempts left goes back to the queue with the drain's backoff", async () => {
    findOne.mockResolvedValue(sent({ attempts: 1 }));
    const before = Date.now();
    const out = await studioAction({
      action: "report",
      id: "v1",
      ok: false,
      error: "the caption editor never appeared",
    });
    expect(out).toMatchObject({ ok: true, status: "scheduled" });
    const data = update.mock.calls[0][0].data;
    expect(data).toMatchObject({
      status: "scheduled",
      result: "the caption editor never appeared",
    });
    expect(data.scheduledFor.getTime()).toBeGreaterThanOrEqual(
      before + studioBackoffMs(1),
    );
    expect(review).not.toHaveBeenCalled();
  });

  it("the last attempt fails the row and tells the team", async () => {
    findOne.mockResolvedValue(sent({ attempts: STUDIO_MAX_ATTEMPTS }));
    const out = await studioAction({
      action: "report",
      id: "v1",
      ok: false,
      error: "Studio lost the draft",
    });
    expect(out).toMatchObject({ ok: true, status: "failed" });
    expect(update.mock.calls[0][0].data).toEqual({
      status: "failed",
      result: "Studio lost the draft",
    });
    expect(review).toHaveBeenCalledTimes(1);
  });

  it("unknown never retries: failed with an unknown: note even with attempts left", async () => {
    findOne.mockResolvedValue(sent({ attempts: 1 }));
    const out = await studioAction({
      action: "report",
      id: "v1",
      ok: false,
      unknown: true,
      error: "no confirmation after Post",
    });
    expect(out).toMatchObject({ ok: true, status: "failed" });
    const data = update.mock.calls[0][0].data;
    expect(data.status).toBe("failed");
    expect(data.result.startsWith("unknown:")).toBe(true);
    expect(data.scheduledFor).toBeUndefined();
    expect(isHeld(data.result)).toBe(true);
    expect(review).toHaveBeenCalledTimes(1);
  });

  it("a report for a row no longer publishing is a conflict (reaped, or reported twice)", async () => {
    findOne.mockResolvedValue(sent());
    update.mockResolvedValue({ count: 0 });
    const out = await studioAction({ action: "report", id: "v1", ok: true });
    expect(out).toMatchObject({ ok: false, conflict: true });
    expect(review).not.toHaveBeenCalled();
  });

  it("refuses a variant that is not a studio channel, and a missing one", async () => {
    findOne.mockResolvedValue(sent({ channel: "facebook" }));
    expect(
      (await studioAction({ action: "report", id: "v1", ok: true })).ok,
    ).toBe(false);
    findOne.mockResolvedValue(null);
    expect(
      (await studioAction({ action: "report", id: "zz", ok: true })).ok,
    ).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it("a failing notice never undoes the write", async () => {
    findOne.mockResolvedValue(sent({ attempts: STUDIO_MAX_ATTEMPTS }));
    review.mockRejectedValue(new Error("slack down"));
    const out = await studioAction({
      action: "report",
      id: "v1",
      ok: false,
      error: "x",
    });
    expect(out).toMatchObject({ ok: true, status: "failed" });
  });
});

describe("helpers", () => {
  it("idFromUrl reads a TikTok video id", () => {
    expect(
      idFromUrl("https://www.tiktok.com/@b/video/7312345678901234567?x=1"),
    ).toBe("7312345678901234567");
    expect(idFromUrl("https://example.com")).toBeUndefined();
    expect(idFromUrl(undefined)).toBeUndefined();
  });
  it("backoff is 5 then 25 minutes", () => {
    expect(studioBackoffMs(1)).toBe(5 * 60_000);
    expect(studioBackoffMs(2)).toBe(25 * 60_000);
  });
});
