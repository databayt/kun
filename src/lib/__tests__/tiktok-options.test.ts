import { describe, expect, it } from "vitest";
import {
  EMPTY_TIKTOK_FORM,
  buildPostInfo,
  guardTikTokOptions,
  parseCreatorInfo,
  tiktokProblem,
  toTikTokOptions,
} from "@/lib/tiktok-options";

const creator = parseCreatorInfo({
  creator_nickname: "Mkan",
  privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
  max_video_post_duration_sec: 60,
});

describe("tiktok post screen rules", () => {
  it("has no privacy chosen by default, and Post is off until one is", () => {
    expect(EMPTY_TIKTOK_FORM.privacy).toBeNull();
    expect(toTikTokOptions(EMPTY_TIKTOK_FORM)).toBeNull();
    expect(tiktokProblem(EMPTY_TIKTOK_FORM, creator, 10)).toBe("privacy");
    expect(tiktokProblem({ ...EMPTY_TIKTOK_FORM, privacy: "FOLLOWER_OF_CREATOR" }, creator, 10)).toBe("privacy");
  });

  it("starts every interaction disabled", () => {
    const o = toTikTokOptions({ ...EMPTY_TIKTOK_FORM, privacy: "SELF_ONLY" });
    expect(o).toMatchObject({ disable_comment: true, disable_duet: true, disable_stitch: true });
  });

  it("requires a disclosure choice once disclosure is on, and maps it to the toggles", () => {
    const base = { ...EMPTY_TIKTOK_FORM, privacy: "PUBLIC_TO_EVERYONE", disclose: true };
    expect(tiktokProblem(base, creator, 10)).toBe("disclose");
    expect(toTikTokOptions({ ...base, yourBrand: true })).toMatchObject({
      brand_organic_toggle: true,
      brand_content_toggle: false,
    });
    expect(toTikTokOptions({ ...base, brandedContent: true })).toMatchObject({
      brand_content_toggle: true,
    });
    // an ignored tick behind a closed switch never leaks into the post
    expect(
      toTikTokOptions({ ...EMPTY_TIKTOK_FORM, privacy: "SELF_ONLY", yourBrand: true }),
    ).toMatchObject({ brand_organic_toggle: false });
  });

  it("refuses branded content with SELF_ONLY", () => {
    const form = { ...EMPTY_TIKTOK_FORM, privacy: "SELF_ONLY", disclose: true, brandedContent: true };
    expect(toTikTokOptions(form)).toBeNull();
    expect(
      guardTikTokOptions(
        {
          privacy_level: "SELF_ONLY",
          disable_comment: true,
          disable_duet: true,
          disable_stitch: true,
          brand_content_toggle: true,
          brand_organic_toggle: false,
        },
        { audited: true },
      ),
    ).toMatch(/can't be private/);
  });

  it("blocks a video longer than the creator's max, and passes an unknown duration", () => {
    const form = { ...EMPTY_TIKTOK_FORM, privacy: "SELF_ONLY" };
    expect(tiktokProblem(form, creator, 61)).toBe("duration");
    expect(tiktokProblem(form, creator, 60)).toBeNull();
    expect(tiktokProblem(form, creator, null)).toBeNull();
  });

  it("guards unaudited apps to SELF_ONLY without rewriting the pick", () => {
    const o = toTikTokOptions({ ...EMPTY_TIKTOK_FORM, privacy: "PUBLIC_TO_EVERYONE" })!;
    expect(guardTikTokOptions(o, { audited: false })).toMatch(/not audited/);
    expect(guardTikTokOptions(o, { audited: true, allowed: ["SELF_ONLY"] })).toMatch(/does not offer/);
    expect(guardTikTokOptions(o, { audited: true, allowed: ["PUBLIC_TO_EVERYONE"] })).toBeNull();
  });

  it("builds post_info with the disabled-for-account toggles forced off", () => {
    const o = toTikTokOptions({
      ...EMPTY_TIKTOK_FORM,
      privacy: "SELF_ONLY",
      allowComment: true,
      allowDuet: true,
      allowStitch: true,
    })!;
    expect(buildPostInfo("t", o, { commentDisabled: false, duetDisabled: true, stitchDisabled: false })).toMatchObject({
      title: "t",
      disable_comment: false,
      disable_duet: true,
      disable_stitch: false,
    });
  });
});
