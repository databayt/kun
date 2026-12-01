import { db } from "@/lib/db";
import { authenticate, isResponse, json } from "@/lib/machine/auth";
import { DEPARTMENTS, ONLINE_WINDOW_MS, readinessSchema, resourcesSchema, shareSchema } from "@/lib/machine/contract";
import type { MachineStatus, TeamResponse } from "@/lib/machine/contract";
import { allProfiles, resolveProfile } from "@/lib/machine/profiles";
import { healthOk } from "@/lib/machine/tasks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const dept = new URL(request.url).searchParams.get("department");
  if (dept && !(DEPARTMENTS as readonly string[]).includes(dept))
    return json({ error: "bad_department" }, 400);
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
      };
    });
  return json({ machines } satisfies TeamResponse);
}
