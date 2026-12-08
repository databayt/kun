import { beforeEach, describe, expect, it, vi } from "vitest";

// App 0.3.8 sends a reviewed draft through plain publish/schedule with no draft
// id. The machine routes pass an actor, and the sent text is matched to an
// `answered` draft which is claimed before delivery, as approve() claims it.

const draftFind = vi.fn();
const draftUpdate = vi.fn();
const variantFind = vi.fn();
const pieceCreate = vi.fn();
const deliver = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    socialPiece: { create: (a: unknown) => pieceCreate(a) },
    socialDraftRequest: {
      findMany: (a: unknown) => draftFind(a),
      updateMany: (a: unknown) => draftUpdate(a),
    },
    socialVariant: { findFirst: (a: unknown) => variantFind(a) },
  },
}));
vi.mock("@/lib/social-publish", () => ({ deliverPost: (a: unknown) => deliver(a) }));
vi.mock("@/lib/google-draft", () => ({ CRAFT_REFUSED_PREFIX: "craft-refused:", inlineDraftEnabled: () => false, draftWithGeminiFree: vi.fn() }));
vi.mock("@/lib/social-review", () => ({ sendReview: vi.fn(async () => ({ ok: true })) }));

import { publishDirect, schedule } from "@/lib/social-core";

const body = { product: "balqalam", text: "نص المنشور", channels: ["facebook"] };
const future = () => new Date(Date.now() + 3600_000).toISOString();
const ok = { ok: true, results: [{ channel: "facebook", ok: true }] };

/** answered rows by id; consumed rows are returned for the consumed query. */
function rows(answered: { id: string; ar?: string | null; en?: string | null }[], consumed: { id: string; ar?: string | null; en?: string | null }[] = []) {
  draftFind.mockImplementation(async (a: { where: { status: string } }) =>
    (a.where.status === "answered" ? answered : consumed).map((r) => ({ ar: null, en: null, ...r })),
  );
}

beforeEach(() => {
  for (const m of [draftFind, draftUpdate, variantFind, pieceCreate, deliver]) m.mockReset();
  deliver.mockResolvedValue(ok);
  pieceCreate.mockResolvedValue({ variants: [{}] });
  draftUpdate.mockResolvedValue({ count: 1 });
  variantFind.mockResolvedValue(null);
});

