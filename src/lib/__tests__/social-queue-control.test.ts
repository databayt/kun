import { beforeEach, describe, expect, it, vi } from "vitest";

// The app's control of the queue. The database is mocked, so these pin the
// WHEREs the code sends (the claim races the drain on exactly those) and the
// all-or-nothing transaction, not Postgres itself.

const vFind = vi.fn();
const vFindOne = vi.fn();
const vUpdate = vi.fn();
const dFind = vi.fn();
const dUpdate = vi.fn();
const dCreate = vi.fn();
const tx = vi.fn();
vi.mock("@/lib/db", () => {
  const db = {
    socialVariant: {
      findMany: (a: unknown) => vFind(a),
      findUnique: (a: unknown) => vFindOne(a),
      updateMany: (a: unknown) => vUpdate(a),
    },
    socialDraftRequest: {
      findMany: (a: unknown) => dFind(a),
      updateMany: (a: unknown) => dUpdate(a),
      create: (a: unknown) => dCreate(a),
    },
    $transaction: (fn: (t: unknown) => unknown) => tx(fn, db),
  };
  return { db };
});
vi.mock("@/lib/social-publish", () => ({ deliverPost: vi.fn() }));
vi.mock("@/lib/google-draft", () => ({ CRAFT_REFUSED_PREFIX: "craft-refused:", inlineDraftEnabled: () => false, draftWithGeminiFree: vi.fn() }));
vi.mock("@/lib/social-review", () => ({ sendReview: vi.fn(async () => ({ ok: true })) }));

import { changeQueue, listQueued, listQueueRows, socialConfig, socialStatus } from "@/lib/social-core";

const who = { login: "huda" };
const at = () => new Date(Date.now() + 3600_000).toISOString();
const from = "2026-12-20T10:00:00.000Z";
const CHANGED = "The queue changed. Reload it and try again.";

/** The mocked transaction: a throw inside it is the rollback. */
let rolledBack = false;
beforeEach(() => {
  for (const m of [vFind, vFindOne, vUpdate, dFind, dUpdate, dCreate]) m.mockReset();
  rolledBack = false;
  tx.mockReset();
  tx.mockImplementation(async (fn: (t: unknown) => unknown, db: unknown) => {
    try {
      return await fn(db);
    } catch (e) {
      rolledBack = true;
      throw e;
    }
  });
  vUpdate.mockResolvedValue({ count: 1 });
  dUpdate.mockResolvedValue({ count: 1 });
});

const row = (o: Record<string, unknown> = {}) => ({
  pieceId: `piece-${(o.id as string | undefined) ?? "v1"}`,
  id: "v1", channel: "facebook", status: "scheduled", text: "نص", mediaUrls: [],
  scheduledFor: new Date(from), publishedAt: null, createdAt: new Date("2026-12-01"),
  updatedAt: new Date("2026-12-01"), result: null, externalId: null, attempts: 0,
  piece: { brand: "balqalam" }, ...o,
});

