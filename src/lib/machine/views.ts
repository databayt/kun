// The reads behind GET /api/machine/tasks and /team, shared with the MCP tools (src/lib/mcp/tools.ts).
// Moved out of the routes unchanged; the routes stay thin and behave exactly as before.
import { db } from "@/lib/db";
import type { MachineAuth } from "./auth";
import { DEPARTMENTS, ONLINE_WINDOW_MS, readinessSchema, resourcesSchema, shareSchema } from "./contract";
import type { Department, MachineStatus, TasksResponse, TeamResponse } from "./contract";
import { departmentBoard, holdings, ordersFor } from "./github";
import { allProfiles, resolveProfile } from "./profiles";
import { healthOk } from "./tasks";
import { countActiveDays, lastDays, setsFromRows } from "./activity";

export type ViewError = { error: "bad_department"; status: 400 } | { error: "department"; status: 403 } | { error: "upstream"; status: 502 };
export const isViewError = (x: unknown): x is ViewError => typeof x === "object" && x !== null && "error" in x && "status" in x;

/** The caller's tasks: held by him + the department's unheld ones in queue order + work orders made for him. */
export async function loadTasks(auth: MachineAuth, asked: string | null): Promise<TasksResponse | ViewError> {
  const dept = asked ?? auth.profile.department ?? auth.profile.departments[0];
  if (!dept || !(DEPARTMENTS as readonly string[]).includes(dept)) return { error: "bad_department", status: 400 };
  const department = dept as Department;
  if (!auth.profile.departments.includes(department)) return { error: "department", status: 403 };
  try {
    const [{ board, sprint }, held, orders] = await Promise.all([departmentBoard(department), holdings(auth.login), ordersFor(auth.login)]);
    // mine = held by this login + the department's unheld tasks, in queue order, then the work orders
    // made for him in other departments (de-duplicated by id; an order for someone else is never listed).
    const inDept = board.filter((t) => t.holder === auth.login || (t.holder === null && (!t.assignee || t.assignee === auth.login)));
    const seen = new Set(inDept.map((t) => t.id));
    const mine = [...inDept, ...orders.filter((t) => !seen.has(t.id))];
    return { sprint, mine, board, inProgress: held.inProgress.length, wipLimit: held.wipLimit };
  } catch {
    return { error: "upstream", status: 502 };
  }
}

/** Per-login active days over the last 30 UTC days, from MachineDay in one query. Null on any error. */
async function loadActiveDays(now: Date) {
  try {
    const days = lastDays(now);
    const rows = await db.machineDay.findMany({ where: { day: { in: days } }, select: { login: true, day: true } });
    return countActiveDays(days, setsFromRows(days, rows));
  } catch {
    return null;
  }
}

/** Prompts uploaded in the last 7 days, per author, in one grouped query. Null on any error. */
async function loadPrompts7(now: Date) {
  try {
    const rows = await db.machinePrompt.groupBy({
      by: ["author"],
      where: { createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.author, r._count._all]));
  } catch {
    return null;
  }
}

/** The roster with live status; `dept` must already be a valid department (or null). */
export async function loadTeam(dept: string | null): Promise<TeamResponse> {
  const now = new Date();
  const [active, prompts] = await Promise.all([loadActiveDays(now), loadPrompts7(now)]);
  const rows = await db.machine.findMany({
    select: { login: true, name: true, github: true, department: true, departments: true, os: true, lastSeenAt: true, health: true, currentTask: true, resources: true, share: true, readiness: true },
  });
  const byLogin = new Map(rows.map((r) => [r.login, r]));
  const statics = allProfiles();
  const staticLogins = new Set(statics.map((p) => p.login));
  // Static profiles first, then machines that registered themselves without one.
  const roster = [...statics, ...rows.filter((r) => !staticLogins.has(r.login)).map(resolveProfile)];
  const machines: MachineStatus[] = roster
    .filter((p) => !dept || p.departments.includes(dept as never))
    .map((p) => {
      const r = byLogin.get(p.login);
      const resources = resourcesSchema.safeParse(r?.resources);
      const share = shareSchema.safeParse(r?.share);
      const readiness = readinessSchema.safeParse(r?.readiness);
      return {
        login: p.login,
        name: p.name,
        os: r?.os || p.os,
        departments: p.departments,
        lastSeenAt: r?.lastSeenAt?.toISOString() ?? null,
        healthOk: healthOk(r?.health),
        currentTask: r?.currentTask ?? null,
        resources: (resources.success ? resources.data : null) ?? null,
        share: (share.success ? share.data : null) ?? null,
        readinessPercent: readiness.success ? readiness.data.percent : null,
        gate: (readiness.success ? readiness.data.gate : undefined) ?? null,
        online: !!r?.lastSeenAt && Date.now() - r.lastSeenAt.getTime() < ONLINE_WINDOW_MS,
        ...(active ? { activeDays7: active.get(p.login)?.activeDays7 ?? 0, activeDays30: active.get(p.login)?.activeDays30 ?? 0 } : {}),
        ...(prompts ? { prompts7: prompts.get(p.login) ?? 0 } : {}),
      };
    });
  return { machines };
}
