import { db } from "@/lib/db";
import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { heartbeatSchema } from "@/lib/machine/contract";
import type { HeartbeatResponse } from "@/lib/machine/contract";
import { dayKey } from "@/lib/machine/activity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Mark the login active for today (UTC). Best-effort: an error never breaks a heartbeat. */
async function markActive(login: string): Promise<void> {
  const day = dayKey(new Date());
  await db.machineDay
    .upsert({ where: { login_day: { login, day } }, create: { login, day }, update: {} })
    .catch(() => {});
}

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, heartbeatSchema);
  if (isResponse(body)) return body;
  await db.machine.update({
    where: { id: auth.machineId },
    data: {
      lastSeenAt: new Date(),
      appVersion: body.appVersion,
      // Older apps omit these: keep what is stored. A newer app sends the state; an error only while failed.
      ...(body.updateState
        ? { updateState: body.updateState, updateError: body.updateError ?? null }
        : {}),
      os: body.os,
      health: body.health,
      repos: body.repos,
      currentTask: body.currentTask,
      // Only overwrite when the machine sent a summary (older apps omit it).
      ...(body.readiness ? { readiness: body.readiness } : {}),
      ...(body.resources ? { resources: body.resources } : {}),
      ...(body.share ? { share: body.share } : {}),
      name: auth.profile.name,
    },
  });
  await markActive(auth.login);
  const unread = await db.machineMessage.count({ where: { toLogin: auth.login, readAt: null } });
  const res: HeartbeatResponse = { ok: true, serverTime: new Date().toISOString(), unread };
  return json(res);
}
