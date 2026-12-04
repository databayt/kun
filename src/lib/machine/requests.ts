// Requests to Abdout: a teammate asks in the Machine app, a lead approves once, the engine Mac's errand runner does it.
import type { MachineRequestView, RequestStatus, RequestType } from "./contract";
import type { Profile } from "./profiles";

export interface RequestRow {
  id: string;
  login: string;
  type: string;
  workspace: string | null;
  payload: unknown;
  status: string;
  note: string | null;
  decidedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  doneAt: Date | null;
}

/** Open = still waiting on a person or the runner. A repeat POST returns the open one. */
export const OPEN_STATUSES: RequestStatus[] = ["pending", "approved"];

/** Lead of any department, or engine rights (the Mac). */
export function canDecideRequest(profile: Profile): boolean {
  return profile.engine === true || (profile.leadOf ?? []).length > 0;
}

/** Only the engine Mac runs errands. */
export function isEngine(profile: Profile): boolean {
  return profile.engine === true;
}

/** pending -> approved|declined; approved -> done|failed; anything else is a no. */
export function nextRequestStatus(current: string, action: "approve" | "decline" | "done" | "failed"): RequestStatus | null {
  if (current === "pending" && action === "approve") return "approved";
  if (current === "pending" && action === "decline") return "declined";
  if (current === "approved" && (action === "done" || action === "failed")) return action;
  return null;
}

export function workspaceOf(type: string, payload: Record<string, unknown>): string | null {
  return type === "crm.user" && typeof payload.workspace === "string" ? payload.workspace : null;
}

export function toRequest(row: RequestRow): MachineRequestView {
  return {
    id: row.id,
    login: row.login,
    type: row.type as RequestType,
    workspace: row.workspace,
    payload: (row.payload ?? {}) as Record<string, unknown>,
    status: row.status as RequestStatus,
    note: row.note,
    decidedBy: row.decidedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    doneAt: row.doneAt ? row.doneAt.toISOString() : null,
  };
}

/** The one line Abdout reads in the app's "For you" (a machine message of kind "request"). */
export function requestText(login: string, type: string, workspace: string | null): string {
  return `${login} asks for ${type}${workspace ? ` (${workspace})` : ""} - approve or decline in Kun.`;
}
