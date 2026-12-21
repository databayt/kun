import { describe, expect, it } from "vitest";
import {
  addApproval,
  canPush,
  canUseSales,
  clearApproval,
  companyPhone,
  idsFilters,
  logTouch,
  getState,
  makeState,
  putState,
  namesOf,
  paidSchema,
  parseCompanies,
  parseMembers,
  pendingApprovals,
  phoneDigits,
  planTouch,
  stateSchema,
  stateTooBig,
  touchSchema,
  validCompanyId,
  validWave,
  CrmError,
  type Store,
} from "./sales";
import type { Profile } from "./profiles";

const ID = "123e4567-e89b-12d3-a456-426614174000";
const profile = (o: Partial<Profile>): Profile => ({ login: "x", github: "x", name: "X", os: "", department: null, departments: [], repos: [], catalog: "profile", ...o });

/** A recording fake of Twenty: GET companies/<id> answers the stage; everything else is logged. */
function twenty(stage: string, opts: { failPatch?: (fields: Record<string, unknown>) => boolean } = {}) {
  const calls: { method: string; path: string; body: unknown; auth: string | null }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: String(url).replace("https://crm-api.databayt.org/rest/", ""), body, auth: new Headers(init.headers).get("authorization") });
    if (method === "GET") return Response.json({ data: { company: { stage } } });
    if (method === "PATCH" && opts.failPatch?.(body)) return new Response("{}", { status: 400 });
    if (String(url).endsWith("/notes")) return Response.json({ data: { createNote: { id: "n1" } } });
    return Response.json({});
  }) as unknown as typeof fetch;
  return { f, calls };
}
const cfg = { key: "k" };
const at = () => new Date("2026-12-03T10:00:00Z");

describe("validation", () => {
  it("mirrors the Rust id and wave rules", () => {
    expect(validCompanyId(ID)).toBe(true);
    expect(validCompanyId("nope")).toBe(false);
    expect(validCompanyId(ID.replace("1", "g"))).toBe(false);
    expect(validWave("w2-final.1")).toBe(true);
    for (const w of ["", ".x", "a..b", "a/b", "x".repeat(65)]) expect(validWave(w)).toBe(false);
  });
  it("touch: kinds, note length and control chars, touch range", () => {
    expect(touchSchema.safeParse({ companyId: ID, kind: "sent", touch: 2 }).success).toBe(true);
    expect(touchSchema.safeParse({ companyId: ID, kind: "paid" }).success).toBe(true);
    expect(touchSchema.safeParse({ companyId: ID, kind: "other" }).success).toBe(false);
    expect(touchSchema.safeParse({ companyId: ID, kind: "note", note: "x".repeat(501) }).success).toBe(false);
    expect(touchSchema.safeParse({ companyId: ID, kind: "note", note: "a\u0000b" }).success).toBe(false);
    expect(touchSchema.safeParse({ companyId: ID, kind: "note", note: "line1\nline2" }).success).toBe(true);
    expect(touchSchema.safeParse({ companyId: ID, kind: "sent", touch: 100 }).success).toBe(false);
    expect(touchSchema.safeParse({ companyId: "x", kind: "sent" }).success).toBe(false);
    expect(paidSchema.safeParse({ companyId: ID }).success).toBe(true);
  });
  it("state: objects or null only", () => {
    expect(stateSchema.safeParse({ today: { rows: [] }, wave: null, metrics: {}, variants: null }).success).toBe(true);
    expect(stateSchema.safeParse({ today: [], wave: null, metrics: {}, variants: null }).success).toBe(false);
    expect(stateSchema.safeParse({ today: {} }).success).toBe(false);
    expect(stateTooBig({ a: "x".repeat(1_000_000) })).toBe(true);
  });
});

describe("rights", () => {
  it("sales department reads; only engine pushes", () => {
    expect(canUseSales(profile({ departments: ["sales"] }))).toBe(true);
    expect(canUseSales(profile({ departments: ["video"] }))).toBe(false);
    expect(canPush(profile({ engine: true }))).toBe(true);
    expect(canPush(profile({ departments: ["sales"] }))).toBe(false);
  });
});

describe("planTouch (what log.ts writes)", () => {
  const t = (kind: "sent" | "replied" | "paid" | "note", stage: string, extra = {}) => planTouch(stage, { companyId: ID, kind, ...extra }, "ali", "T");
  it("sent: SENT + lastOutreachAt, CONTACTED only before it, touch number best effort", () => {
    const p = t("sent", "PROSPECT", { touch: 3 });
    expect(p.stage).toBe("CONTACTED");
    expect(p.patches[0].fields).toEqual({ outreachStatus: "SENT", lastOutreachAt: "T", stage: "CONTACTED" });
    expect(p.patches[1]).toEqual({ fields: { lastTouchAt: "T", touchNumber: 3 }, bestEffort: true });
    expect(t("sent", "WARM").stage).toBeNull();
  });
  it("replied: stage alone first, then REPLIED", () => {
    const p = t("replied", "CONTACTED");
    expect(p.patches.map((x) => x.fields)).toEqual([{ stage: "WARM" }, { outreachStatus: "REPLIED" }]);
    expect(t("replied", "PROPOSAL").patches.map((x) => x.fields)).toEqual([{ outreachStatus: "REPLIED" }]);
  });
  it("paid: PAID unless already; note: a note with the login", () => {
    expect(t("paid", "WARM").patches).toEqual([{ fields: { stage: "PAID" } }]);
    expect(t("paid", "PAID").patches).toEqual([]);
    expect(t("note", "WARM", { note: "hi" }).note).toEqual({ title: "Note by ali", markdown: "hi" });
  });
});

