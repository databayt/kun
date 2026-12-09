import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/social-credentials", () => ({
  freshAccessToken: vi.fn(async () => ({ ok: true, accessToken: "tok", accountId: "UC1", scopes: "" })),
}));

import { sendYouTubePost, youtubeTitle } from "@/lib/youtube";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("youtube adapter", () => {
  let spy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    spy = vi.fn();
    globalThis.fetch = spy as unknown as typeof fetch;
  });

  it("starts a resumable session then PUTs the streamed video", async () => {
    spy
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "video/mp4", "content-length": "3" } }))
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { location: "https://up.google/session" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "vid1" }), { status: 200 }));
    const out = await sendYouTubePost({
      product: "balqalam",
      text: "Title line\nlong description",
      mediaUrls: ["https://c/a.mp4"],
    });
    expect(out).toEqual({ ok: true, externalId: "vid1" });
    const [startUrl, startInit] = spy.mock.calls[1] as [string, RequestInit];
    expect(startUrl).toContain("uploadType=resumable");
    const meta = JSON.parse(startInit.body as string);
    expect(meta.snippet.title).toBe("Title line");
    expect(meta.snippet.description).toBe("Title line\nlong description");
    expect(spy.mock.calls[2][0]).toBe("https://up.google/session");
  });

  it("refuses text-only and image posts", async () => {
    const t = await sendYouTubePost({ product: "balqalam", text: "x" });
    const i = await sendYouTubePost({ product: "balqalam", text: "x", mediaUrls: ["https://c/a.png"] });
    expect(t.error).toMatch(/video is required/);
    expect(i.ok).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("caps the title at 100 characters", () => {
    expect(youtubeTitle("\n  " + "ب".repeat(150))).toHaveLength(100);
  });
});
