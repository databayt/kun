import { describe, expect, it, vi } from "vitest";
import { resolveProfile, type Profile } from "./profiles";
import { canRunSales, type Store } from "./sales";
import { salesAuth } from "./sales-route";
import { LEASE_MS, claimSend, cleanNote, clearSend, importSends, readLease, releaseLease, sendsSchema, settleSend, takeLease, type Send, type SendsDb } from "./sales-runner";

// Every token finds a self-registered sales machine, except "engine", which finds the engine Mac.
vi.mock("@/lib/db", async () => {
  const { createHash } = await import("node:crypto");
  const engine = createHash("sha256").update("engine").digest("hex");
  return {
    db: {
      machine: {
        findUnique: async ({ where }: { where: { tokenHash: string } }) => ({ id: where.tokenHash, login: where.tokenHash === engine ? "abdout" : "stranger", name: "x", os: "", github: null, department: "sales", departments: ["sales"] }),
      },
    },
  };
});

const mac = { machineId: "m-mac", login: "owner" };
const win = { machineId: "m-win", login: "mate" };
const T = new Date("2026-12-22T10:00:00Z");
const later = (ms: number) => new Date(T.getTime() + ms);
const tick = () => new Promise((r) => setTimeout(r, 0));
const CO = "11111111-1111-4111-8111-111111111111";
const touch = { companyId: CO, lane: "email" as const, touch: 1, wave: "w1", variant: "email-ar@4" };

function mapStore() {
  const data = new Map<string, unknown>();
  return {
    get: async (k: string) => (await tick(), data.get(k) ?? null),
    set: async (k: string, v: unknown) => void data.set(k, v),
    mutate: async (k: string, fn: (c: unknown) => unknown) => {
      const next = fn(data.get(k) ?? null);
      if (next !== undefined) data.set(k, next);
    },
  } satisfies Store;
}

/** A table with the unique key: insert checks and writes in one step, every other call waits a turn first. */
function fakeDb() {
  const rows: Send[] = [];
  const calls: string[] = [];
  let n = 0;
  const key = (r: { companyId: string; lane: string; touch: number }) => `${r.companyId}|${r.lane}|${r.touch}`;
  const db: SendsDb = {
    insert: async (row) => {
      calls.push("insert");
      if (rows.some((r) => key(r) === key(row))) throw Object.assign(new Error("unique"), { code: "P2002" });
      const id = `s${++n}`;
      rows.push({ settledAt: null, note: null, ...row, id });
      return { id };
    },
    insertMissing: async (more) => {
      let added = 0;
      for (const r of more)
        if (!rows.some((x) => key(x) === key(r))) rows.push({ note: null, ...r, settledAt: r.settledAt ?? null, id: `s${++n}` }), added++;
      return added;
    },
    find: async (w) => (calls.push("find"), await tick(), rows.find((r) => ("id" in w ? r.id === w.id : key(r) === key(w))) ?? null),
    settle: async (id, machineId, data) => {
      const r = rows.find((x) => x.id === id && x.machineId === machineId && x.status === "claimed");
      if (r) Object.assign(r, data);
      return r ? 1 : 0;
    },
    clear: async (id) => {
      const i = rows.findIndex((x) => x.id === id && x.status !== "sent");
      if (i >= 0) rows.splice(i, 1);
      return i >= 0 ? 1 : 0;
    },
    list: async () => rows,
  };
  return { db, rows, calls };
}

async function leased(who = mac) {
  const store = mapStore();
  await takeLease(store, who, T);
  return store;
}

describe("the lease", () => {
  it("is taken when free, renewed by its holder, refused to the other", async () => {
    const store = mapStore();
    expect(await takeLease(store, mac, T)).toEqual({ ok: true, until: later(LEASE_MS).toISOString() });
    expect(await takeLease(store, win, later(1000))).toEqual({ ok: false, by: "owner", until: later(LEASE_MS).toISOString() });
    expect(await takeLease(store, mac, later(5000))).toEqual({ ok: true, until: later(LEASE_MS + 5000).toISOString() });
  });
  it("frees itself when it expires, and only its holder can release it", async () => {
    const store = await leased();
    await releaseLease(store, win, T);
    expect(await readLease(store, T)).toEqual({ by: "owner", until: later(LEASE_MS).toISOString() });
    expect(await readLease(store, later(LEASE_MS))).toBeNull();
    expect((await takeLease(store, win, later(LEASE_MS))).ok).toBe(true);
    await releaseLease(store, win, later(LEASE_MS + 1));
    expect(await readLease(store, later(LEASE_MS + 1))).toBeNull();
  });
  it("is the machine's, not the person's", async () => {
    const store = await leased();
    expect((await takeLease(store, { machineId: "m-other", login: "owner" }, T)).ok).toBe(false);
  });
});

