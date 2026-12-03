// The company brain, proposed from the Machine app: a teammate proposes a fact, a lead accepts or rejects it, and the Mac
// applies accepted ones to git (scripts/machine/brain-sync.mjs → .claude/memory/facts/). Logic only; the routes in
// src/app/api/machine/brain/ are thin. Mirrors sales.ts (rights, schemas).
import { z } from "zod";
import type { BrainProposal as BrainProposalRow } from "@/generated/prisma/client";
import type { BrainProposal } from "./contract";
import type { Profile } from "./profiles";
import { findSecrets, redact } from "./redact";

export const BRAIN_TYPES = ["user", "feedback", "project", "reference"] as const;
export const MAX_LIST = 100;
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const proposeSchema = z.object({
  title: z.string().trim().min(1).max(120),
  slug: z.string().max(64).regex(SLUG_RE),
  type: z.enum(BRAIN_TYPES),
  body: z.string().min(1).max(8192),
  department: z.string().trim().min(1).max(40).optional(),
});
export type ProposeInput = z.infer<typeof proposeSchema>;

export const decideSchema = z.object({
  id: z.string().min(1).max(64),
  decision: z.enum(["accept", "reject"]),
  reason: z.string().trim().max(500).optional(),
});
export const appliedSchema = z.object({
  id: z.string().min(1).max(64),
  sha: z.string().regex(/^[0-9a-f]{7,64}$/),
});

/** Engine rights (the Mac), or a lead of the proposal's department (departments/team.json lead_of). */
export function canDecide(profile: Profile, proposal: { department: string | null }): boolean {
  if (profile.engine === true) return true;
  return proposal.department !== null && (profile.leadOf ?? []).includes(proposal.department);
}

/** True when the proposal text (title + body) holds a secret: redaction would change it, or a pattern still matches. */
export function hasSecret(input: { title: string; body: string }): boolean {
  const text = `${input.title}\n${input.body}`;
  return redact(text).count > 0 || findSecrets(text).length > 0;
}

/** A stored row as the API answers it. */
export function toProposal(row: BrainProposalRow, profile: Profile): BrainProposal {
  return {
    id: row.id,
    author: row.author,
    department: row.department,
    slug: row.slug,
    title: row.title,
    type: row.type as BrainProposal["type"],
    body: row.body,
    status: row.status as BrainProposal["status"],
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    reason: row.reason,
    appliedSha: row.appliedSha,
    createdAt: row.createdAt.toISOString(),
    canDecide: canDecide(profile, row),
  };
}

/** The decision a pending proposal moves to; null when it is not pending (409). */
export function nextStatus(status: string, decision: "accept" | "reject"): "accepted" | "rejected" | null {
  if (status !== "pending") return null;
  return decision === "accept" ? "accepted" : "rejected";
}
