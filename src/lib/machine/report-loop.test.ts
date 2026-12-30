import { describe, expect, it } from "vitest";
import type { MachineAuth } from "./auth";
import { forward } from "./report-loop";
import type { Department } from "./contract";
import type { Profile } from "./profiles";

const who = (departments: string[] = ["tech"]): MachineAuth => ({
  machineId: "cmabc123-x-12345678",
  login: "ali",
  profile: { login: "ali", github: "ali", name: "Ali", os: "", department: null, departments: departments as Department[], repos: [], catalog: "profile" } as Profile,
});
/** Runs one call against a fake service and returns the answer with what the service was sent. */
async function call(method: string, path: string, body?: unknown, o: { who?: MachineAuth; key?: string; status?: number; query?: string } = {}) {
  let sent: { url: string; auth: string | null; body: Record<string, unknown> | null } | null = null;
  const send = (async (url: URL, init: RequestInit) => {
    sent = { url: String(url), auth: new Headers(init.headers).get("authorization"), body: init.body ? JSON.parse(String(init.body)) : null };
    return Response.json({ ok: true }, { status: o.status ?? 200 });
  }) as unknown as typeof fetch;
  const req = new Request(`https://kun.test/api/machine/reports/${path}${o.query ?? ""}`, { method, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
  const r = await forward(req, path.split("/"), o.who ?? who(), o.key ?? "judge", send);
  return { status: r.status, sent: sent as { url: string; auth: string | null; body: Record<string, unknown> | null } | null };
}

describe("the report loop through kun", () => {
  it("passes reads on with the site's key and only the known query", async () => {
    const r = await call("GET", "queue", undefined, { query: "?after=5&waiting=1&x=2" });
    expect(r.status).toBe(200);
    expect(r.sent?.url).toBe("https://report.databayt.org/v1/queue?after=5&waiting=1");
    expect(r.sent?.auth).toBe("Bearer judge");
  });

  it("is for tech, support and ceo", async () => {
    expect((await call("GET", "queue", undefined, { who: who(["sales", "marketing"]) })).status).toBe(403);
    expect((await call("GET", "queue", undefined, { who: who(["sales", "support"]) })).status).toBe(200);
  });

  it("refuses the settings, unknown paths and the wrong method before anything is sent", async () => {
    for (const [m, p] of [["POST", "loop/config"], ["POST", "queue"], ["GET", "claims"], ["GET", "reports/../loop"], ["GET", "reports/rp0123456789/evidence/12"], ["POST", "reports/rp0123456789"]]) {
      const r = await call(m, p, m === "POST" ? {} : undefined);
      expect([p, r.status, r.sent]).toEqual([p, 404, null]);
    }
  });

  it("writes the person itself, and keeps auto", async () => {
    expect((await call("POST", "reports/rp0123456789/decision", { verdict: "take", by: "abdout" })).sent?.body?.by).toBe("ali");
    expect((await call("POST", "reports/rp0123456789/decision", { verdict: "take", by: "auto" })).sent?.body?.by).toBe("auto");
    expect((await call("POST", "loop/pause", { on: false, by: "abdout" })).sent?.body?.by).toBe("ali");
    expect((await call("POST", "loop/work", { repo: "hogwarts", number: 1, by: "abdout" })).sent?.body?.by).toBe("ali");
    expect((await call("POST", "loop/work", { repo: "hogwarts", number: 1 })).sent?.body).not.toHaveProperty("by");
  });

  it("signs a claim with the computer, so one person's two computers do not share it", async () => {
    const a = await call("POST", "claims", { key: "fix:hogwarts#1", by: "x", ttl: 60 });
    const b = await call("POST", "claims", { key: "fix:hogwarts#1", by: "x", ttl: 60 }, { who: { ...who(), machineId: "cmabc123-x-87654321" } });
    expect(a.sent?.body?.by).toBe("ali-12345678");
    expect(b.sent?.body?.by).toBe("ali-87654321");
    expect(String(a.sent?.body?.by)).toMatch(/^[A-Za-z0-9-]{1,39}$/);
  });

  it("gives the issue queue to a named computer only, signed with that computer", async () => {
    const moed = { ...who(["sales"]), login: "moedck", profile: { ...who(["sales"]).profile, queueRun: true } };
    expect((await call("POST", "issues/next", { by: "abdout", wait: 20 }, { who: moed })).sent?.body).toEqual({ by: "moedck-12345678", wait: 20 });
    expect((await call("POST", "issues/state", { repo: "kun", number: 7, by: "x", state: "done" }, { who: moed })).sent?.body?.by).toBe("moedck-12345678");
    expect((await call("GET", "issues", undefined, { who: moed })).status).toBe(200);
    expect((await call("GET", "queue", undefined, { who: moed })).status).toBe(403);
    expect((await call("GET", "issues")).status).toBe(200);
    expect((await call("POST", "issues/next", { by: "x" })).status).toBe(403);
    expect((await call("GET", "issues", undefined, { who: who(["sales"]) })).status).toBe(403);
    for (const w of [moed, who()]) expect([403, 404]).toContain((await call("POST", "issues/config", { on: false }, { who: w })).status);
  });

  it("answers a bad body, a missing key and a refused key without a 401", async () => {
    expect((await call("POST", "claims", "not json")).status).toBe(400);
    expect((await call("POST", "claims", "[]")).status).toBe(400);
    expect((await call("GET", "queue", undefined, { key: "" })).status).toBe(503);
    expect((await call("GET", "queue", undefined, { status: 401 })).status).toBe(503);
    expect((await call("GET", "queue", undefined, { status: 409 })).status).toBe(409);
  });
});
