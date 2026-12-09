import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/social-credentials", () => ({
  freshAccessToken: vi.fn(async () => ({
    ok: true,
    accessToken: "tok",
    accountId: "5515715",
    scopes: "",
  })),
}));

import { escapeCommentary, sendLinkedInPost } from "@/lib/linkedin";
import { freshAccessToken } from "@/lib/social-credentials";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.clearAllMocks();
});

function res(body: unknown, init: ResponseInit = {}, bytes?: Uint8Array) {
  return new Response((bytes as unknown as BodyInit) ?? JSON.stringify(body), { status: 200, ...init });
}

describe("linkedin adapter", () => {
  let spy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    spy = vi.fn();
    globalThis.fetch = spy as unknown as typeof fetch;
  });

  it("posts text as the organization and returns x-restli-id", async () => {
    spy.mockResolvedValueOnce(
      res({}, { status: 201, headers: { "x-restli-id": "urn:li:share:1" } }),
    );
    const out = await sendLinkedInPost({ product: "balqalam", text: "hello" });
    expect(out).toEqual({ ok: true, externalId: "urn:li:share:1" });
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.linkedin.com/rest/posts");
    const h = init.headers as Record<string, string>;
    expect(h["X-Restli-Protocol-Version"]).toBe("2.0.0");
    expect(h["LinkedIn-Version"]).toMatch(/^\d{6}$/);
    const body = JSON.parse(init.body as string);
    expect(body.author).toBe("urn:li:organization:5515715");
    expect(body.content).toBeUndefined();
  });

  it("uploads a single image then references its urn", async () => {
    spy
      .mockResolvedValueOnce(res({}, {}, new Uint8Array([1, 2, 3]))) // download
      .mockResolvedValueOnce(
        res({ value: { uploadUrl: "https://up/x", image: "urn:li:image:A" } }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 201 })) // PUT
      .mockResolvedValueOnce(res({}, { status: 201, headers: { "x-restli-id": "p" } }));
    const out = await sendLinkedInPost({
      product: "balqalam",
      text: "x",
      mediaUrls: ["https://cdn/a.png"],
    });
    expect(out.ok).toBe(true);
    const post = JSON.parse((spy.mock.calls[3][1] as RequestInit).body as string);
    expect(post.content.media.id).toBe("urn:li:image:A");
  });

  it("refuses video and multi-image by name, without any request", async () => {
    const v = await sendLinkedInPost({ product: "mkan", text: "x", mediaUrls: ["https://c/a.mp4"] });
    const m = await sendLinkedInPost({ product: "mkan", text: "x", mediaUrls: ["https://c/a.png", "https://c/b.png"] });
    expect(v.ok).toBe(false);
    expect(m.error).toMatch(/one image/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("reports an unconnected brand instead of throwing", async () => {
    vi.mocked(freshAccessToken).mockResolvedValueOnce({ ok: false, error: "linkedin not connected for mkan" });
    const out = await sendLinkedInPost({ product: "mkan", text: "x" });
    expect(out).toEqual({ ok: false, error: "linkedin not connected for mkan" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("escapes reserved commentary characters but keeps hashtags", () => {
    expect(escapeCommentary("a (b) @c #tag")).toBe("a \\(b\\) \\@c #tag");
  });
});
