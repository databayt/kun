import { describe, expect, it } from "vitest";
import { requestCreateSchema, requestDecideSchema } from "./contract";
import type { Profile } from "./profiles";
import { canDecideRequest, isEngine, nextRequestStatus, requestText, toRequest, workspaceOf } from "./requests";

const profile = (o: Partial<Profile>): Profile => ({ login: "x", github: "x", name: "X", os: "", department: null, departments: [], repos: [], catalog: "profile", ...o });

describe("requestCreateSchema", () => {
  it("accepts every type; payload defaults to {}", () => {
    for (const type of ["github.invite", "slack.invite", "neon.member", "mailbox", "gist.share"]) expect(requestCreateSchema.safeParse({ type }).success, type).toBe(true);
  });
  it("crm.user needs a clean workspace", () => {
    expect(requestCreateSchema.safeParse({ type: "crm.user" }).success).toBe(false);
    expect(requestCreateSchema.safeParse({ type: "crm.user", payload: { workspace: "../x" } }).success).toBe(false);
    expect(requestCreateSchema.safeParse({ type: "crm.user", payload: { workspace: "databayt" } }).success).toBe(true);
  });
  it("rejects unknown types and huge payloads", () => {
    expect(requestCreateSchema.safeParse({ type: "root.shell" }).success).toBe(false);
    expect(requestCreateSchema.safeParse({ type: "mailbox", payload: { a: "x".repeat(5000) } }).success).toBe(false);
  });
});

describe("decide", () => {
  it("approve or decline only", () => {
    expect(requestDecideSchema.safeParse({ decision: "approve" }).success).toBe(true);
    expect(requestDecideSchema.safeParse({ decision: "decline", note: "no" }).success).toBe(true);
    expect(requestDecideSchema.safeParse({ decision: "accept" }).success).toBe(false);
  });
  it("leads and engine decide; members do not", () => {
    expect(canDecideRequest(profile({ engine: true }))).toBe(true);
    expect(canDecideRequest(profile({ leadOf: ["sales"] }))).toBe(true);
    expect(canDecideRequest(profile({}))).toBe(false);
  });
  it("only engine runs errands", () => {
    expect(isEngine(profile({ engine: true }))).toBe(true);
    expect(isEngine(profile({ leadOf: ["sales"] }))).toBe(false);
  });
});

describe("nextRequestStatus", () => {
  it("walks pending -> approved -> done|failed", () => {
    expect(nextRequestStatus("pending", "approve")).toBe("approved");
    expect(nextRequestStatus("pending", "decline")).toBe("declined");
    expect(nextRequestStatus("approved", "done")).toBe("done");
    expect(nextRequestStatus("approved", "failed")).toBe("failed");
  });
  it("refuses everything else", () => {
    expect(nextRequestStatus("pending", "done")).toBeNull();
    expect(nextRequestStatus("approved", "approve")).toBeNull();
    expect(nextRequestStatus("done", "failed")).toBeNull();
    expect(nextRequestStatus("declined", "approve")).toBeNull();
  });
});

describe("helpers", () => {
  it("workspaceOf is crm.user only", () => {
    expect(workspaceOf("crm.user", { workspace: "databayt" })).toBe("databayt");
    expect(workspaceOf("mailbox", { workspace: "databayt" })).toBeNull();
  });
  it("toRequest serialises dates", () => {
    const d = new Date("2026-12-04T00:00:00Z");
    const r = toRequest({ id: "a", login: "x", type: "mailbox", workspace: null, payload: { a: 1 }, status: "pending", note: null, decidedBy: null, createdAt: d, updatedAt: d, doneAt: null });
    expect(r.createdAt).toBe("2026-12-04T00:00:00.000Z");
    expect(r.doneAt).toBeNull();
  });
  it("requestText names who and what", () => expect(requestText("ali", "crm.user", "databayt")).toContain("ali asks for crm.user (databayt)"));
});