describe("a draft sent by app 0.3.8", () => {
  it("is claimed before delivery, naming the login", async () => {
    rows([{ id: "d1", ar: "نص المنشور" }]);
    const r = await publishDirect(body, { login: "huda" });
    expect(r.ok).toBe(true);
    expect(draftUpdate).toHaveBeenCalledWith({
      where: { id: "d1", status: "answered" },
      data: { status: "consumed", note: "sent from the app by huda" },
    });
    expect(draftUpdate.mock.invocationCallOrder[0]).toBeLessThan(deliver.mock.invocationCallOrder[0]);
    expect(draftUpdate).toHaveBeenCalledTimes(1); // success: stays consumed
  });

  it("matches the English half, and ignores line endings and outer whitespace", async () => {
    rows([{ id: "d2", ar: "x", en: "line one\r\nline two  " }]);
    await publishDirect({ ...body, text: "  line one\nline two" }, { login: "huda" });
    expect(draftUpdate.mock.calls[0][0].where.id).toBe("d2");
  });

  it("claims the oldest of two matches", async () => {
    rows([{ id: "old", ar: "نص المنشور" }, { id: "new", ar: "نص المنشور" }]);
    await publishDirect(body, { login: "huda" });
    expect(draftUpdate.mock.calls[0][0].where.id).toBe("old");
  });

  it("cannot be sent again: the second send finds it consumed with a variant", async () => {
    rows([], [{ id: "d1", ar: "نص المنشور" }]);
    variantFind.mockResolvedValue({ id: "v1" });
    const r = await publishDirect(body, { login: "huda" });
    expect(r).toEqual({ ok: false, error: "This post was already sent or scheduled." });
    expect(deliver).not.toHaveBeenCalled();
    const q = variantFind.mock.calls[0][0];
    expect(JSON.stringify(q.where)).toContain("scheduled");
    expect(JSON.stringify(q.where)).toContain("published");
  });

  it("a lost claim race refuses instead of sending a second copy", async () => {
    rows([{ id: "d1", ar: "نص المنشور" }]);
    draftUpdate.mockResolvedValue({ count: 0 });
    const r = await publishDirect(body, { login: "huda" });
    expect(r.ok).toBe(false);
    expect(deliver).not.toHaveBeenCalled();
  });

  it("similar but different text is untouched: no claim, sent as today", async () => {
    rows([{ id: "d1", ar: "نص المنشور!" }], [{ id: "d9", ar: "نص المنشور؟" }]);
    const r = await publishDirect(body, { login: "huda" });
    expect(r.ok).toBe(true);
    expect(draftUpdate).not.toHaveBeenCalled();
    expect(variantFind).not.toHaveBeenCalled();
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it("a consumed match with no recent variant sends as today", async () => {
    rows([], [{ id: "d1", ar: "نص المنشور" }]);
    const r = await publishDirect(body, { login: "huda" });
    expect(r.ok).toBe(true);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it("a total failure releases it back to answered", async () => {
    rows([{ id: "d1", ar: "نص المنشور" }]);
    deliver.mockResolvedValue({ ok: false, error: "fb down", results: [{ channel: "facebook", ok: false, error: "fb down" }] });
    const r = await publishDirect(body, { login: "huda" });
    expect(r.ok).toBe(false);
    expect(draftUpdate.mock.calls[1][0]).toEqual({
      where: { id: "d1", status: "consumed" },
      data: { status: "answered", note: "approve failed: fb down" },
    });
  });

  it("an unknown video outcome keeps it consumed and says to look at the page", async () => {
    rows([{ id: "d1", ar: "نص المنشور" }]);
    deliver.mockResolvedValue({
      ok: false,
      error: "facebook: unknown: timed out — the video may have been posted, check the page",
      unknown: true,
      results: [{ channel: "facebook", ok: false, unknown: true, error: "unknown: timed out" }],
    });
    const r = await publishDirect(body, { login: "huda" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/may have been posted, check the page/);
    expect(draftUpdate.mock.calls.every((c) => c[0].data.status !== "answered")).toBe(true);
    // the unknown outcome leaves a trace the already-sent guard counts
    expect(pieceCreate.mock.calls[0][0].data.variants.create[0]).toMatchObject({ status: "failed" });
    expect(pieceCreate.mock.calls[0][0].data.variants.create[0].result).toMatch(/^unknown:/);
  });

  it("without an actor (web) nothing is matched", async () => {
    await publishDirect(body);
    expect(draftFind).not.toHaveBeenCalled();
  });
});

describe("schedule from the app", () => {
  it("claims the matching draft before writing the piece", async () => {
    rows([{ id: "d1", ar: "نص المنشور" }]);
    const r = await schedule({ ...body, scheduledFor: future() }, { login: "huda" });
    expect(r.ok).toBe(true);
    expect(draftUpdate.mock.calls[0][0].data).toEqual({ status: "consumed", note: "scheduled from the app by huda" });
    expect(draftUpdate.mock.invocationCallOrder[0]).toBeLessThan(pieceCreate.mock.invocationCallOrder[0]);
  });

  it("a past time does not consume the draft", async () => {
    rows([{ id: "d1", ar: "نص المنشور" }]);
    const r = await schedule({ ...body, scheduledFor: new Date(Date.now() - 3600_000).toISOString() }, { login: "huda" });
    expect(r.ok).toBe(false);
    expect(draftUpdate).not.toHaveBeenCalled();
  });

  it("refuses a draft already scheduled", async () => {
    rows([], [{ id: "d1", ar: "نص المنشور" }]);
    variantFind.mockResolvedValue({ id: "v1" });
    const r = await schedule({ ...body, scheduledFor: future() }, { login: "huda" });
    expect(r.error).toMatch(/already sent or scheduled/);
    expect(pieceCreate).not.toHaveBeenCalled();
  });

  it("releases it when the write fails", async () => {
    rows([{ id: "d1", ar: "نص المنشور" }]);
    pieceCreate.mockRejectedValue(new Error("db down"));
    const r = await schedule({ ...body, scheduledFor: future() }, { login: "huda" });
    expect(r.ok).toBe(false);
    expect(draftUpdate.mock.calls[1][0].data).toMatchObject({ status: "answered" });
  });
});
