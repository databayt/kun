import { describe, expect, it } from "vitest";
import { MAX_LIST, appliedSchema, canDecide, decideSchema, hasSecret, nextStatus, proposeSchema, toProposal } from "./brain";
import { profileFromRow, type Profile } from "./profiles";
import type { BrainProposal as Row } from "@/generated/prisma/client";

const profile = (o: Partial<Profile>): Profile => ({ login: "x", github: "x", name: "X", os: "", department: null, departments: [], repos: [], catalog: "profile", ...o });
const ok = { title: "Al-Ibda pays in four", slug: "al-ibda-pays", type: "project", body: "**Four instalments.**" };

describe("proposeSchema", () => {
  it("accepts a valid proposal, with or without a department", () => {
    expect(proposeSchema.safeParse(ok).success).toBe(true);
    expect(proposeSchema.safeParse({ ...ok, department: "sales" }).success).toBe(true);
  });
  it("rejects bad slugs, types and sizes", () => {
    for (const slug of ["Bad", "a--b", "-a", "a-", "a b", "../x", "x".repeat(65), ""]) expect(proposeSchema.safeParse({ ...ok, slug }).success, slug).toBe(false);
    expect(proposeSchema.safeParse({ ...ok, type: "decision" }).success).toBe(false);
    expect(proposeSchema.safeParse({ ...ok, title: "" }).success).toBe(false);
    expect(proposeSchema.safeParse({ ...ok, title: "t".repeat(121) }).success).toBe(false);
    expect(proposeSchema.safeParse({ ...ok, body: "" }).success).toBe(false);
    expect(proposeSchema.safeParse({ ...ok, body: "b".repeat(8193) }).success).toBe(false);
    expect(proposeSchema.safeParse({ ...ok, body: "b".repeat(8192) }).success).toBe(true);
  });
});

describe("decide / applied schemas", () => {
  it("decision is accept or reject", () => {
    expect(decideSchema.safeParse({ id: "a", decision: "accept" }).success).toBe(true);
    expect(decideSchema.safeParse({ id: "a", decision: "reject", reason: "dup" }).success).toBe(true);
    expect(decideSchema.safeParse({ id: "a", decision: "maybe" }).success).toBe(false);
  });
  it("applied needs a hex sha", () => {
    expect(appliedSchema.safeParse({ id: "a", sha: "ceeb431" }).success).toBe(true);
    expect(appliedSchema.safeParse({ id: "a", sha: "HEAD; rm" }).success).toBe(false);
  });
});

describe("canDecide", () => {
  it("engine decides anything", () => expect(canDecide(profile({ engine: true }), { department: null })).toBe(true));
  it("a lead decides their department only", () => {
    const lead = profile({ leadOf: ["sales"] });
    expect(canDecide(lead, { department: "sales" })).toBe(true);
    expect(canDecide(lead, { department: "tech" })).toBe(false);
    expect(canDecide(lead, { department: null })).toBe(false);
  });
  it("a self-registered lead (team.json lead_of) decides their department", () => {
    const row = { login: "abobaker", name: "Abobaker", os: "macos", github: null, department: "business", departments: ["business"] };
    expect(canDecide(profileFromRow(row), { department: "business" })).toBe(true);
    expect(canDecide(profileFromRow({ ...row, login: "ibrahim" }), { department: "business" })).toBe(false);
  });
  it("a plain member decides nothing", () => expect(canDecide(profile({}), { department: "sales" })).toBe(false));
});

describe("hasSecret", () => {
  it("flags keys and passwords", () => {
    expect(hasSecret({ title: "t", body: "key sk-ant-abcdefghijklmnopqrstuvwxyz" })).toBe(true);
    expect(hasSecret({ title: "t", body: "DATABASE_URL=postgres://u:pw1234@h/db" })).toBe(true);
    expect(hasSecret({ title: "password: hunter2hunter2", body: "x" })).toBe(true);
  });
  it("passes plain facts, emails and numbers", () => {
    expect(hasSecret({ title: "Price", body: "**24 SAR/student**, mail hi@databayt.org, max_tokens: 100000" })).toBe(false);
  });
});

describe("nextStatus", () => {
  it("moves only pending ones", () => {
    expect(nextStatus("pending", "accept")).toBe("accepted");
    expect(nextStatus("pending", "reject")).toBe("rejected");
    for (const s of ["accepted", "rejected", "applied"]) expect(nextStatus(s, "accept")).toBeNull();
  });
});

describe("toProposal", () => {
  const row = { id: "c1", author: "aseel", department: "sales", slug: "s", title: "T", type: "project", body: "b", status: "accepted", decidedBy: "abdout", decidedAt: new Date("2026-12-03T10:00:00Z"), reason: null, appliedSha: null, createdAt: new Date("2026-12-03T09:00:00Z"), updatedAt: new Date() } as Row;
  it("serialises dates and canDecide", () => {
    const p = toProposal(row, profile({ leadOf: ["sales"] }));
    expect(p).toMatchObject({ id: "c1", decidedAt: "2026-12-03T10:00:00.000Z", createdAt: "2026-12-03T09:00:00.000Z", canDecide: true });
    expect(toProposal({ ...row, decidedAt: null }, profile({})).decidedAt).toBeNull();
    expect(toProposal(row, profile({})).canDecide).toBe(false);
    expect("updatedAt" in p).toBe(false);
  });
  it("lists at most 100", () => expect(MAX_LIST).toBe(100));
});
