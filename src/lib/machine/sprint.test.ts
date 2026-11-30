import { beforeEach, describe, expect, it } from "vitest";
import {
  bundledSprintFile,
  currentEntry,
  loadSprintFile,
  nextEntry,
  resetSprintCache,
  sprintFileSchema,
  sprintFromEntry,
} from "./sprint";

const entry = (
  number: number,
  start: string,
  end: string,
  extra: object = {},
) => ({
  number,
  title: `Sprint ${number}`,
  start,
  end,
  goal: { en: `goal ${number}`, ar: `هدف ${number}` },
  goals: [],
  tasks: [],
  ...extra,
});
const doc = sprintFileSchema.parse({
  sprints: [
    entry(2, "2026-11-22", "2026-12-05"),
    entry(3, "2026-12-06", "2026-12-19", {
      goals: [{ id: "hogwarts", en: "H", ar: "ه", metric: null }],
    }),
    entry(5, "2027-01-10", "2027-01-23"),
  ],
});

describe("currentEntry / nextEntry", () => {
  it("is inclusive on the first and last day", () => {
    expect(currentEntry(doc, "2026-11-22")?.number).toBe(2);
    expect(currentEntry(doc, "2026-12-05")?.number).toBe(2);
    expect(currentEntry(doc, "2026-12-06")?.number).toBe(3);
  });
  it("finds the inside of a sprint", () => {
    expect(currentEntry(doc, "2026-11-30")?.number).toBe(2);
  });
  it("is null the day before the first sprint and in a gap", () => {
    expect(currentEntry(doc, "2026-11-21")).toBeNull();
    expect(currentEntry(doc, "2026-12-25")).toBeNull();
  });
  it("next is the earliest sprint starting after the date", () => {
    expect(nextEntry(doc, "2026-11-30")?.number).toBe(3);
    expect(nextEntry(doc, "2026-12-06")?.number).toBe(5);
    expect(nextEntry(doc, "2027-01-10")).toBeNull();
    expect(nextEntry(doc, "2026-01-01")?.number).toBe(2);
  });
});

describe("sprintFromEntry", () => {
  it("maps number, start, goals, the English goal and the end of the last day", () => {
    const s = sprintFromEntry(currentEntry(doc, "2026-12-10")!);
    expect(s).toEqual({
      title: "Sprint 3",
      goal: "goal 3",
      endsAt: "2026-12-19T23:59:59Z",
      number: 3,
      start: "2026-12-06",
      goals: [{ id: "hogwarts", en: "H", ar: "ه" }],
    });
  });
});

describe("schema", () => {
  it("tolerates unknown keys", () => {
    expect(
      sprintFileSchema.safeParse({
        extra: 1,
        sprints: [entry(1, "2026-01-01", "2026-01-02", { future: true })],
      }).success,
    ).toBe(true);
  });
  it("rejects a bad shape", () => {
    expect(
      sprintFileSchema.safeParse({ sprints: [{ number: 1 }] }).success,
    ).toBe(false);
    expect(
      sprintFileSchema.safeParse({
        sprints: [entry(1, "22/11/2026", "2026-01-02")],
      }).success,
    ).toBe(false);
  });
  it("the bundled copy parses", () => {
    expect(bundledSprintFile().sprints.length).toBeGreaterThan(0);
  });
});

const okFetch =
  (body: unknown, calls: string[] = []) =>
  async (url: string) => {
    calls.push(url);
    return { ok: true, json: async () => body };
  };

describe("loadSprintFile", () => {
  beforeEach(() => resetSprintCache());
  it("fetches the raw file", async () => {
    const calls: string[] = [];
    const out = await loadSprintFile({
      fetcher: okFetch(
        { sprints: [entry(9, "2030-01-01", "2030-01-14")] },
        calls,
      ),
    });
    expect(out.sprints[0].number).toBe(9);
    expect(calls).toEqual([
      "https://raw.githubusercontent.com/databayt/kun/main/departments/sprint.json",
    ]);
  });
  it("falls back to the bundled copy on a failed fetch", async () => {
    const out = await loadSprintFile({
      fetcher: async () => {
        throw new Error("down");
      },
    });
    expect(out).toEqual(bundledSprintFile());
  });
  it("falls back on a bad status and on a bad shape", async () => {
    expect(
      await loadSprintFile({
        fetcher: async () => ({ ok: false, json: async () => ({}) }),
      }),
    ).toEqual(bundledSprintFile());
    resetSprintCache();
    expect(
      await loadSprintFile({ fetcher: okFetch({ sprints: "nope" }) }),
    ).toEqual(bundledSprintFile());
  });
  it("caches for 5 minutes, then fetches again", async () => {
    const calls: string[] = [];
    let t = 1_000;
    const f = okFetch(
      { sprints: [entry(9, "2030-01-01", "2030-01-14")] },
      calls,
    );
    await loadSprintFile({ fetcher: f, now: () => t });
    t += 4 * 60_000;
    await loadSprintFile({ fetcher: f, now: () => t });
    expect(calls.length).toBe(1);
    t += 2 * 60_000;
    await loadSprintFile({ fetcher: f, now: () => t });
    expect(calls.length).toBe(2);
  });
  it("a failure is reused only briefly", async () => {
    let n = 0;
    let t = 0;
    const bad = async () => {
      n++;
      throw new Error("down");
    };
    await loadSprintFile({ fetcher: bad, now: () => t });
    await loadSprintFile({ fetcher: bad, now: () => t });
    expect(n).toBe(1);
    t += 31_000;
    await loadSprintFile({ fetcher: bad, now: () => t });
    expect(n).toBe(2);
  });
});
