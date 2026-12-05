import { beforeEach, describe, expect, it, vi } from "vitest";

const pieceCreate = vi.fn();
const draftCreate = vi.fn();
const draftFind = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    socialPiece: { create: (a: unknown) => pieceCreate(a) },
    socialDraftRequest: {
      create: (a: unknown) => draftCreate(a),
      findMany: (a: unknown) => draftFind(a),
      findUnique: vi.fn(async () => null),
    },
  },
}));
vi.mock("@/lib/social-publish", () => ({ deliverPost: vi.fn(async () => ({ ok: true, results: [] })) }));
vi.mock("@/lib/google-draft", () => ({ CRAFT_REFUSED_PREFIX: "craft-refused:", inlineDraftEnabled: () => false, draftWithGeminiFree: vi.fn() }));
vi.mock("@/lib/social-review", () => ({ sendReview: vi.fn(async () => ({ ok: true, via: "test" })) }));

import {
  calendarSlots,
  joinSlots,
  publishDirect,
  requestDraft,
  schedule,
  socialConfig,
  socialStatus,
  toMeasureRow,
} from "@/lib/social-core";
import { planFor } from "@/components/root/social/plan";

const future = () => new Date(Date.now() + 3600_000).toISOString();

beforeEach(() => {
  pieceCreate.mockReset();
  draftCreate.mockReset();
  draftFind.mockReset();
});

describe("publishSchema through the core", () => {
  it("rejects empty text", async () => {
    const r = await publishDirect({ product: "balqalam", text: "   ", channels: ["facebook"] });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/empty/i);
    expect(socialStatus(r)).toBe(400);
  });
  it("rejects a channel that is not wired", async () => {
    const r = await publishDirect({ product: "balqalam", text: "hi", channels: ["linkedin"] });
    expect(r.ok).toBe(false);
    expect(socialStatus(r)).toBe(400);
  });
  it("rejects slack, the communication channel", async () => {
    const r = await publishDirect({ product: "balqalam", text: "hi", channels: ["slack"] });
    expect(r.ok).toBe(false);
  });
});

describe("schedule", () => {
  it("writes scheduled variants for the drain", async () => {
    pieceCreate.mockResolvedValue({ variants: [{}] });
    const at = future();
    const r = await schedule({ product: "balqalam", text: "hello", channels: ["facebook"], scheduledFor: at });
    expect(r).toEqual({ ok: true, count: 1, at: new Date(at).toISOString() });
    const data = pieceCreate.mock.calls[0][0].data;
    expect(data.variants.create[0]).toMatchObject({ channel: "facebook", status: "scheduled", text: "hello" });
  });
  it("needs a time, and refuses the past", async () => {
    const base = { product: "balqalam", text: "hello", channels: ["facebook"] };
    expect((await schedule(base)).error).toMatch(/date and time/i);
    const past = await schedule({ ...base, scheduledFor: "2020-01-01T00:00:00Z" });
    expect(past.ok).toBe(false);
    expect(pieceCreate).not.toHaveBeenCalled();
  });
  it("a database failure is an internal (500) failure", async () => {
    pieceCreate.mockRejectedValue(new Error("db down"));
    const r = await schedule({ product: "balqalam", text: "hello", channels: ["facebook"], scheduledFor: future() });
    expect(r).toEqual({ ok: false, error: "db down" });
    expect(socialStatus(r)).toBe(500);
  });
});

describe("requestDraft", () => {
  it("rejects a too-short brief before touching the database", async () => {
    const r = await requestDraft({ product: "balqalam", brief: "x" }, { login: "ali" });
    expect(r.ok).toBe(false);
    expect(draftCreate).not.toHaveBeenCalled();
  });
  it("records the actor as requestedBy", async () => {
    draftCreate.mockResolvedValue({ id: "d1" });
    const r = await requestDraft({ product: "balqalam", brief: "a post about attendance" }, { login: "ali" });
    expect(r.ok).toBe(true);
    expect(draftCreate.mock.calls[0][0].data.requestedBy).toBe("ali");
  });
});

describe("calendar, measure, config", () => {
  it("joins a plan to drafts, the most decided turn winning", () => {
    const plan = planFor("balqalam").slice(0, 3);
    expect(plan.length).toBe(3);
    const out = joinSlots(plan, [
      { id: "a", slot: plan[0].key, status: "answered" },
      { id: "b", slot: plan[0].key, status: "consumed" },
      { id: "c", slot: plan[1].key, status: "pending" },
      { id: "d", slot: plan[2].key, status: "dismissed" },
    ]);
    expect(out.map((s) => s.state)).toEqual(["published", "queued", "planned"]);
    expect(out[0].draftId).toBe("b");
    expect(out[2].draftId).toBeUndefined();
  });
  it("calendarSlots rejects an unknown brand and reads drafts for a known one", async () => {
    expect((await calendarSlots("nope")).ok).toBe(false);
    draftFind.mockResolvedValue([]);
    const r = await calendarSlots("balqalam");
    expect(r.ok).toBe(true);
    expect(r.slots?.every((s) => s.state === "planned")).toBe(true);
  });
  it("shapes a measure row", () => {
    const at = new Date("2026-12-01T10:00:00Z");
    const row = toMeasureRow({
      id: "v", channel: "facebook", status: "published", text: "t", scheduledFor: null, publishedAt: at, createdAt: at,
      piece: { brand: "balqalam" }, metrics: [{ reach: 5, views: 9 }],
    } as never);
    expect(row).toEqual({ id: "v", brand: "balqalam", channel: "facebook", text: "t", status: "published", when: at.toISOString(), reach: "5 / 9" });
  });
  it("config lists wired channels with the products wired on them", () => {
    const c = socialConfig();
    const fb = c.channels.find((x) => x.id === "facebook");
    expect(fb?.wired).toBe(true);
    expect(fb?.products).toContain("balqalam");
    expect(c.channels.find((x) => x.id === "slack")).toBeUndefined();
    expect(c.products.find((p) => p.id === "balqalam")?.label.ar).toBe("بالقلم");
  });
});
