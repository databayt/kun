import { describe, expect, it } from "vitest";
import { ledgerHasContacts, MAX_DOC_BYTES, listDocs, putDoc, readDoc, validDocName, type DocsDb } from "./sales-shared";

function fakeDocs(): DocsDb {
  const rows = new Map<string, { value: unknown; updatedAt: Date }>();
  return {
    list: async (p) => [...rows].filter(([k]) => k.startsWith(p)).map(([key, r]) => ({ key, updatedAt: r.updatedAt })),
    read: async (k) => rows.get(k) ?? null,
    create: async (k, value, _by, updatedAt) => !rows.has(k) && !!rows.set(k, { value, updatedAt }),
    replace: async (k, base, value, _by, updatedAt) => rows.get(k)?.updatedAt.getTime() === base.getTime() && !!rows.set(k, { value, updatedAt }),
  };
}

const T = new Date("2026-12-22T10:00:00Z");
const holder = { leased: true, engine: false };
const row = { companyId: "c1", name: "", lane: "email", seg: "sd-A", to: "", variant: "email-ar@4", at: "x", status: "sent", resendId: "r@1", messageId: "<m@line>", events: [{ at: "x", kind: "delivered" }] };
const ledger = (o: Record<string, unknown> = {}) => ({ wave: "w1", createdAt: "x", rows: [{ ...row, ...o }] });

describe("shared documents", () => {
  it("takes only the named documents", () => {
    for (const n of ["ledger:w1", "proposal:w2.b", "policy-email", "checked", "hold", "state:email-clock"]) expect(validDocName(n), n).toBe(true);
    for (const n of ["ledger:", "ledger:../x", `ledger:${"a".repeat(41)}`, "state", "sales:state"]) expect(validDocName(n), n).toBe(false);
  });
  it("writes on the version it read and refuses a stale one", async () => {
    const db = fakeDocs();
    const first = await putDoc(db, { name: "hold", value: ["a"], base: null }, "owner", holder, T);
    const v1 = first.ok ? first.version : "";
    const second = await putDoc(db, { name: "hold", value: ["b"], base: v1 }, "owner", holder, T);
    const v2 = second.ok ? second.version : "";
    expect(v2 > v1).toBe(true);
    const stale = { ok: false, status: 409, error: "stale", version: v2 };
    expect(await putDoc(db, { name: "hold", value: ["c"], base: v1 }, "owner", holder, T)).toEqual(stale);
    expect(await putDoc(db, { name: "hold", value: ["c"], base: null }, "owner", holder, T)).toEqual(stale);
    expect(await readDoc(db, "hold")).toEqual({ name: "hold", version: v2, value: ["b"] });
    expect(await listDocs(db)).toEqual([{ name: "hold", version: v2 }]);
  });
  it("needs the lease, except the engine Mac's first import", async () => {
    const db = fakeDocs();
    const put = { name: "checked", value: [], base: null };
    const none = { ok: false, status: 409, error: "no_lease" };
    expect(await putDoc(db, put, "mate", { leased: false, engine: false }, T)).toEqual(none);
    expect((await putDoc(db, put, "owner", { leased: false, engine: true }, T)).ok).toBe(true);
    expect(await putDoc(db, put, "owner", { leased: false, engine: true }, T)).toEqual(none);
  });
  it("takes a ledger without contacts, with variant and message ids", async () => {
    expect((await putDoc(fakeDocs(), { name: "ledger:w1", value: ledger(), base: null }, "o", holder, T)).ok).toBe(true);
  });
  it("refuses a ledger with a name, an address, or an @", async () => {
    const no = { ok: false, status: 400, error: "contacts" };
    const bad = [
      ledger({ name: "A School" }),
      ledger({ to: "0900000000" }),
      ledger({ events: [{ kind: "note", note: "write to a@b.example" }] }),
      ledger({ extra: { "a@b.example": 1 } }),
      { ...ledger(), owner: "a@b.example" },
    ];
    for (const value of bad) expect(await putDoc(fakeDocs(), { name: "ledger:w1", value, base: null }, "o", holder, T)).toEqual(no);
  });
  it("refuses a document over the size limit", async () => {
    expect(await putDoc(fakeDocs(), { name: "hold", value: "x".repeat(MAX_DOC_BYTES), base: null }, "o", holder, T)).toMatchObject({ status: 413 });
  });
});

describe("notes stay home", () => {
  it("a ledger with a note on an event is refused, without one it passes", () => {
    const row = (e: object) => ({ rows: [{ companyId: "c1", name: "", to: "", events: [e] }] });
    expect(ledgerHasContacts(row({ kind: "note", note: "call 0912 345 678" }))).toBe(true);
    expect(ledgerHasContacts(row({ kind: "touch", touch: 1 }))).toBe(false);
  });
});
