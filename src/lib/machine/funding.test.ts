import { describe, expect, it } from "vitest";
import { fundingStatusSchema, listPrograms, moveStatus, parseWave, sortPrograms, toProgram, twentyDatabaytFromEnv } from "./funding";
import { stateSchema } from "./sales";

const A = "123e4567-e89b-12d3-a456-426614174000";
const B = "223e4567-e89b-12d3-a456-426614174000";
const C = "323e4567-e89b-12d3-a456-426614174000";
const cfg = { key: "k" };

describe("funding status body", () => {
  it("accepts only the six movable statuses", () => {
    for (const s of ["PREPARING", "SUBMITTED", "INTERVIEW", "ACCEPTED", "REJECTED", "CLAIMED"]) expect(fundingStatusSchema.safeParse({ id: A, status: s }).success).toBe(true);
    for (const s of ["ELIGIBLE", "TO_REVIEW", "NOT_ELIGIBLE", "submitted", ""]) expect(fundingStatusSchema.safeParse({ id: A, status: s }).success).toBe(false);
    expect(fundingStatusSchema.safeParse({ id: "x", status: "SUBMITTED" }).success).toBe(false);
  });
});

describe("wave and programs", () => {
  const wave = parseWave({ wave: "f1", approved: { by: "abdout", at: "t" }, rows: [{ programId: B, variantId: "fund-grant-en@1" }, { programId: "bad" }] });
  it("parses the pushed proposal", () => {
    expect(wave).toEqual({ id: "f1", approved: { by: "abdout", at: "t" }, programIds: [B], variants: { [B]: "fund-grant-en@1" } });
    expect(parseWave(null)).toBeNull();
    expect(parseWave({ wave: "../x" })).toBeNull();
  });
  it("maps a record and sorts inWave first, deadline asc, nulls last", () => {
    const rec = (id: string, deadline: string | null) => ({ id, name: id, programType: "GRANT", status: "ELIGIBLE", deadline, applyUrl: "https://a.b", programUrl: { primaryLinkUrl: "https://p.q" }, ladderRung: 2 });
    const list = [toProgram(rec(A, null), wave), toProgram(rec(C, "2026-12-20T00:00:00Z"), wave), toProgram(rec(B, "2027-01-01T00:00:00Z"), wave)].map((x) => x!);
    expect(list[2].inWave).toBe(true);
    expect(list[2].variant).toBe("fund-grant-en@1");
    expect(list[0].programUrl).toBe("https://p.q");
    expect(sortPrograms(list).map((p) => p.id)).toEqual([B, C, A]);
  });
  it("503 without a key, key from TWENTY_DATABAYT_API_KEY", async () => {
    expect(twentyDatabaytFromEnv({}).key).toBeUndefined();
    expect(twentyDatabaytFromEnv({ TWENTY_DATABAYT_API_KEY: " s \n" }).key).toBe("s");
    await expect(listPrograms({ key: undefined }, null)).rejects.toMatchObject({ code: "crm_not_configured", status: 503 });
  });
  it("lists across pages", async () => {
    const f = (async (url: string) =>
      Response.json(String(url).includes("starting_after")
        ? { data: { fundingPrograms: [{ id: B, name: "b" }] }, pageInfo: { hasNextPage: false } }
        : { data: { fundingPrograms: [{ id: A, name: "a" }] }, pageInfo: { hasNextPage: true, endCursor: "c" } })) as unknown as typeof fetch;
    expect((await listPrograms(cfg, null, f)).length).toBe(2);
  });
});

describe("moveStatus", () => {
  it("patches the status and links a note to the program", async () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      calls.push({ method: init.method ?? "GET", path: String(url).replace("https://crm-api.databayt.org/rest/", ""), body: init.body ? JSON.parse(String(init.body)) : undefined });
      return Response.json({ data: { createNote: { id: "n1" } } });
    }) as unknown as typeof fetch;
    expect(await moveStatus(cfg, { id: A, status: "SUBMITTED", note: "sent" }, "ali", f)).toEqual({ status: "SUBMITTED" });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`PATCH fundingPrograms/${A}`, "POST notes", "POST noteTargets"]);
    expect(calls[0].body).toEqual({ status: "SUBMITTED" });
    expect(calls[2].body).toEqual({ noteId: "n1", targetFundingProgramId: A });
  });
});

describe("state schema", () => {
  it("still validates a push without funding, and takes one with it", () => {
    const base = { today: null, wave: null, metrics: null, variants: null };
    expect(stateSchema.safeParse(base).success).toBe(true);
    expect(stateSchema.safeParse({ ...base, funding: { wave: "f1" } }).success).toBe(true);
  });
});