describe("queue read", () => {
  it("keeps the old GET shape and kinds", async () => {
    vFind.mockImplementation(async (a: { where: { status: string } }) =>
      a.where.status === "scheduled" ? [row()] : [row({ id: "p1", status: "published", publishedAt: new Date("2026-12-02") })],
    );
    const r = await listQueued();
    expect(r.variants?.map((v) => [v.id, v.kind])).toEqual([["v1", "scheduled"], ["p1", "published"]]);
    // Additive only: a scheduled card also names every platform it goes to.
    expect(Object.keys(r.variants![0]).sort()).toEqual(["brand", "channel", "channels", "id", "kind", "mediaUrls", "text", "when"]);
    expect(Object.keys(r.variants![1]).sort()).toEqual(["brand", "channel", "id", "kind", "mediaUrls", "text", "when"]);
  });

  it("shows one card per scheduled post, with every platform, on its Facebook variant", async () => {
    vFind.mockImplementation(async (a: { where: { status: string } }) =>
      a.where.status === "scheduled"
        ? [
            row({ id: "ig", channel: "instagram", pieceId: "p" }),
            row({ id: "fb", channel: "facebook", pieceId: "p" }),
            row({ id: "tt", channel: "tiktok", pieceId: "p" }),
          ]
        : [],
    );
    const r = await listQueueRows();
    expect(r.variants).toHaveLength(1);
    expect(r.variants![0]).toMatchObject({ id: "fb", channels: ["instagram", "facebook", "tiktok"] });
  });

  it("queries scheduled on their own, so published rows cannot hide one", async () => {
    vFind.mockResolvedValue([]);
    await listQueued();
    const calls = vFind.mock.calls.map((c) => c[0]);
    const sched = calls.find((c) => c.where.status === "scheduled");
    const pub = calls.find((c) => c.where.status === "published");
    expect(sched.orderBy).toEqual({ scheduledFor: "asc" });
    expect(sched.take).toBeGreaterThan(100);
    expect(pub.take).toBe(40);
  });

  it("returns a scheduled row even when 41+ published rows exist", async () => {
    const many = Array.from({ length: 41 }, (_, i) => row({ id: `p${i}`, status: "published", publishedAt: new Date(2026, 11, 1, 0, i) }));
    vFind.mockImplementation(async (a: { where: { status: string }; take: number }) =>
      a.where.status === "scheduled" ? [row({ id: "late", scheduledFor: new Date("2027-01-01") })] : many.slice(0, a.take),
    );
    const r = await listQueued();
    expect(r.variants?.some((v) => v.id === "late")).toBe(true);
    expect(r.variants?.filter((v) => v.kind === "published")).toHaveLength(40);
  });

  it("?all adds sending and failed with error, url and locked", async () => {
    const mark = "unknown: video sent at 2026-12-20T09:00:00.000Z — no answer from Facebook";
    vFind.mockImplementation(async (a: { where: { status: string } }) => {
      switch (a.where.status) {
        case "scheduled":
          return [row({ id: "retry", result: "Graph 500" }), row({ id: "unk", result: mark })];
        case "publishing":
          return [row({ id: "send", status: "publishing" })];
        case "failed":
          return [row({ id: "bad", status: "failed", result: "x".repeat(400) })];
        default:
          return [row({ id: "pub", status: "published", publishedAt: new Date("2026-12-02"), externalId: "123_456", result: "ok" })];
      }
    });
    const r = await listQueueRows();
    const by = Object.fromEntries(r.variants!.map((v) => [v.id, v]));
    expect(by.retry).toMatchObject({ kind: "scheduled", error: "Graph 500", locked: false, url: null });
    expect(by.unk.error).toBe("no answer from Facebook"); // the machine mark is not shown
    expect(by.unk.locked).toBe(true);
    expect(by.send).toMatchObject({ kind: "sending", locked: true, error: null });
    expect(by.bad).toMatchObject({ kind: "failed", locked: false });
    expect(by.bad.error).toHaveLength(300);
    expect(by.pub).toMatchObject({ kind: "published", locked: true, error: null, url: "https://www.facebook.com/123_456" });
    const failedQ = vFind.mock.calls.map((c) => c[0]).find((c) => c.where.status === "failed");
    expect(failedQ.where.updatedAt.gte).toBeInstanceOf(Date);
  });
});

describe("config", () => {
  it("adds logo, avatar, logoInvertsOnDark and pageName per product", () => {
    const p = Object.fromEntries(socialConfig().products.map((x) => [x.id, x]));
    expect(p.mkan).toMatchObject({
      logo: "https://kun.databayt.org/brands/mkan.png",
      avatar: "https://kun.databayt.org/brands/mkan-avatar.jpg",
      logoInvertsOnDark: true,
      pageName: "Mkan",
    });
    expect(p.databayt).toMatchObject({ avatar: null, pageName: null, logoInvertsOnDark: true });
    expect(p.moalimee).toMatchObject({ logoInvertsOnDark: false });
    expect(p.balqalam.label.ar).toBe("بالقلم"); // existing fields untouched
  });
});