describe("logTouch against a fake Twenty", () => {
  it("a note creates the note and links it, with the bearer key", async () => {
    const { f, calls } = twenty("WARM");
    const r = await logTouch(cfg, { companyId: ID, kind: "note", note: "called" }, "ali", f, at);
    expect(r).toEqual({ event: "note", stage: null });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET companies/${ID}`, "POST notes", "POST noteTargets"]);
    expect(calls[1].body).toEqual({ title: "Note by ali", bodyV2: { markdown: "called" } });
    expect(calls[2].body).toEqual({ noteId: "n1", targetCompanyId: ID });
    expect(calls.every((c) => c.auth === "Bearer k")).toBe(true);
  });
  it("a missing best-effort column does not fail a sent", async () => {
    const { f, calls } = twenty("COLD", { failPatch: (b) => "lastTouchAt" in b });
    const r = await logTouch(cfg, { companyId: ID, kind: "sent", touch: 1 }, "ali", f, at);
    expect(r.stage).toBe("CONTACTED");
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(2);
  });
  it("a required write that fails is an error", async () => {
    const { f } = twenty("COLD", { failPatch: () => true });
    await expect(logTouch(cfg, { companyId: ID, kind: "paid" }, "ali", f, at)).rejects.toMatchObject({ code: "crm_refused" });
  });
  it("no key is 503 crm_not_configured and nothing is sent", async () => {
    const { f, calls } = twenty("COLD");
    const e = await logTouch({ key: undefined }, { companyId: ID, kind: "paid" }, "ali", f, at).catch((x) => x);
    expect(e).toBeInstanceOf(CrmError);
    expect(e).toMatchObject({ code: "crm_not_configured", status: 503 });
    expect(calls).toHaveLength(0);
  });
  it("an unknown company is not_found; a note without text is refused", async () => {
    const gone = (async () => new Response("{}", { status: 404 })) as unknown as typeof fetch;
    await expect(logTouch(cfg, { companyId: ID, kind: "paid" }, "ali", gone, at)).rejects.toMatchObject({ code: "not_found" });
    await expect(logTouch(cfg, { companyId: ID, kind: "note" }, "ali", twenty("X").f, at)).rejects.toMatchObject({ status: 400 });
  });
  it("an unreachable CRM is 502 and does not carry the key", async () => {
    const down = (async () => {
      throw new Error("boom k");
    }) as unknown as typeof fetch;
    const e = await logTouch(cfg, { companyId: ID, kind: "paid" }, "ali", down, at).catch((x) => x);
    expect(e).toMatchObject({ code: "crm_unreachable", status: 502 });
    expect(String(e.message)).not.toContain("k ");
  });
});

describe("phone, names, pipeline readers", () => {
  it("phoneDigits: schoolPhone first, then the phones composite", () => {
    expect(phoneDigits({ data: { company: { schoolPhone: "+249 91-234" } } })).toBe("24991234");
    expect(phoneDigits({ data: { company: { phones: { primaryPhoneNumber: "912345678", primaryPhoneCallingCode: "+249" } } } })).toBe("249912345678");
    expect(phoneDigits({ data: { company: { phones: { primaryPhoneNumber: "249912345678", primaryPhoneCallingCode: "+249" } } } })).toBe("249912345678");
    expect(phoneDigits({ data: { company: {} } })).toBe("");
    expect(phoneDigits(null)).toBe("");
  });
  it("companyPhone returns only digits", async () => {
    const f = (async () => Response.json({ data: { company: { schoolPhone: "0501234567" } } })) as unknown as typeof fetch;
    expect(await companyPhone(cfg, ID, f)).toBe("0501234567");
  });
  it("parseMembers reads id and name only; parseCompanies reads the owner id", () => {
    const m = parseMembers({ data: { workspaceMembers: [{ id: "m1", name: { firstName: "Aseel", lastName: "" }, userEmail: "a@b.c" }, { id: "m2", name: { firstName: "", lastName: "" } }] } });
    expect([...m]).toEqual([["m1", "Aseel"]]);
    const r = parseCompanies({ data: { companies: [{ id: ID, name: "A", stage: "warm", accountOwnerId: "m1" }] } });
    expect(r.companies[0]).toMatchObject({ ownerId: "m1", owner: "" });
  });

  it("parseCompanies drops bad ids and reads the cursor", () => {
    const r = parseCompanies({ data: { companies: [{ id: ID, name: "A", stage: "warm" }, { id: "bad", name: "B" }] }, pageInfo: { hasNextPage: true, endCursor: "c" } });
    expect(r).toEqual({ companies: [{ id: ID, name: "A", stage: "WARM", ownerId: "", owner: "" }], next: "c" });
  });
  it("idsFilters chunks by 50", () => {
    const ids = Array.from({ length: 120 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`);
    expect(idsFilters([...ids, "bad"]).map((f) => f.split(",").length)).toEqual([50, 50, 20]);
  });
  it("namesOf makes one request per chunk", async () => {
    let n = 0;
    const f = (async () => {
      n++;
      return Response.json({ data: { companies: [{ id: ID, name: "A", stage: "WARM" }] } });
    }) as unknown as typeof fetch;
    expect(await namesOf(cfg, [ID], f)).toHaveLength(1);
    expect(n).toBe(1);
  });
});

