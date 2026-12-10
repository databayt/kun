import { describe, expect, it } from "vitest";
import {
  REQUEST_TTL_MS,
  clearRequest,
  engineRequests,
  allJobs,
  jobsFromSettings,
  jobsView,
  pendingRequests,
  putJobStates,
  putSchema,
  requestJob,
  visibleJobs,
  type JobDef,
} from "./sales-jobs";
import type { Profile } from "./profiles";
import type { Store } from "./sales";

const profile = (o: Partial<Profile> = {}): Profile => ({ login: "x", github: "x", name: "X", os: "", department: null, departments: ["sales"], repos: ["hogwarts"], catalog: "profile", ...o });
const defs: JobDef[] = [
  { key: "funnel", department: "sales", repos: ["hogwarts"], confirm: null },
  { key: "mkan-crm-hygiene", department: "sales", repos: ["mkan"], confirm: null },
  { key: "hermes:mkan-demand-match", department: "sales", repos: ["mkan"], confirm: { en: "msgs tenants", ar: "رسائل" } },
  { key: "sales-sync", department: "sales", repos: ["hogwarts", "mkan", "kun"], confirm: null },
  { key: "domains", department: "tech", repos: null, confirm: null },
  { key: "gh:databayt/kun/ci.yml", department: "tech", repos: ["kun"], confirm: { en: "runs CI", ar: "تشغيل" } },
  { key: "sales-sync", department: "tech", repos: ["kun"], confirm: { en: "sync from tech", ar: "مزامنة" } },
];
const mapStore = (): Store & { m: Map<string, unknown> } => {
  const m = new Map<string, unknown>();
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
};
const now = new Date("2026-12-08T10:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

describe("the allowed list", () => {
  it("a missing or broken list allows nothing", () => {
    expect(jobsFromSettings({}, "sales")).toEqual([]);
    expect(jobsFromSettings({ jobs: "x" }, "sales")).toEqual([]);
    expect(jobsFromSettings(null, "sales")).toEqual([]);
    expect(jobsFromSettings({ jobs: [{ key: "a", repos: null }, { nokey: 1 }, { key: "a" }] }, "sales").map((j) => j.key)).toEqual(["a"]);
  });
  it("the shipped settings files parse, each listing filed under its department", () => {
    const all = allJobs();
    expect(all.every((j) => typeof j.key === "string" && typeof j.department === "string")).toBe(true);
    expect(all.length).toBeLessThanOrEqual(100);
  });
  it("the union keeps a key listed by two departments as two listings; a broken file costs only itself", () => {
    const u = allJobs({ sales: { jobs: [{ key: "k", repos: ["a"] }] }, tech: { jobs: [{ key: "k", repos: null }] }, rnd: "broken", video: { jobs: 5 } });
    expect(u.map((j) => `${j.department}:${j.key}`)).toEqual(["sales:k", "tech:k"]);
  });
  it("only jobs whose department is the profile's and whose repos intersect", () => {
    expect(visibleJobs(profile(), defs).map((j) => j.key)).toEqual(["funnel", "sales-sync"]);
    expect(visibleJobs(profile({ repos: ["mkan"] }), defs).length).toBe(3);
    expect(visibleJobs(profile({ departments: ["video"] }), defs)).toEqual([]);
  });
  it("a tech-only profile sees tech jobs and none of sales", () => {
    const t = profile({ departments: ["tech"], repos: ["kun"] });
    expect(visibleJobs(t, defs).map((j) => j.key)).toEqual(["domains", "gh:databayt/kun/ci.yml", "sales-sync"]);
    expect(visibleJobs(t, defs).every((j) => j.department === "tech")).toBe(true);
    expect(visibleJobs(profile({ departments: ["tech"], repos: ["mkan"] }), defs).map((j) => j.key)).toEqual(["domains"]);
  });
  it("a profile in both departments sees a key through either listing", () => {
    const b = profile({ departments: ["sales", "tech"], repos: ["kun"] });
    expect(visibleJobs(b, defs).filter((j) => j.key === "sales-sync").map((j) => j.department)).toEqual(["sales", "tech"]);
  });
});

describe("requests", () => {
  it("a job outside the list, or outside the caller's repos, is refused and stores nothing", async () => {
    const s = mapStore();
    expect(await requestJob(s, profile(), "ali", { key: "rm-everything", verb: "run" }, defs, now)).toEqual({ ok: false, reason: "unknown_job" });
    expect(await requestJob(s, profile(), "ali", { key: "mkan-crm-hygiene", verb: "run" }, defs, now)).toEqual({ ok: false, reason: "unknown_job" });
    expect(s.m.size).toBe(0);
    expect(await requestJob(s, profile(), "ali", { key: "funnel", verb: "run" }, [], now)).toMatchObject({ reason: "unknown_job" });
  });
  it("a run with a confirm text needs confirm:true", async () => {
    const s = mapStore();
    const p = profile({ repos: ["mkan"] });
    expect(await requestJob(s, p, "ali", { key: "hermes:mkan-demand-match", verb: "run" }, defs, now)).toMatchObject({ ok: false, reason: "confirm", why: { en: "msgs tenants" } });
    expect(s.m.size).toBe(0);
    expect((await requestJob(s, p, "ali", { key: "hermes:mkan-demand-match", verb: "run", confirm: true }, defs, now)).ok).toBe(true);
    expect((await requestJob(s, p, "ali", { key: "hermes:mkan-demand-match", verb: "pause" }, defs, now)).ok).toBe(true);
  });
  it("a tech-only profile cannot request a sales job, and a sales profile cannot request a tech one", async () => {
    const s = mapStore();
    const t = profile({ departments: ["tech"], repos: ["hogwarts"] });
    expect(await requestJob(s, t, "ali", { key: "funnel", verb: "run" }, defs, now)).toEqual({ ok: false, reason: "unknown_job" });
    expect(await requestJob(s, profile(), "ali", { key: "domains", verb: "run" }, defs, now)).toEqual({ ok: false, reason: "unknown_job" });
    expect(await requestJob(s, t, "ali", { key: "domains", verb: "run" }, defs, now)).toMatchObject({ ok: true });
  });
  it("a key in two departments: the confirm of any listing the caller sees is enforced", async () => {
    const s = mapStore();
    const sales = profile({ repos: ["kun"] });
    expect((await requestJob(s, sales, "ali", { key: "sales-sync", verb: "run" }, defs, now)).ok).toBe(true);
    const both = profile({ departments: ["sales", "tech"], repos: ["kun"] });
    expect(await requestJob(mapStore(), both, "ali", { key: "sales-sync", verb: "run" }, defs, now)).toMatchObject({ ok: false, reason: "confirm", why: { en: "sync from tech" } });
    expect((await requestJob(mapStore(), both, "ali", { key: "sales-sync", verb: "run", confirm: true }, defs, now)).ok).toBe(true);
    const tech = profile({ departments: ["tech"], repos: ["kun"] });
    expect(await requestJob(mapStore(), tech, "ali", { key: "gh:databayt/kun/ci.yml", verb: "run" }, defs, now)).toMatchObject({ reason: "confirm" });
    expect((await requestJob(mapStore(), tech, "ali", { key: "gh:databayt/kun/ci.yml", verb: "pause" }, defs, now)).ok).toBe(true);
  });
  it("a repo outside the profile is unknown even in the right department", async () => {
    const t = profile({ departments: ["tech"], repos: ["mkan"] });
    expect(await requestJob(mapStore(), t, "ali", { key: "gh:databayt/kun/ci.yml", verb: "run", confirm: true }, defs, now)).toEqual({ ok: false, reason: "unknown_job" });
  });
  it("one pending request per key+verb", async () => {
    const s = mapStore();
    const a = await requestJob(s, profile(), "ali", { key: "funnel", verb: "run" }, defs, now);
    const b = await requestJob(s, profile(), "sara", { key: "funnel", verb: "run" }, defs, now);
    expect(a.ok && b.ok && a.request.id === b.request.id).toBe(true);
    await requestJob(s, profile(), "sara", { key: "funnel", verb: "pause" }, defs, now);
    expect((await pendingRequests(s, now)).length).toBe(2);
  });
  it("deduplicates rows already stored twice", async () => {
    const s = mapStore();
    s.m.set("sales:job-requests", [
      { id: "1", key: "funnel", verb: "run", by: "a", at: ago(5000) },
      { id: "2", key: "funnel", verb: "run", by: "b", at: ago(1000) },
    ]);
    expect((await pendingRequests(s, now)).map((r) => r.id)).toEqual(["1"]);
  });
  it("an expired request is never returned, and a new one replaces it", async () => {
    const s = mapStore();
    s.m.set("sales:job-requests", [{ id: "old", key: "funnel", verb: "run", by: "a", at: ago(REQUEST_TTL_MS + 1000) }]);
    expect(await pendingRequests(s, now)).toEqual([]);
    expect(await engineRequests(s, defs, now)).toEqual([]);
    expect((await jobsView(s, profile(), defs, now)).pending).toEqual([]);
    const r = await requestJob(s, profile(), "ali", { key: "funnel", verb: "run" }, defs, now);
    expect(r.ok && r.request.id !== "old").toBe(true);
    expect((s.m.get("sales:job-requests") as unknown[]).length).toBe(1);
  });
  it("the engine reads only keys still in the list; clearing removes one", async () => {
    const s = mapStore();
    s.m.set("sales:job-requests", [
      { id: "1", key: "funnel", verb: "run", by: "a", at: ago(1000) },
      { id: "2", key: "gone", verb: "run", by: "a", at: ago(1000) },
    ]);
    expect((await engineRequests(s, defs, now)).map((r) => r.id)).toEqual(["1"]);
    await clearRequest(s, "1", "mac");
    expect((await engineRequests(s, defs, now)).length).toBe(0);
  });
});

describe("states", () => {
  it("keeps only the listed keys and shows the caller its own repos", async () => {
    const s = mapStore();
    const parsed = putSchema.parse({
      jobs: [
        { key: "funnel", state: "ok", paused: false, last_ok: "t", next: null, actions: ["run"] },
        { key: "mkan-crm-hygiene", state: "red", paused: false, lastOk: null, next: null, actions: [] },
        { key: "unlisted", state: "ok", paused: false, actions: [] },
      ],
    });
    await putJobStates(s, parsed.jobs, "mac", defs, now);
    const v = await jobsView(s, profile(), defs, now);
    expect(v.jobs.map((j) => j.key)).toEqual(["funnel"]);
    expect(v.jobs[0].lastOk).toBe("t");
    expect(v.pushedAt).toBe(now.toISOString());
  });
  it("stores the optional log tail and returns it; a bad one is refused", async () => {
    const s = mapStore();
    const log = { path: "~/x.md", at: "2026-12-10T07:00:00.000Z", lines: ["a", "b"] };
    const parsed = putSchema.parse({ jobs: [{ key: "funnel", state: "ok", paused: false, actions: ["log"], log }, { key: "domains", state: "ok", paused: false, actions: [] }] });
    await putJobStates(s, parsed.jobs, "mac", defs, now);
    const v = await jobsView(s, profile(), defs, now);
    expect(v.jobs[0].log).toEqual(log);
    expect("log" in parsed.jobs[1]).toBe(false);
    const row = { key: "funnel", state: "ok", paused: false, actions: [] };
    expect(putSchema.safeParse({ jobs: [{ ...row, log: { ...log, lines: Array(41).fill("x") } }] }).success).toBe(false);
    expect(putSchema.safeParse({ jobs: [{ ...row, log: { ...log, lines: ["x".repeat(201)] } }] }).success).toBe(false);
    expect(putSchema.safeParse({ jobs: [{ ...row, log: { ...log, lines: [1] } }] }).success).toBe(false);
  });
  it("a profile with no visible jobs gets empty lists, not an error", async () => {
    const s = mapStore();
    s.m.set("sales:job-requests", [{ id: "1", key: "funnel", verb: "run", by: "a", at: ago(1000) }]);
    s.m.set("sales:jobs", { jobs: [{ key: "funnel", state: "ok", paused: false, lastOk: null, next: null, actions: [] }], pushedAt: "t", pushedBy: "mac" });
    const v = await jobsView(s, profile({ departments: ["video"] }), defs, now);
    expect(v.jobs).toEqual([]);
    expect(v.pending).toEqual([]);
  });
  it("a tech profile sees tech states and requests only", async () => {
    const s = mapStore();
    s.m.set("sales:job-requests", [
      { id: "1", key: "funnel", verb: "run", by: "a", at: ago(1000) },
      { id: "2", key: "domains", verb: "run", by: "a", at: ago(1000) },
    ]);
    s.m.set("sales:jobs", { jobs: [{ key: "funnel", state: "ok" }, { key: "domains", state: "ok" }], pushedAt: "t", pushedBy: "mac" });
    const v = await jobsView(s, profile({ departments: ["tech"], repos: ["kun"] }), defs, now);
    expect(v.jobs.map((j) => j.key)).toEqual(["domains"]);
    expect(v.pending.map((r) => r.id)).toEqual(["2"]);
  });
});