describe("move", () => {
  const sched = (o = {}) => ({ kind: "scheduled", id: "v1", from, at: at(), ...o });
  const brands = () => {
    vFind.mockImplementation(async (a: { where: { id: { in: string[] } } }) =>
      a.where.id.in.map((id) => ({ id, pieceId: `piece-${id}`, piece: { brand: "balqalam" } })),
    );
    dFind.mockImplementation(async (a: { where: { id: { in: string[] } } }) =>
      a.where.id.in.map((id) => ({ id, brand: "balqalam" })),
    );
  };

  it("moves scheduled rows by exact old time, status and lock", async () => {
    brands();
    const item = sched();
    const r = await changeQueue({ op: "move", items: [item] }, who);
    expect(r).toEqual({ ok: true, count: 1 });
    const w = vUpdate.mock.calls[0][0].where;
    // The whole post moves: every platform's variant at that exact time.
    expect(w).toMatchObject({ pieceId: "piece-v1", status: "scheduled", scheduledFor: new Date(from) });
    expect(JSON.stringify(w.OR)).toContain("unknown:");
    expect(vUpdate.mock.calls[0][0].data).toEqual({ scheduledFor: new Date(item.at) });
  });

  it("moves a draft by plannedFor and never approves it", async () => {
    brands();
    await changeQueue({ op: "move", items: [{ kind: "draft", id: "d1", from, at: at() }] }, who);
    const c = dUpdate.mock.calls[0][0];
    expect(c.where).toEqual({ id: "d1", status: "answered", plannedFor: new Date(from) });
    expect(Object.keys(c.data)).toEqual(["plannedFor"]);
  });

  it("takes from: null for a waiting draft with no date, but not for a scheduled post", async () => {
    brands();
    const ok = await changeQueue({ op: "move", items: [{ kind: "draft", id: "d1", from: null, at: at() }] }, who);
    expect(ok.ok).toBe(true);
    expect(dUpdate.mock.calls[0][0].where.plannedFor).toBeNull();
    const bad = await changeQueue({ op: "move", items: [sched({ from: null })] }, who);
    expect(bad.ok).toBe(false);
  });

  it("a stale from rolls the whole batch back", async () => {
    brands();
    vUpdate.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const r = await changeQueue({ op: "move", items: [sched(), sched({ id: "v2" })] }, who);
    expect(r).toEqual({ ok: false, error: CHANGED });
    expect(rolledBack).toBe(true);
    expect(socialStatus(r)).toBe(400);
  });

  it("a row the sender claimed between read and write matches nothing and rolls back", async () => {
    brands();
    vUpdate.mockResolvedValue({ count: 0 });
    const r = await changeQueue({ op: "move", items: [sched()] }, who);
    expect(r.error).toBe(CHANGED);
    expect(rolledBack).toBe(true);
  });

  it("a locked (unknown) row matches nothing, so the batch fails", async () => {
    brands();
    vUpdate.mockResolvedValue({ count: 0 }); // the NOT_UNKNOWN WHERE excludes it
    const r = await changeQueue({ op: "move", items: [sched()] }, who);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(vUpdate.mock.calls[0][0].where)).toContain("unknown:");
  });

  it("refuses mixed brands before any write", async () => {
    vFind.mockResolvedValue([{ id: "v1", piece: { brand: "balqalam" } }]);
    dFind.mockResolvedValue([{ id: "d1", brand: "mkan" }]);
    const r = await changeQueue({ op: "move", items: [sched(), { kind: "draft", id: "d1", from, at: at() }] }, who);
    expect(r.error).toMatch(/different brands/);
    expect(vUpdate).not.toHaveBeenCalled();
    expect(dUpdate).not.toHaveBeenCalled();
  });

  it("refuses a missing row, a repeated id, a near time, and 0 or 51 items", async () => {
    vFind.mockResolvedValue([]);
    expect((await changeQueue({ op: "move", items: [sched()] }, who)).error).toBe(CHANGED);
    expect((await changeQueue({ op: "move", items: [sched(), sched()] }, who)).error).toMatch(/twice/);
    const soon = new Date(Date.now() + 60_000).toISOString();
    expect((await changeQueue({ op: "move", items: [sched({ at: soon })] }, who)).error).toMatch(/2 minutes/);
    expect((await changeQueue({ op: "move", items: [] }, who)).ok).toBe(false);
    const many = Array.from({ length: 51 }, (_, i) => sched({ id: `v${i}` }));
    expect((await changeQueue({ op: "move", items: many }, who)).ok).toBe(false);
    expect(vUpdate).not.toHaveBeenCalled();
  });
});

