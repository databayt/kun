import { describe, expect, it } from "vitest";
import {
  REQUEST_TTL_MS,
  clearRequest,
  engineRequests,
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
  { key: "funnel", repos: ["hogwarts"], confirm: null },
  { key: "mkan-crm-hygiene", repos: ["mkan"], confirm: null },
  { key: "hermes:mkan-demand-match", repos: ["mkan"], confirm: { en: "msgs tenants", ar: "رسائل" } },
  { key: "sales-sync", repos: ["hogwarts", "mkan", "kun"], confirm: null },
];
const mapStore = (): Store & { m: Map<string, unknown> } => {
  const m = new Map<string, unknown>();
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
};
const now = new Date("2026-12-08T10:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

describe("the allowed list", () => {
  it("a missing or broken list allows nothing", () => {
    expect(jobsFromSettings({})).toEqual([]);
    expect(jobsFromSettings({ jobs: "x" })).toEqual([]);
    expect(jobsFromSettings(null)).toEqual([]);
    expect(jobsFromSettings({ jobs: [{ key: "a", repos: null }, { nokey: 1 }, { key: "a" }] }).map((j) => j.key)).toEqual(["a"]);
  });
  it("the shipped settings.json parses", () => {
    expect(jobsFromSettings().every((j) => typeof j.key === "string")).toBe(true);
  });
  it("only jobs whose repos intersect the profile's", () => {
    expect(visibleJobs(profile(), defs).map((j) => j.key)).toEqual(["funnel", "sales-sync"]);
    expect(visibleJobs(profile({ repos: ["mkan"] }), defs).length).toBe(3);
    expect(visibleJobs(profile({ departments: ["video"] }), defs)).toEqual([]);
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
});
