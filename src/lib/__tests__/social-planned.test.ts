import { beforeEach, describe, expect, it, vi } from "vitest";

const draftFind = vi.fn();
const variantFind = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    socialDraftRequest: { findMany: (a: unknown) => draftFind(a) },
    socialVariant: { findMany: (a: unknown) => variantFind(a) },
  },
}));
vi.mock("@/lib/social-publish", () => ({ deliverPost: vi.fn() }));
vi.mock("@/lib/google-draft", () => ({ CRAFT_REFUSED_PREFIX: "craft-refused:", inlineDraftEnabled: () => false, draftWithGeminiFree: vi.fn() }));
vi.mock("@/lib/social-review", () => ({ sendReview: vi.fn() }));

import { calendarSlots, listAnswered, toAnsweredDraft } from "@/lib/social-core";
import { futurePlanned, isoWeekOf, khartoumClock, khartoumDay, parsePlannedFor } from "@/lib/social-planned";

describe("planned dates", () => {
  it("reads a pack's date and time as Africa/Khartoum (UTC+2)", () => {
    expect(parsePlannedFor("2026-12-08", "20:30")?.toISOString()).toBe("2026-12-08T18:30:00.000Z");
    // just after Khartoum midnight is still the previous day in UTC
    expect(parsePlannedFor("2026-12-08", "00:15")?.toISOString()).toBe("2026-12-07T22:15:00.000Z");
  });
  it("refuses a date or time that is not one", () => {
    expect(parsePlannedFor("2026-02-30", "20:30")).toBeNull();
    expect(parsePlannedFor("2026-12-08", "25:00")).toBeNull();
    expect(parsePlannedFor("8/12/2026", "20:30")).toBeNull();
  });
  it("the Khartoum day and clock of an instant", () => {
    const at = new Date("2026-12-07T22:15:00Z");
    expect(khartoumDay(at)).toBe("2026-12-08");
    expect(khartoumClock(at)).toBe("00:15");
    expect(isoWeekOf("2026-12-08")).toBe(50);
  });
  it("the composer prefills only a future time", () => {
    const now = Date.parse("2026-12-08T12:00:00Z");
    expect(futurePlanned("2026-12-08T18:30:00.000Z", now)?.toISOString()).toBe("2026-12-08T18:30:00.000Z");
    expect(futurePlanned("2026-12-08T11:00:00.000Z", now)).toBeNull();
    expect(futurePlanned(null, now)).toBeNull();
    expect(futurePlanned("junk", now)).toBeNull();
  });
});

const row = (over: Record<string, unknown> = {}) => ({
  id: "cabcdef123456",
  brand: "balqalam",
  brief: "brief line\nsecond",
  ar: "نص أول\nثان",
  en: null,
  mediaUrls: [],
  requestedBy: null,
  turn: 1,
  instruction: null,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  answeredAt: null,
  slot: null,
  feature: "timetable",
  ...over,
});

beforeEach(() => {
  draftFind.mockReset();
  variantFind.mockReset();
});

describe("plannedFor through the reads", () => {
  it("toAnsweredDraft returns it as ISO, or null", () => {
    expect(toAnsweredDraft(row({ plannedFor: new Date("2026-12-08T18:30:00Z") })).plannedFor).toBe("2026-12-08T18:30:00.000Z");
    expect(toAnsweredDraft(row()).plannedFor).toBeNull();
  });
  it("listAnswered orders dated drafts first and reads a month's worth", async () => {
    draftFind.mockResolvedValue([row({ plannedFor: new Date("2026-12-08T18:30:00Z") })]);
    const r = await listAnswered();
    expect(r.drafts?.[0].plannedFor).toBe("2026-12-08T18:30:00.000Z");
    const q = draftFind.mock.calls[0][0];
    expect(q.orderBy[0]).toEqual({ plannedFor: { sort: "asc", nulls: "last" } });
    expect(q.take).toBeGreaterThan(40);
    expect(q.select.plannedFor).toBe(true);
  });
});

describe("calendar: dated drafts without a slot", () => {
  const dated = (status: string, over: Record<string, unknown> = {}) => ({
    id: "cabcdef123456",
    brand: "balqalam",
    brief: "brief line\nsecond",
    ar: "نص أول",
    en: null,
    feature: "timetable",
    plannedFor: new Date("2026-12-08T18:30:00Z"),
    status,
    ...over,
  });
  const setup = (rows: unknown[]) =>
    draftFind.mockImplementation(async (a: { where: { slot?: unknown } }) => (a.where.slot === null ? rows : []));
  const extra = async () => (await calendarSlots("balqalam")).slots!.filter((s) => s.draftId === "cabcdef123456");

  it("an answered one is drafted, in a shape app 0.3.8 can read", async () => {
    setup([dated("answered")]);
    const [s] = await extra();
    expect(s).toMatchObject({ state: "drafted", date: "2026-12-08", week: 50, kind: "post", theme: "نص أول" });
    for (const k of ["key", "seq", "week", "slot", "date", "theme", "kind", "pillar", "feature", "persona", "angle", "slotGuide", "state", "draftId"]) {
      expect(s).toHaveProperty(k);
    }
    expect(typeof s.seq).toBe("number");
    // not a `<brand>#NNN` key, so the app's Draft button is refused locally
    expect(s.key).toMatch(/^balqalam#d/);
    expect(s.key).not.toMatch(/^[a-z]+#\d{3}$/);
  });
  it("the Khartoum day, not the UTC one, near midnight", async () => {
    setup([dated("answered", { plannedFor: new Date("2026-12-07T22:15:00Z") })]);
    expect((await extra())[0].date).toBe("2026-12-08");
  });
  it("consumed and scheduled is queued; consumed and published is published", async () => {
    setup([dated("consumed")]);
    variantFind.mockResolvedValue([{ status: "scheduled", text: "نص أول", piece: { brand: "balqalam" } }]);
    expect((await extra())[0].state).toBe("queued");
    variantFind.mockResolvedValue([{ status: "published", text: "نص أول", piece: { brand: "balqalam" } }]);
    expect((await extra())[0].state).toBe("published");
  });
  it("consumed with no matching variant (edited text) follows the planned time", async () => {
    variantFind.mockResolvedValue([]);
    setup([dated("consumed", { plannedFor: new Date("2020-01-01T00:00:00Z") })]);
    expect((await extra())[0].state).toBe("published");
    setup([dated("consumed", { plannedFor: new Date("2999-01-01T00:00:00Z") })]);
    expect((await extra())[0].state).toBe("queued");
  });
  it("plan slots are unchanged and listed first", async () => {
    setup([dated("answered")]);
    const slots = (await calendarSlots("balqalam")).slots!;
    expect(slots[0].key).toMatch(/^balqalam#\d{3}$/);
    expect(slots.at(-1)?.draftId).toBe("cabcdef123456");
  });
});
