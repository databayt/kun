import { beforeEach, describe, expect, it, vi } from "vitest";

const pieceCreate = vi.fn();
const configRow = vi.fn();
vi.mock("@/lib/db", () => ({
  db: { loopConfig: { findUnique: () => configRow() }, socialPiece: { create: (a: unknown) => pieceCreate(a) }, socialDraftRequest: { findMany: vi.fn(async () => []), updateMany: vi.fn() } },
}));
vi.mock("@/lib/social-publish", () => ({ deliverPost: vi.fn() }));
vi.mock("@/lib/google-draft", () => ({ CRAFT_REFUSED_PREFIX: "craft-refused:", inlineDraftEnabled: () => false, draftWithGeminiFree: vi.fn() }));
vi.mock("@/lib/social-review", () => ({ sendReview: vi.fn() }));

import { defaultChannels } from "@/components/root/social/config";
import { schedule, withDefaultChannels } from "@/lib/social-core";

const at = () => new Date(Date.now() + 3600_000).toISOString();

describe("defaultChannels", () => {
  it("maps brands, falling back to facebook", () => {
    expect(defaultChannels("balqalam")).toEqual(["facebook", "instagram", "tiktok"]);
    expect(defaultChannels("mkan")).toEqual(["facebook", "instagram"]);
    expect(defaultChannels("kun")).toEqual(["facebook"]);
  });
});

describe("withDefaultChannels", () => {
  it("adds instagram for images but skips tiktok", () => {
    expect(withDefaultChannels("balqalam", ["facebook"], ["https://c/a.jpg"])).toEqual(["facebook", "instagram"]);
  });
  it("adds tiktok for exactly one video", () => {
    expect(withDefaultChannels("balqalam", ["facebook"], ["https://c/a.mp4"])).toEqual(["facebook", "instagram", "tiktok"]);
  });
  it("skips tiktok for a carousel and for video + image", () => {
    expect(withDefaultChannels("balqalam", ["facebook"], ["https://c/a.jpg", "https://c/b.jpg"])).not.toContain("tiktok");
    expect(withDefaultChannels("balqalam", ["facebook"], ["https://c/a.mp4", "https://c/b.jpg"])).not.toContain("tiktok");
  });
  it("skips instagram without media, and never duplicates", () => {
    expect(withDefaultChannels("mkan", ["facebook"], [])).toEqual(["facebook"]);
    expect(withDefaultChannels("mkan", ["facebook", "instagram"], ["https://c/a.jpg"])).toEqual(["facebook", "instagram"]);
  });
  it("leaves a post not aimed at facebook alone", () => {
    expect(withDefaultChannels("mkan", ["instagram"], ["https://c/a.jpg"])).toEqual(["instagram"]);
  });
});

describe("schedule creates the default variants", () => {
  beforeEach(() => {
    pieceCreate.mockReset();
    configRow.mockReset().mockResolvedValue(null);
  });
  const channels = () => pieceCreate.mock.calls[0][0].data.variants.create.map((v: { channel: string }) => v.channel);
  const post = () =>
    schedule({ product: "mkan", text: "hello", channels: ["facebook"], mediaUrls: ["https://c/a.jpg"], scheduledFor: at() });
  it("follows the networks switched on in the loop config", async () => {
    pieceCreate.mockResolvedValue({ variants: [{}] });
    configRow.mockResolvedValue({
      version: 1,
      updatedAt: new Date(),
      updatedBy: "t",
      config: { brands: { mkan: { networks: { instagram: { on: false }, linkedin: { on: true } } } } },
    });
    await post();
    expect(channels()).toEqual(["facebook", "linkedin"]);
  });
  it("keeps the brand defaults when the config cannot be read", async () => {
    pieceCreate.mockResolvedValue({ variants: [{}] });
    configRow.mockRejectedValue(new Error("down"));
    await post();
    expect(channels()).toEqual(["facebook", "instagram"]);
  });
  it("writes one scheduled variant per default channel with the same text and media", async () => {
    pieceCreate.mockResolvedValue({ variants: [{}, {}] });
    await schedule({ product: "mkan", text: "hello", channels: ["facebook"], mediaUrls: ["https://c/a.jpg"], scheduledFor: at() });
    const variants = pieceCreate.mock.calls[0][0].data.variants.create;
    expect(variants.map((v: { channel: string }) => v.channel)).toEqual(["facebook", "instagram"]);
    for (const v of variants) expect(v).toMatchObject({ status: "scheduled", text: "hello", mediaUrls: ["https://c/a.jpg"] });
  });
});
