import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/social-credentials", () => ({
  freshAccessToken: vi.fn(async () => ({ ok: true, accessToken: "tok", accountId: "o1", scopes: "" })),
}));

import { choosePrivacy, fetchCreatorInfo, fetchPublishStatus, sendTikTokPost } from "@/lib/tiktok";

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

  const CREATOR = {
    data: {
      creator_nickname: "Mkan",
      privacy_level_options: OPTIONS,
      comment_disabled: false,
      duet_disabled: true,
      stitch_disabled: false,
      max_video_post_duration_sec: 600,
    },
    error: { code: "ok" },
  };
  const OPTS = {
    privacy_level: "SELF_ONLY" as const,
    disable_comment: true,
    disable_duet: false,
    disable_stitch: true,
    brand_content_toggle: false,
    brand_organic_toggle: true,
  };

  it("sends the creator's own choices in post_info, forcing a disabled interaction off", async () => {
    spy
      .mockResolvedValueOnce(json(CREATOR))
      .mockResolvedValueOnce(json({ data: { publish_id: "v_pub_2" }, error: { code: "ok" } }));
    const out = await sendTikTokPost({
      product: "mkan",
      text: "cap",
      mediaUrls: ["https://c/a.mp4"],
      options: OPTS,
    });
    expect(out).toEqual({ ok: true, externalId: "v_pub_2" });
    const body = JSON.parse((spy.mock.calls[1][1] as RequestInit).body as string);
    expect(body.post_info).toEqual({
      title: "cap",
      privacy_level: "SELF_ONLY",
      disable_comment: true,
      disable_duet: true, // creator_info said duet is disabled for the account
      disable_stitch: true,
      brand_content_toggle: false,
      brand_organic_toggle: true,
    });
  });

  it("refuses a non-private pick while unaudited instead of changing it", async () => {
    const out = await sendTikTokPost({
      product: "mkan",
      text: "cap",
      mediaUrls: ["https://c/a.mp4"],
      options: { ...OPTS, privacy_level: "PUBLIC_TO_EVERYONE" },
    });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/not audited/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("sends the picked public level once audited, and refuses one creator_info did not offer", async () => {
    process.env.TIKTOK_APP_AUDITED = "true";
    spy
      .mockResolvedValueOnce(json(CREATOR))
      .mockResolvedValueOnce(json({ data: { publish_id: "p3" }, error: { code: "ok" } }));
    const ok = await sendTikTokPost({
      product: "mkan",
      text: "cap",
      mediaUrls: ["https://c/a.mp4"],
      options: { ...OPTS, privacy_level: "MUTUAL_FOLLOW_FRIENDS" },
    });
    expect(ok.ok).toBe(true);
    const body = JSON.parse((spy.mock.calls[1][1] as RequestInit).body as string);
    expect(body.post_info.privacy_level).toBe("MUTUAL_FOLLOW_FRIENDS");

    spy.mockReset();
    spy.mockResolvedValueOnce(json(CREATOR));
    const bad = await sendTikTokPost({
      product: "mkan",
      text: "cap",
      mediaUrls: ["https://c/a.mp4"],
      options: { ...OPTS, privacy_level: "FOLLOWER_OF_CREATOR" },
    });
    expect(bad.error).toMatch(/does not offer/);
    expect(spy).toHaveBeenCalledTimes(1); // creator_info only, never video/init
  });

  it("refuses branded content with a private level", async () => {
    const out = await sendTikTokPost({
      product: "mkan",
      text: "cap",
      mediaUrls: ["https://c/a.mp4"],
      options: { ...OPTS, brand_content_toggle: true },
    });
    expect(out.error).toMatch(/can't be private/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("fetchCreatorInfo maps creator_info and surfaces a can't-post-now code", async () => {
    spy.mockResolvedValueOnce(json(CREATOR));
    const r = await fetchCreatorInfo("mkan");
    expect(r.ok && r.creator).toMatchObject({
      nickname: "Mkan",
      privacyOptions: OPTIONS,
      duetDisabled: true,
      commentDisabled: false,
      maxVideoSeconds: 600,
    });
    spy.mockResolvedValueOnce(
      json({ error: { code: "spam_risk_too_many_posts", message: "daily cap" } }, 403),
    );
    const bad = await fetchCreatorInfo("mkan");
    expect(bad).toEqual({ ok: false, error: "spam_risk_too_many_posts: daily cap" });
  });

  it("fetchPublishStatus posts the publish_id and reads the status", async () => {
    spy.mockResolvedValueOnce(
      json({ data: { status: "PUBLISH_COMPLETE", publicaly_available_post_id: [123] }, error: { code: "ok" } }),
    );
    const r = await fetchPublishStatus("mkan", "p1");
    expect(r).toEqual({ ok: true, status: { status: "PUBLISH_COMPLETE", failReason: undefined, postId: "123" } });
    expect(spy.mock.calls[0][0]).toBe("https://open.tiktokapis.com/v2/post/publish/status/fetch/");
    expect(JSON.parse((spy.mock.calls[0][1] as RequestInit).body as string)).toEqual({ publish_id: "p1" });
  });
});