describe("edit", () => {
  it("edits a scheduled or paused row's text where it is not locked", async () => {
    const r = await changeQueue({ op: "edit", kind: "scheduled", id: "v1", text: "  new  " }, who);
    expect(r.ok).toBe(true);
    const c = vUpdate.mock.calls[0][0];
    expect(c.where).toMatchObject({ id: "v1", status: { in: ["scheduled", "paused"] } });
    expect(JSON.stringify(c.where.OR)).toContain("unknown:");
    expect(c.data).toEqual({ text: "new" });
    expect(c.data).not.toHaveProperty("attempts");
  });

  it("says why a claimed or unknown row cannot be edited", async () => {
    vUpdate.mockResolvedValue({ count: 0 });
    vFindOne.mockResolvedValue({ status: "publishing", result: null });
    expect((await changeQueue({ op: "edit", kind: "scheduled", id: "v1", text: "x" }, who)).error).toMatch(/already going out/);
    vFindOne.mockResolvedValue({ status: "scheduled", result: "unknown: video sent at 2026-12-20T09:00:00.000Z — x" });
    expect((await changeQueue({ op: "edit", kind: "scheduled", id: "v1", text: "x" }, who)).error).toMatch(/already be on the Page/);
    vFindOne.mockResolvedValue(null);
    expect((await changeQueue({ op: "edit", kind: "scheduled", id: "v1", text: "x" }, who)).error).toBe(CHANGED);
  });

  it("edits the ar or en half of an answered draft, and needs lang", async () => {
    await changeQueue({ op: "edit", kind: "draft", id: "d1", text: "hello", lang: "en" }, who);
    expect(dUpdate.mock.calls[0][0]).toEqual({ where: { id: "d1", status: "answered" }, data: { en: "hello" } });
    await changeQueue({ op: "edit", kind: "draft", id: "d1", text: "مرحبا", lang: "ar" }, who);
    expect(dUpdate.mock.calls[1][0].data).toEqual({ ar: "مرحبا" });
    expect((await changeQueue({ op: "edit", kind: "draft", id: "d1", text: "x" }, who)).ok).toBe(false);
    dUpdate.mockResolvedValue({ count: 0 });
    expect((await changeQueue({ op: "edit", kind: "draft", id: "d1", text: "x", lang: "en" }, who)).error).toBe(CHANGED);
  });

  it("applies publishSchema's text rules", async () => {
    expect((await changeQueue({ op: "edit", kind: "scheduled", id: "v1", text: "   " }, who)).error).toMatch(/empty/i);
    expect((await changeQueue({ op: "edit", kind: "scheduled", id: "v1", text: "x".repeat(4001) }, who)).error).toMatch(/too long/i);
  });
});

describe("remove", () => {
  it("takes the post off every platform still waiting, never a sent one", async () => {
    vFindOne.mockResolvedValue({ pieceId: "p" });
    const r = await changeQueue({ op: "remove", id: "v1" }, who);
    expect(r.ok).toBe(true);
    const sib = vUpdate.mock.calls[1][0];
    expect(sib.where).toMatchObject({ pieceId: "p", id: { not: "v1" }, status: "scheduled" });
    expect(JSON.stringify(sib.where.OR)).toContain("unknown:");
    expect(sib.data).toEqual({ status: "rejected", result: "removed by huda" });
    expect(vUpdate.mock.calls[2][0].where).toMatchObject({ pieceId: "p", id: { not: "v1" }, status: "paused" });
  });
  it("rejects a scheduled, paused or failed row, leaving drafts alone", async () => {
    const r = await changeQueue({ op: "remove", id: "v1" }, who);
    expect(r.ok).toBe(true);
    const c = vUpdate.mock.calls[0][0];
    expect(c.where).toMatchObject({ id: "v1", status: { in: ["scheduled", "paused", "failed"] } });
    expect(JSON.stringify(c.where.OR)).toContain("unknown:");
    expect(c.data).toEqual({ status: "rejected", result: "removed by huda" });
    expect(dUpdate).not.toHaveBeenCalled();
  });
  it("refuses a row the sender already took", async () => {
    vUpdate.mockResolvedValue({ count: 0 });
    vFindOne.mockResolvedValue({ status: "publishing", result: null });
    const r = await changeQueue({ op: "remove", id: "v1" }, who);
    expect(r.ok).toBe(false);
  });
});

