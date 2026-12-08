import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A video send that gets no answer is UNKNOWN, not failed: Facebook may have
// accepted the file. Only a Graph error reply is a real failure.

import { findFacebookVideo, sendFacebookVideo } from "@/lib/facebook";
import {
  VIDEO_SETTLE_MS,
  parseUnknownMark,
  unknownMark,
  videoCheckDecision,
} from "@/lib/social-reap";

const realFetch = globalThis.fetch;
const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  process.env.FACEBOOK_PAGE_ID_BALQALAM = "1";
  process.env.FACEBOOK_PAGE_ACCESS_TOKEN_BALQALAM = "tok";
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe("sendFacebookVideo", () => {
  it("a timeout is unknown, never a plain failure", async () => {
    fetchMock.mockRejectedValue(new DOMException("The operation timed out", "TimeoutError"));
    const r = await sendFacebookVideo("t", "https://x/v.mp4", "balqalam");
    expect(r.ok).toBe(false);
    expect(r.unknown).toBe(true);
    expect(r.error).toMatch(/check the page/);
  });
  it("a dropped connection is unknown", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expect((await sendFacebookVideo("t", "https://x/v.mp4", "balqalam")).unknown).toBe(true);
  });
  it("a Graph error reply is a real failure and stays retryable", async () => {
    fetchMock.mockResolvedValue(json({ error: { message: "(#100) bad file" } }, 400));
    const r = await sendFacebookVideo("t", "https://x/v.mp4", "balqalam");
    expect(r).toEqual({ ok: false, error: "(#100) bad file" });
    expect(r.unknown).toBeUndefined();
  });
  it("success carries the id", async () => {
    fetchMock.mockResolvedValue(json({ id: "77" }));
    expect(await sendFacebookVideo("t", "https://x/v.mp4", "balqalam")).toEqual({ ok: true, externalId: "77" });
  });
});

describe("findFacebookVideo", () => {
  const since = Date.parse("2026-12-08T10:00:00Z");
  const at = (min: number) => new Date(since + min * 60_000).toISOString();
  const list = (data: unknown[]) => fetchMock.mockResolvedValue(json({ data }));

  it("found: one video since the attempt with the same description", async () => {
    list([{ id: "9", description: "caption\r\n", created_time: at(1) }, { id: "8", description: "caption", created_time: at(-120) }]);
    expect(await findFacebookVideo("caption", since, "balqalam")).toEqual({ status: "found", id: "9" });
  });
  it("absent: no video at all since the attempt", async () => {
    list([{ id: "8", description: "caption", created_time: at(-120) }]);
    expect(await findFacebookVideo("caption", since, "balqalam")).toEqual({ status: "absent" });
  });
  it("ambiguous: a new video whose text does not match (Facebook may have changed ours)", async () => {
    list([{ id: "7", description: "Caption ", created_time: at(2) }]);
    expect((await findFacebookVideo("caption", since, "balqalam")).status).toBe("ambiguous");
  });
  it("ambiguous: a new video with no description yet", async () => {
    list([{ id: "9", created_time: at(1) }]);
    expect((await findFacebookVideo("caption", since, "balqalam")).status).toBe("ambiguous");
  });
  it("ambiguous: two matches", async () => {
    list([{ id: "9", description: "caption", created_time: at(1) }, { id: "10", description: "caption", created_time: at(2) }]);
    expect((await findFacebookVideo("caption", since, "balqalam")).status).toBe("ambiguous");
  });
  it("ambiguous: a full page that never reaches back before the attempt", async () => {
    list(Array.from({ length: 25 }, (_, i) => ({ id: String(i), description: "z", created_time: at(i + 1) })));
    expect((await findFacebookVideo("caption", since, "balqalam")).status).toBe("ambiguous");
  });
  it("error: a Graph error or a timeout is a failed lookup, not absent", async () => {
    fetchMock.mockResolvedValue(json({ error: { message: "nope" } }, 400));
    expect((await findFacebookVideo("c", since, "balqalam")).status).toBe("error");
    fetchMock.mockRejectedValue(new Error("timeout"));
    expect((await findFacebookVideo("c", since, "balqalam")).status).toBe("error");
  });
});

describe("the check decision", () => {
  const start = Date.parse("2026-12-08T10:00:00Z");
  it("remembers when the attempt began", () => {
    expect(parseUnknownMark(unknownMark(start, "x"))).toBe(start);
    expect(parseUnknownMark("unknown: the video may be on the page")).toBeNull();
    expect(parseUnknownMark(null)).toBeNull();
  });
  it("found -> published; absent -> wait until settled, then retry; the rest -> manual", () => {
    expect(videoCheckDecision({ status: "found", id: "9" }, start, start)).toEqual({ action: "published", id: "9" });
    expect(videoCheckDecision({ status: "absent" }, start, start + 60_000)).toEqual({ action: "wait", until: new Date(start + VIDEO_SETTLE_MS) });
    expect(videoCheckDecision({ status: "absent" }, start, start + VIDEO_SETTLE_MS)).toEqual({ action: "retry" });
    expect(videoCheckDecision({ status: "ambiguous", reason: "r" }, start, start + 1e9).action).toBe("manual");
    expect(videoCheckDecision({ status: "error", reason: "r" }, start, start + 1e9).action).toBe("manual");
  });
});