function memoryStore(): Store {
  const kv = new Map<string, unknown>();
  return { get: async (k) => kv.get(k) ?? null, set: async (k, v) => void kv.set(k, v) };
}

describe("approvals and state in the store", () => {
  it("records, lists oldest first, keeps the first approval, clears", async () => {
    const s = memoryStore();
    expect(await pendingApprovals(s)).toEqual([]);
    await addApproval(s, { wave: "w2", by: "ali", at: "2026-12-03T10:00:00Z" });
    await addApproval(s, { wave: "w1", by: "abdout", at: "2026-12-03T09:00:00Z" });
    const again = await addApproval(s, { wave: "w2", by: "moed", at: "2026-12-03T11:00:00Z" });
    expect(again.by).toBe("ali");
    expect((await pendingApprovals(s)).map((a) => a.wave)).toEqual(["w1", "w2"]);
    await clearApproval(s, "w1", "abdout");
    expect((await pendingApprovals(s)).map((a) => a.wave)).toEqual(["w2"]);
  });
  it("ignores malformed approval rows", async () => {
    const s = memoryStore();
    await s.set("sales:approvals", [{ wave: "w3", by: "a", at: "t" }, { wave: "../x", by: "a", at: "t" }, null, "x"], "a");
    expect(await pendingApprovals(s)).toEqual([{ wave: "w3", by: "a", at: "t" }]);
  });
  it("getState reads back what putState wrote, and null before", async () => {
    const s = memoryStore();
    expect(await getState(s)).toBeNull();
    const st = makeState({ today: { rows: [] }, wave: null, metrics: null, variants: null }, "abdout", at());
    await putState(s, st);
    expect(await getState(s)).toEqual(st);
  });
  it("makeState stamps who and when", () => {
    const st = makeState({ today: null, wave: null, metrics: null, variants: null }, "abdout", at());
    expect(st).toMatchObject({ pushedBy: "abdout", pushedAt: "2026-12-03T10:00:00.000Z" });
  });
});

describe("out and the concurrent store", () => {
  it("accepts the Mac's `out` document, or none, and refuses an array", () => {
    const base = { today: null, wave: null, metrics: null, variants: null };
    expect(stateSchema.safeParse(base).success).toBe(true);
    expect(stateSchema.safeParse({ ...base, out: null }).success).toBe(true);
    expect(stateSchema.safeParse({ ...base, out: { asOf: "t", lanes: [] } }).success).toBe(true);
    expect(stateSchema.safeParse({ ...base, out: [] }).success).toBe(false);
  });
  it("the stored state keeps `out` for GET", async () => {
    const s = memoryStore();
    const st = makeState({ today: null, wave: null, metrics: null, variants: null, out: { lanes: [{ lane: "schools" }] } }, "abdout", at());
    await putState(s, st);
    expect((await getState(s))?.out).toEqual({ lanes: [{ lane: "schools" }] });
  });
  it("a read-modify-write that lost a race runs again on what the other writer wrote", async () => {
    const data = new Map<string, unknown>();
    let raced = false;
    const racy: Store = {
      get: async (k) => data.get(k) ?? null,
      set: async (k, v) => void data.set(k, v),
      mutate: async (k, fn, by) => {
        for (let i = 0; i < 3; i++) {
          const next = fn(data.get(k) ?? null);
          if (!raced) {
            raced = true;
            data.set(k, [{ wave: "w9", by: "other", at: "2026-12-03T08:00:00Z" }]); // someone wrote after our read
            continue;
          }
          if (next !== undefined) data.set(k, next);
          void by;
          return;
        }
      },
    };
    await addApproval(racy, { wave: "w1", by: "ali", at: "2026-12-03T09:00:00Z" });
    expect((await pendingApprovals(racy)).map((a) => a.wave)).toEqual(["w9", "w1"]);
  });
});