describe("unschedule", () => {
  const found = (o: Record<string, unknown> = {}, siblings: unknown[] = []) =>
    vFindOne.mockResolvedValue({
      status: "scheduled", channel: "facebook", text: "نص المنشور", mediaUrls: ["https://cdn/a.png"],
      scheduledFor: new Date(from), piece: { brand: "balqalam", variants: [{ id: "v1", status: "scheduled", result: null }, ...siblings] }, ...o,
    });

  it("rejects the variant conditionally and returns the consumed draft it came from", async () => {
    found();
    dFind.mockImplementation(async (a: { where: { status: string } }) =>
      a.where.status === "answered" ? [] : [{ id: "d9", ar: " نص المنشور\n", en: null }],
    );
    const r = await changeQueue({ op: "unschedule", id: "v1" }, who);
    expect(r).toEqual({ ok: true, count: 1, draft: "returned" });
    expect(vUpdate.mock.calls[0][0]).toMatchObject({
      where: { id: "v1", status: "scheduled" },
      data: { status: "rejected", result: "back to waiting by huda" },
    });
    expect(JSON.stringify(vUpdate.mock.calls[0][0].where.OR)).toContain("unknown:");
    expect(dUpdate.mock.calls[0][0]).toEqual({
      where: { id: "d9", status: "consumed" },
      data: { status: "answered", plannedFor: new Date(from), note: "back to waiting by huda" },
    });
    expect(dCreate).not.toHaveBeenCalled();
  });

  it("revives only one of several matching drafts (the newest), then falls to the next if it was lost", async () => {
    found();
    dFind.mockImplementation(async (a: { where: { status: string } }) =>
      a.where.status === "answered" ? [] : [{ id: "new", ar: "نص المنشور", en: null }, { id: "old", ar: "نص المنشور", en: null }],
    );
    dUpdate.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    await changeQueue({ op: "unschedule", id: "v1" }, who);
    expect(dUpdate.mock.calls.map((c) => c[0].where.id)).toEqual(["new", "old"]);
  });

  it("creates a new answered draft when the text was edited", async () => {
    found({ text: "edited text" });
    dFind.mockResolvedValue([{ id: "d9", ar: null, en: "original" }]);
    const r = await changeQueue({ op: "unschedule", id: "v1" }, who);
    expect(r.draft).toBe("created");
    expect(dUpdate).not.toHaveBeenCalled();
    expect(dCreate.mock.calls[0][0].data).toMatchObject({
      brand: "balqalam", status: "answered", en: "edited text", requestedBy: "huda",
      channel: "facebook", mediaUrls: ["https://cdn/a.png"], plannedFor: new Date(from),
    });
    expect(dCreate.mock.calls[0][0].data).not.toHaveProperty("ar");
  });

  it("puts Arabic text in ar", async () => {
    found({ text: "نص جديد" });
    dFind.mockResolvedValue([]);
    await changeQueue({ op: "unschedule", id: "v1" }, who);
    expect(dCreate.mock.calls[0][0].data.ar).toBe("نص جديد");
  });

  it("does not make a second waiting draft when one already waits", async () => {
    found();
    dFind.mockImplementation(async (a: { where: { status: string } }) =>
      a.where.status === "answered" ? [{ id: "w", ar: "نص المنشور", en: null }] : [],
    );
    const r = await changeQueue({ op: "unschedule", id: "v1" }, who);
    expect(r.draft).toBe("already-waiting");
    expect(dCreate).not.toHaveBeenCalled();
  });

  it("does not bring a draft back when another channel of the post went out or will", async () => {
    found({}, [{ id: "v2", status: "published", result: "ok" }]);
    const r = await changeQueue({ op: "unschedule", id: "v1" }, who);
    expect(r).toEqual({ ok: true, count: 1, draft: "none" });
    expect(dFind).not.toHaveBeenCalled();
    expect(dCreate).not.toHaveBeenCalled();
  });

  it("a definitely failed sibling does not block the return", async () => {
    found({}, [{ id: "v2", status: "failed", result: "Graph 400" }]);
    dFind.mockResolvedValue([]);
    expect((await changeQueue({ op: "unschedule", id: "v1" }, who)).draft).toBe("created");
  });

  it("takes a failed (not unknown) row back too", async () => {
    found({ status: "failed" });
    dFind.mockResolvedValue([]);
    await changeQueue({ op: "unschedule", id: "v1" }, who);
    expect(vUpdate.mock.calls[0][0].where.status).toBe("failed");
  });

  it("refuses when the sender claimed it between read and write, rolling back", async () => {
    found();
    vUpdate.mockResolvedValue({ count: 0 });
    vFindOne.mockResolvedValueOnce({ status: "scheduled", channel: "facebook", text: "t", mediaUrls: [], scheduledFor: null, piece: { brand: "b", variants: [] } })
      .mockResolvedValue({ status: "publishing", result: null });
    const r = await changeQueue({ op: "unschedule", id: "v1" }, who);
    expect(r.ok).toBe(false);
    expect(rolledBack).toBe(true);
    expect(dCreate).not.toHaveBeenCalled();
    expect(dUpdate).not.toHaveBeenCalled();
  });

  it("refuses a published, sending or missing row without writing", async () => {
    for (const status of ["published", "publishing", "rejected"]) {
      found({ status });
      expect((await changeQueue({ op: "unschedule", id: "v1" }, who)).error).toBe(CHANGED);
    }
    vFindOne.mockResolvedValue(null);
    expect((await changeQueue({ op: "unschedule", id: "v1" }, who)).error).toBe(CHANGED);
    expect(vUpdate).not.toHaveBeenCalled();
  });

  it("a database failure inside is a 500", async () => {
    vFindOne.mockRejectedValue(new Error("boom"));
    const r = await changeQueue({ op: "unschedule", id: "v1" }, who);
    expect(socialStatus(r)).toBe(500);
  });
});

describe("op validation", () => {
  it("rejects an unknown op", async () => {
    expect((await changeQueue({ op: "send" }, who)).ok).toBe(false);
    expect((await changeQueue(undefined, who)).ok).toBe(false);
  });
});
