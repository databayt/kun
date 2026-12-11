import { beforeEach, describe, expect, it, vi } from "vitest";

const variantFind = vi.fn();
const variantUpdateMany = vi.fn();
const variantUpdate = vi.fn();
const deliver = vi.fn();
const lookup = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    socialVariant: {
      findMany: (a: { where: { status: string } }) => variantFind(a),
      updateMany: (a: unknown) => variantUpdateMany(a),
      update: (a: unknown) => variantUpdate(a),
    },
    socialDraftRequest: { updateMany: vi.fn(async () => ({ count: 0 })) },
  },
}));
vi.mock("@/lib/cron-auth", () => ({ isAuthorizedBearer: () => true }));
vi.mock("@/lib/social-review", () => ({ sendReview: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/social-publish", () => ({
  deliverPost: (a: unknown) => deliver(a),
  lookupFacebookVideo: (...a: unknown[]) => lookup(...a),
}));

import { GET } from "../route";
import { VIDEO_SETTLE_MS, unknownMark } from "@/lib/social-reap";

const MIN = 60_000;
const row = (over: Record<string, unknown> = {}) => ({
  id: "v1",
  channel: "facebook",
  text: "caption",
  mediaUrls: ["https://cdn.example/clip.mp4"],
  mediaUrl: null,
  status: "scheduled",
  attempts: 0,
  result: null,
  scheduledFor: new Date(Date.now() - MIN),
  updatedAt: new Date(Date.now() - 45 * MIN),
  piece: { brand: "balqalam" },
  ...over,
});

/** `due` is what the scheduled query returns; `stuck` what the reaper finds. */
function setup(due: unknown[], stuck: unknown[] = []) {
  variantFind.mockImplementation(async (a: { where: { status: string } }) => (a.where.status === "publishing" ? stuck : due));
}
const run = async () => (await GET(new Request("http://x/api/social/drain"))).json();
const lastUpdate = () => variantUpdate.mock.calls.at(-1)![0];

beforeEach(() => {
  process.env.CRON_SECRET = "s";
  for (const m of [variantFind, variantUpdateMany, variantUpdate, deliver, lookup]) m.mockReset();
  variantUpdateMany.mockResolvedValue({ count: 1 });
  variantUpdate.mockResolvedValue({});
});

