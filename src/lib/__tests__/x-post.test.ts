import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/social-credentials", () => ({
  freshAccessToken: vi.fn(async () => ({ ok: true, accessToken: "tok", accountId: "u1", scopes: "" })),
}));

import { sendXPost, tweetLength } from "@/lib/x";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe("x adapter", () => {
  let spy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    spy = vi.fn();
    globalThis.fetch = spy as unknown as typeof fetch;
  });

  it("posts text and returns the tweet id", async () => {
    spy.mockResolvedValueOnce(json({ data: { id: "99" } }, 201));
    const out = await sendXPost({ product: "databayt", text: "hi" });
    expect(out).toEqual({ ok: true, externalId: "99" });
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.x.com/2/tweets");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("uploads images through /2/media/upload and attaches media_ids", async () => {
    spy
      .mockResolvedValueOnce(new Response(new Uint8Array([1]), { headers: { "content-type": "image/png" } }))
      .mockResolvedValueOnce(json({ data: { id: "m1" } }))
      .mockResolvedValueOnce(json({ data: { id: "7" } }, 201));
    const out = await sendXPost({ product: "databayt", text: "pic", mediaUrls: ["https://c/a.png"] });
    expect(out.ok).toBe(true);
    expect(spy.mock.calls[1][0]).toBe("https://api.x.com/2/media/upload");
    expect(JSON.parse((spy.mock.calls[2][1] as RequestInit).body as string).media.media_ids).toEqual(["m1"]);
  });

  it("refuses video and over-long text with no request", async () => {
    const v = await sendXPost({ product: "databayt", text: "x", mediaUrls: ["https://c/a.mp4"] });
    const long = await sendXPost({ product: "databayt", text: "a".repeat(281) });
    expect(v.error).toMatch(/video upload is not built/);
    expect(long.error).toMatch(/280/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("counts links as 23 characters", () => {
    expect(tweetLength(`see https://example.com/${"a".repeat(200)}`)).toBe(4 + 23);
  });
});
