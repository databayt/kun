import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Profile } from "./profiles";
import { MAX_CLIENTS, MAX_WORDS, buildWords, cleanName, clientNames, forgetClients } from "./words";

const profile = (o: Partial<Profile> = {}): Profile => ({ login: "x", github: "x", name: "X", os: "", department: null, departments: ["sales"], repos: ["hogwarts"], catalog: "profile", ...o });
const ID = (n: number) => `123e4567-e89b-12d3-a456-${String(n).padStart(12, "0")}`;

/** A fake Twenty: companies by the stage list in the filter, so payments, deals and leads come back apart. */
function twenty(byStage: Record<string, string[]> | "fail", counter = { calls: 0 }) {
  const f = (async (url: string) => {
    counter.calls++;
    if (byStage === "fail") return new Response("{}", { status: 500 });
    const path = decodeURIComponent(String(url));
    if (path.includes("workspaceMembers")) return Response.json({ data: { workspaceMembers: [] } });
    const key = path.includes('"PAID"') ? "PAID" : path.includes('"WARM"') ? "DEAL" : "LEAD";
    const names = byStage[key] ?? [];
    return Response.json({ data: { companies: names.map((name, i) => ({ id: ID(i + 1), name, stage: "X" })) } });
  }) as unknown as typeof fetch;
  return { f, counter };
}

beforeEach(() => {
  forgetClients();
  vi.stubEnv("TWENTY_API_KEY", "test-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("cleanName", () => {
  it("keeps names and drops notes, phones, emails, links, control characters and bad lengths", () => {
    expect(cleanName("Noor School (Omdurman branch)")).toBe("Noor School");
    expect(cleanName("مدرسة النور")).toBe("مدرسة النور");
    expect(cleanName("Noor +249 912 345 678")).toBe("");
    expect(cleanName("a@b.org")).toBe("");
    expect(cleanName("https://noor.sd")).toBe("");
    expect(cleanName("bad\u0007name")).toBe("");
    expect(cleanName("x")).toBe("");
    expect(cleanName("n".repeat(41))).toBe("");
    expect(cleanName(42)).toBe("");
  });
});

describe("buildWords", () => {
  it("orders products, people, clients, then repos and departments, with the Arabic of products only", () => {
    const { words, at } = buildWords({ profiles: [{ name: "Ali Aseel", repos: ["kun", "catalog"] }], clients: ["Noor School"], now: new Date("2026-12-18T00:00:00Z") });
    expect(at).toBe("2026-12-18T00:00:00.000Z");
    const kinds = words.map((w) => w.kind);
    const order = ["product", "person", "client", "repo", "department"];
    expect([...kinds].sort((a, b) => order.indexOf(a) - order.indexOf(b))).toEqual(kinds);
    expect(words[0]).toEqual({ w: "Hogwarts", kind: "product", also: ["هوغوارتس"] });
    expect(words.find((w) => w.w === "Ali Aseel")).toEqual({ w: "Ali Aseel", kind: "person" });
    expect(words.find((w) => w.w === "Noor School")?.also).toBeUndefined();
    expect(words.some((w) => w.w === "catalog" && w.kind === "repo")).toBe(true);
  });

  it("has no duplicates, ignoring case, and the first (higher priority) kind wins", () => {
    const { words } = buildWords({ profiles: [{ name: "kun", repos: ["HOGWARTS", "Tech"] }], clients: ["KUN", "noor", "Noor"] });
    const keys = words.map((w) => w.w.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
    expect(words.find((w) => w.w.toLowerCase() === "kun")?.kind).toBe("product");
    expect(words.filter((w) => w.kind === "client")).toHaveLength(1);
    expect(words.filter((w) => w.w.toLowerCase() === "tech")).toHaveLength(1); // repo first, the department is the duplicate
  });

  it("caps clients at 200 and the list at 400", () => {
    const clients = Array.from({ length: 500 }, (_, i) => `School ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}x`);
    const a = buildWords({ profiles: [], clients });
    expect(a.words.filter((w) => w.kind === "client")).toHaveLength(MAX_CLIENTS);
    const people = Array.from({ length: 600 }, (_, i) => ({ name: `Person ${i}x`, repos: [] }));
    const b = buildWords({ profiles: people, clients });
    expect(b.words).toHaveLength(MAX_WORDS);
    expect(b.words.every((w) => w.w.length >= 2 && w.w.length <= 40)).toBe(true);
  });
});

describe("clientNames", () => {
  const books = { PAID: ["Paid School"], DEAL: ["Deal School", "Paid School"], LEAD: ["Lead School"] };

  it("gives deals and payments before leads, and nothing without canUseCrm", async () => {
    const t = twenty(books);
    const names = await clientNames(profile(), t.f);
    expect(names).toEqual(["Paid School", "Deal School", "Paid School", "Lead School"]);
    for (const p of [profile({ departments: ["tech"] }), profile({ repos: ["mkan"] }), profile({ repos: [] })]) {
      const t2 = twenty(books);
      expect(await clientNames(p, t2.f)).toEqual([]);
      expect(t2.counter.calls).toBe(0);
    }
  });

  it("never reads mkan, even for a person who may use it", async () => {
    const t = twenty(books);
    await clientNames(profile({ repos: ["mkan"] }), t.f);
    expect(t.counter.calls).toBe(0);
  });

  it("keeps the CRM part for ten minutes, per repo, and gates it per caller", async () => {
    const t = twenty(books);
    await clientNames(profile(), t.f, 1_000);
    const after = t.counter.calls;
    await clientNames(profile(), t.f, 1_000 + 9 * 60_000);
    expect(t.counter.calls).toBe(after);
    expect(await clientNames(profile({ departments: ["tech"] }), t.f, 1_000 + 9 * 60_000)).toEqual([]);
    await clientNames(profile(), t.f, 1_000 + 11 * 60_000);
    expect(t.counter.calls).toBeGreaterThan(after);
  });

  it("returns [] when Twenty has no key", async () => {
    vi.stubEnv("TWENTY_API_KEY", "");
    const t = twenty(books);
    expect(await clientNames(profile(), t.f)).toEqual([]);
    expect(t.counter.calls).toBe(0);
  });

  it("returns [] when Twenty fails, and buildWords still answers the rest", async () => {
    const names = await clientNames(profile(), twenty("fail").f);
    expect(names).toEqual([]);
    expect(buildWords({ profiles: [{ name: "Ali", repos: [] }], clients: names }).words.length).toBeGreaterThan(8);
  });
  it("leaves out test rows and a bot's own record", () => {
    for (const x of ["⚠ e2e test — delete me", "Chatbot", "Demo school"]) expect(cleanName(x)).toBe("");
    expect(cleanName("Contest Academy")).toBe("Contest Academy");
  });
});
