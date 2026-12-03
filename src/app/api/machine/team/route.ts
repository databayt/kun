import { db } from "@/lib/db";
import { authenticate, isResponse, json } from "@/lib/machine/auth";
import { DEPARTMENTS, ONLINE_WINDOW_MS, readinessSchema, resourcesSchema, shareSchema } from "@/lib/machine/contract";
import type { MachineStatus, TeamResponse } from "@/lib/machine/contract";
import { allProfiles, resolveProfile } from "@/lib/machine/profiles";
import { healthOk } from "@/lib/machine/tasks";
import { countActiveDays, lastDays, setsFromRows } from "@/lib/machine/activity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const dept = new URL(request.url).searchParams.get("department");
  if (dept && !(DEPARTMENTS as readonly string[]).includes(dept))
    return json({ error: "bad_department" }, 400);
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
        ...(active
          ? { activeDays7: active.get(p.login)?.activeDays7 ?? 0, activeDays30: active.get(p.login)?.activeDays30 ?? 0 }
          : {}),
        ...(prompts ? { prompts7: prompts.get(p.login) ?? 0 } : {}),
      };
    });
  return json({ machines } satisfies TeamResponse);
}