describe("the claim", () => {
  it("two at once: exactly one goes through, decided by the insert", async () => {
    const store = await leased();
    const { db, calls } = fakeDb();
    const both = await Promise.all([claimSend(db, store, mac, touch, T), claimSend(db, store, mac, touch, T)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toEqual({ ok: false, error: "claimed", status: "claimed", by: "owner", at: T.toISOString() });
    expect(calls.slice(0, 2)).toEqual(["insert", "insert"]);
  });
  it("refuses the claiming machine asking again, whatever the status", async () => {
    const store = await leased();
    const { db } = fakeDb();
    const first = await claimSend(db, store, mac, touch, T);
    expect(await claimSend(db, store, mac, touch, T)).toMatchObject({ ok: false, error: "claimed" });
    if (first.ok) await settleSend(db, mac, first.id, "failed", undefined, T);
    expect(await claimSend(db, store, mac, touch, T)).toMatchObject({ ok: false, error: "claimed", status: "failed" });
  });
  it("needs a live lease of this machine, and inserts nothing without one", async () => {
    const { db, rows, calls } = fakeDb();
    const no = { ok: false, error: "no_lease" };
    expect(await claimSend(db, mapStore(), mac, touch, T)).toEqual(no);
    expect(await claimSend(db, await leased(), mac, touch, later(LEASE_MS))).toEqual(no);
    expect(await claimSend(db, await leased(win), mac, touch, T)).toEqual(no);
    expect([rows.length, calls.length]).toEqual([0, 0]);
  });
});

describe("settle, clear, import", () => {
  it("only the claiming machine settles, once", async () => {
    const { db, rows } = fakeDb();
    const c = await claimSend(db, await leased(), mac, touch, T);
    const id = c.ok ? c.id : "";
    expect(await settleSend(db, win, id, "sent", undefined, T)).toBe(false);
    expect(rows[0].status).toBe("claimed");
    expect(await settleSend(db, mac, id, "sent", undefined, T)).toBe(true);
    expect(await settleSend(db, mac, id, "failed", undefined, T)).toBe(false);
    expect(rows[0].status).toBe("sent");
  });
  it("clears a claimed or failed row, never a sent one", async () => {
    const { db, rows } = fakeDb();
    const store = await leased();
    const c = await claimSend(db, store, mac, touch, T);
    expect(await clearSend(db, c.ok ? c.id : "")).toBe("ok");
    const again = await claimSend(db, store, mac, touch, T);
    const id = again.ok ? again.id : "";
    await settleSend(db, mac, id, "sent", undefined, T);
    expect(await clearSend(db, id)).toBe("sent");
    expect(rows).toHaveLength(1);
    expect(await clearSend(db, "nothing")).toBe("not_found");
  });
  it("imports what was sent, skipping what is there", async () => {
    const { db, rows } = fakeDb();
    const row = { ...touch, at: "2026-12-01T08:00:00Z" };
    expect(await importSends(db, mac, [row, row, { ...row, touch: 2 }])).toBe(2);
    expect(rows.map((r) => r.status)).toEqual(["sent", "sent"]);
    expect(sendsSchema.safeParse({ action: "import", rows: Array(501).fill(row) }).success).toBe(false);
  });
  it("keeps no address or number in a note", () => {
    expect(cleanNote("550 no such user a.b@school.example, +249 900 000 000")).toBe("550 no such user [address] [number]");
    expect(cleanNote("550 5.1.1 user unknown, 2026-12-22")).toBe("550 5.1.1 user unknown, 2026-12-22");
  });
});

describe("the right to run", () => {
  const p = (login: string, github: string, o: Partial<Profile> = {}): Profile => ({ login, github, name: login, os: "", department: "sales", departments: ["sales"], repos: [], catalog: "profile", ...o });
  const row = (login: string, github: string) => ({ login, github, name: login, os: "", department: "sales", departments: ["sales"] });
  const statics = [p("mate", "mate-gh", { salesRun: true }), p("boss", "boss-gh", { engine: true })];
  it("is the engine Mac's, or written in the registry file", () => {
    expect(canRunSales(statics[1])).toBe(true);
    expect(canRunSales(statics[0])).toBe(true);
    expect(canRunSales(p("x", "x"))).toBe(false);
  });
  it("follows a person's second computer only when their file says run, never engine, never a row alone", () => {
    expect(canRunSales(resolveProfile(row("mate-pc", "mate-gh"), statics))).toBe(true);
    expect(canRunSales(resolveProfile(row("boss-pc", "boss-gh"), statics))).toBe(false);
    expect(canRunSales(resolveProfile(row("stranger", "nobody"), statics))).toBe(false);
  });
});

describe("the run routes", () => {
  const as = (token: string) => salesAuth(new Request("http://x", { headers: { authorization: `Bearer ${token}` } }), { run: true });
  it("answer 403 to a sales machine without the right, and let the engine Mac in", async () => {
    const no = await as("other");
    expect(no instanceof Response && no.status).toBe(403);
    expect(await as("engine")).not.toBeInstanceOf(Response);
  });
});
