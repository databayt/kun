import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/social-credentials", () => ({
  freshAccessToken: vi.fn(async () => ({ ok: true, accessToken: "tok", accountId: "o1", scopes: "" })),
}));

import { choosePrivacy, sendTikTokPost } from "@/lib/tiktok";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.TIKTOK_APP_AUDITED;
  vi.restoreAllMocks();
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const OPTIONS = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"];

describe("tiktok adapter", () => {
  let spy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    spy = vi.fn();
    globalThis.fetch = spy as unknown as typeof fetch;
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("queries creator_info then posts PULL_FROM_URL with SELF_ONLY when unaudited", async () => {
    spy
      .mockResolvedValueOnce(json({ data: { privacy_level_options: OPTIONS }, error: { code: "ok" } }))
      .mockResolvedValueOnce(json({ data: { publish_id: "v_pub_1" }, error: { code: "ok" } }));
    const out = await sendTikTokPost({ product: "mkan", text: "cap", mediaUrls: ["https://c/a.mp4"] });
    expect(out).toEqual({ ok: true, externalId: "v_pub_1" });
    expect(spy.mock.calls[0][0]).toBe("https://open.tiktokapis.com/v2/post/publish/creator_info/query/");
    const body = JSON.parse((spy.mock.calls[1][1] as RequestInit).body as string);
    expect(body.post_info.privacy_level).toBe("SELF_ONLY");
    expect(body.source_info).toEqual({ source: "PULL_FROM_URL", video_url: "https://c/a.mp4" });
  });

  it("uses public once audited and offered", () => {
    expect(choosePrivacy(OPTIONS, true)).toBe("PUBLIC_TO_EVERYONE");
    expect(choosePrivacy(OPTIONS, false)).toBe("SELF_ONLY");
    expect(choosePrivacy(["FOLLOWER_OF_CREATOR"], true)).toBeNull();
  });

  it("refuses text-only and image posts without any request", async () => {
    const t = await sendTikTokPost({ product: "mkan", text: "x" });
    const i = await sendTikTokPost({ product: "mkan", text: "x", mediaUrls: ["https://c/a.png"] });
    expect(t.error).toMatch(/video is required/);
    expect(i.ok).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("surfaces a TikTok error code", async () => {
    spy
      .mockResolvedValueOnce(json({ data: { privacy_level_options: OPTIONS }, error: { code: "ok" } }))
      .mockResolvedValueOnce(json({ error: { code: "url_ownership_unverified", message: "verify" } }, 403));
    const out = await sendTikTokPost({ product: "mkan", text: "x", mediaUrls: ["https://c/a.mp4"] });
    expect(out.error).toBe("url_ownership_unverified: verify");
  });
});
