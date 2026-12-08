import { beforeEach, describe, expect, it, vi } from "vitest";

const pieceCreate = vi.fn();
const draftCreate = vi.fn();
const draftFind = vi.fn();
const draftUpdate = vi.fn();
const deliver = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    socialPiece: { create: (a: unknown) => pieceCreate(a) },
    socialDraftRequest: {
      create: (a: unknown) => draftCreate(a),
      findMany: (a: unknown) => draftFind(a),
      updateMany: (a: unknown) => draftUpdate(a),
      findUnique: vi.fn(async () => null),
    },
  },
}));
vi.mock("@/lib/social-publish", () => ({ deliverPost: (a: unknown) => deliver(a) }));
vi.mock("@/lib/google-draft", () => ({ CRAFT_REFUSED_PREFIX: "craft-refused:", inlineDraftEnabled: () => false, draftWithGeminiFree: vi.fn() }));
vi.mock("@/lib/social-review", () => ({ sendReview: vi.fn(async () => ({ ok: true, via: "test" })) }));

import {
  approve,
  calendarSlots,
  dismiss,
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
  draftUpdate.mockReset();
  deliver.mockReset();
  deliver.mockResolvedValue({ ok: true, results: [] });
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

describe("approve", () => {
  const base = { draftId: "d1", product: "balqalam", text: "hello", channels: ["facebook"] };
  const claimWon = () => draftUpdate.mockResolvedValue({ count: 1 });
  const claimData = () => draftUpdate.mock.calls[0][0];

  it("refuses a second approval and never delivers", async () => {
    draftUpdate.mockResolvedValue({ count: 0 });
    const r = await approve({ ...base, mode: "now" }, { login: "ali" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/already handled/i);
    expect(claimData().where).toEqual({ id: "d1", status: "answered" });
    expect(deliver).not.toHaveBeenCalled();
  });
  it("claims answered -> consumed with the actor login, falling back to contributor", async () => {
    claimWon();
    deliver.mockResolvedValue({ ok: true, results: [{ channel: "facebook", ok: true }] });
    pieceCreate.mockResolvedValue({});
    await approve({ ...base, mode: "now" }, { login: "ali" });
    expect(claimData().data).toEqual({ status: "consumed", note: "approved by ali" });
    draftUpdate.mockClear();
    await approve({ ...base, mode: "now" }, { login: undefined });
    expect(claimData().data.note).toBe("approved by contributor");
  });
  it("a total failure puts the draft back to answered", async () => {
    claimWon();
    deliver.mockResolvedValue({ ok: false, error: "fb down", results: [{ channel: "facebook", ok: false, error: "fb down" }] });
    const r = await approve({ ...base, mode: "now" }, { login: "ali" });
    expect(r.ok).toBe(false);
    expect(draftUpdate).toHaveBeenCalledTimes(2);
    expect(draftUpdate.mock.calls[1][0]).toEqual({
      where: { id: "d1", status: "consumed" },
      data: { status: "answered", note: "approve failed: fb down" },
    });
  });
  it("a partial send leaves the draft consumed", async () => {
    claimWon();
    pieceCreate.mockResolvedValue({});
    deliver.mockResolvedValue({
      ok: false,
      error: "one failed",
      results: [{ channel: "facebook", ok: true }, { channel: "instagram", ok: false, error: "x" }],
    });
    await approve({ ...base, channels: ["facebook"], mode: "now" }, { login: "ali" });
    expect(draftUpdate).toHaveBeenCalledTimes(1);
  });
  it("a missing, unreadable or past date does not claim the draft", async () => {
    const sched = { ...base, mode: "schedule" };
    expect((await approve(sched, { login: "ali" })).error).toMatch(/date and time/i);
    expect((await approve({ ...sched, scheduledFor: "not-a-date" }, { login: "ali" })).ok).toBe(false);
    const past = await approve({ ...sched, scheduledFor: "2020-01-01T00:00:00Z" }, { login: "ali" });
    expect(past.ok).toBe(false);
    expect(draftUpdate).not.toHaveBeenCalled();
    expect(pieceCreate).not.toHaveBeenCalled();
  });
  it("a good schedule writes the piece and returns count and at", async () => {
    claimWon();
    pieceCreate.mockResolvedValue({ variants: [{}] });
    const at = future();
    const r = await approve({ ...base, mode: "schedule", scheduledFor: at }, { login: "ali" });
    expect(r).toEqual({ ok: true, count: 1, at: new Date(at).toISOString() });
    expect(pieceCreate.mock.calls[0][0].data.variants.create[0]).toMatchObject({ status: "scheduled" });
    expect(deliver).not.toHaveBeenCalled();
  });
  it("a failed schedule write returns the draft to answered and is a 500", async () => {
    claimWon();
    pieceCreate.mockRejectedValue(new Error("db down"));
    const r = await approve({ ...base, mode: "schedule", scheduledFor: future() }, { login: "ali" });
    expect(r).toEqual({ ok: false, error: "db down" });
    expect(socialStatus(r)).toBe(500);
    expect(draftUpdate.mock.calls[1][0].data).toEqual({ status: "answered", note: "approve failed: db down" });
  });
});

describe("dismiss", () => {
  it("stores the reason and the login", async () => {
    draftUpdate.mockResolvedValue({ count: 1 });
    const r = await dismiss({ draftId: "d1", reason: "hook", note: " too flat " }, { login: "ali" });
    expect(r).toEqual({ ok: true });
    const call = draftUpdate.mock.calls[0][0];
    expect(call.where).toEqual({ id: "d1", status: "answered" });
    expect(call.data).toMatchObject({ status: "dismissed", note: "dismissed by ali: too flat", dismissReason: "hook" });
  });
  it("refuses a draft already handled", async () => {
    draftUpdate.mockResolvedValue({ count: 0 });
    const r = await dismiss({ draftId: "d1" }, { login: "ali" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/already handled/i);
  });
});