describe("drain: a video send with no answer", () => {
  it("is not retried: it goes back to the schedule, marked, after the settle delay", async () => {
    setup([row()]);
    deliver.mockResolvedValue({ ok: false, unknown: true, error: "facebook: unknown: timed out", results: [{ channel: "facebook", ok: false, unknown: true }] });
    await run();
    const u = lastUpdate();
    expect(u.data.status).toBe("scheduled");
    expect(u.data.result).toMatch(/^unknown: video sent at /);
    const gap = u.data.scheduledFor.getTime() - Date.now();
    expect(gap).toBeGreaterThan(VIDEO_SETTLE_MS - 5_000);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it("on the last attempt still waits for its Page check instead of failing", async () => {
    setup([row({ attempts: 2 })]);
    deliver.mockResolvedValue({ ok: false, unknown: true, error: "unknown: x", results: [{ channel: "facebook", ok: false, unknown: true }] });
    await run();
    expect(lastUpdate().data.status).toBe("scheduled");
  });

  it("a Graph error reply still retries with backoff, as before", async () => {
    setup([row()]);
    deliver.mockResolvedValue({ ok: false, error: "facebook: (#100) bad file", results: [{ channel: "facebook", ok: false, error: "(#100) bad file" }] });
    await run();
    expect(lastUpdate().data.status).toBe("scheduled");
    expect(lastUpdate().data.result).toBe("facebook: (#100) bad file");
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe("drain: the Page check before any retry of an unclear video", () => {
  const marked = (agoMin: number, over: Record<string, unknown> = {}) =>
    row({ attempts: 1, result: unknownMark(Date.now() - agoMin * MIN, "timed out"), ...over });

  it("found -> published with that id, nothing resent, no attempt spent", async () => {
    setup([marked(15)]);
    lookup.mockResolvedValue({ status: "found", id: "fb-9" });
    await run();
    expect(deliver).not.toHaveBeenCalled();
    expect(lastUpdate().data).toMatchObject({ status: "published", externalId: "fb-9" });
    expect(variantUpdateMany.mock.calls[0][0].data.attempts).toBeUndefined();
  });

  it("absent after the settle delay -> a real retry", async () => {
    setup([marked(15)]);
    lookup.mockResolvedValue({ status: "absent" });
    deliver.mockResolvedValue({ ok: true, results: [{ channel: "facebook", ok: true, externalId: "n1" }] });
    await run();
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(lastUpdate().data).toMatchObject({ status: "published", externalId: "n1" });
  });

  it("absent too early -> wait, nothing resent", async () => {
    setup([marked(2)]);
    lookup.mockResolvedValue({ status: "absent" });
    await run();
    expect(deliver).not.toHaveBeenCalled();
    expect(lastUpdate().data.status).toBe("scheduled");
  });

  it("ambiguous -> failed with a note for a person, nothing resent", async () => {
    setup([marked(15)]);
    lookup.mockResolvedValue({ status: "ambiguous", reason: "several matching videos" });
    await run();
    expect(deliver).not.toHaveBeenCalled();
    expect(lastUpdate().data.status).toBe("failed");
    expect(lastUpdate().data.result).toMatch(/look there before sending again/);
  });

  it("lookup failed -> failed, nothing resent", async () => {
    setup([marked(15)]);
    lookup.mockResolvedValue({ status: "error", reason: "timeout" });
    await run();
    expect(deliver).not.toHaveBeenCalled();
    expect(lastUpdate().data.status).toBe("failed");
  });

  it("absent with the attempts spent -> failed, not a fourth send", async () => {
    setup([marked(15, { attempts: 3 })]);
    lookup.mockResolvedValue({ status: "absent" });
    await run();
    expect(deliver).not.toHaveBeenCalled();
    expect(lastUpdate().data.status).toBe("failed");
  });

  it("a photo row is never checked or held", async () => {
    setup([row({ mediaUrls: ["https://cdn.example/a.png"], result: unknownMark(Date.now() - 20 * MIN, "x") })]);
    deliver.mockResolvedValue({ ok: true, results: [{ channel: "facebook", ok: true }] });
    await run();
    expect(lookup).not.toHaveBeenCalled();
    expect(deliver).toHaveBeenCalledTimes(1);
  });
});

describe("reaper: video rows stuck in publishing", () => {
  it("a reaped video goes back to the schedule carrying the attempt start, not a blind retry", async () => {
    const claimed = new Date(Date.now() - 45 * MIN);
    setup([], [row({ status: "publishing", attempts: 1, updatedAt: claimed })]);
    await run();
    const data = variantUpdateMany.mock.calls[0][0].data;
    expect(data.status).toBe("scheduled");
    expect(data.result).toContain(claimed.toISOString());
  });

  it("a reaped photo keeps the old behaviour", async () => {
    setup([], [row({ status: "publishing", attempts: 1, mediaUrls: ["https://cdn.example/a.png"] })]);
    await run();
    expect(variantUpdateMany.mock.calls[0][0].data.result).toBe("reaped: returned to schedule");
  });

  it("a reaped video with the budget spent is still checked, not failed blind", async () => {
    setup([], [row({ status: "publishing", attempts: 3 })]);
    await run();
    expect(variantUpdateMany.mock.calls[0][0].data.status).toBe("scheduled");
  });
});

describe("drain: an Instagram publish with no answer", () => {
  it("is never resent: failed with an unknown note", async () => {
    setup([row({ channel: "instagram", mediaUrls: ["https://cdn.example/a.jpg", "https://cdn.example/b.jpg"] })]);
    deliver.mockResolvedValue({ ok: false, unknown: true, error: "network down", results: [] });
    const out = await run();
    expect(out.results[0]).toMatchObject({ channel: "instagram", status: "failed" });
    expect(lastUpdate().data.status).toBe("failed");
    expect(lastUpdate().data.result).toMatch(/^unknown:/);
    expect(deliver).toHaveBeenCalledTimes(1);
  });
});
