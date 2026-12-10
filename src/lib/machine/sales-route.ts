// Shared plumbing of the /api/machine/sales/* routes: auth with a rights check, the MachineKv store, the CRM error answer.
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { authenticate, isResponse, json, type MachineAuth } from "./auth";
import { CrmError, canPush, canUseSales, type Store } from "./sales";
import { LineError } from "./sales-line";

/** The caller, or the Response to return: 401/429 from authenticate, 403 when sales (or engine rights) are missing; `any` lets every signed-in profile through (the jobs route filters by department itself). */
export async function salesAuth(request: Request, opts: { engine?: boolean; any?: boolean } = {}): Promise<MachineAuth | Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  if (opts.any && !opts.engine) return auth;
  if (opts.engine ? !canPush(auth.profile) : !canUseSales(auth.profile)) return json({ error: "forbidden" }, 403);
  return auth;
}

/** The MachineKv-backed store. */
export function salesStore(): Store {
  return {
    get: async (key) => (await db.machineKv.findUnique({ where: { key }, select: { value: true } }))?.value ?? null,
    set: async (key, value, by) => {
      const v = value as Prisma.InputJsonValue;
      await db.machineKv.upsert({ where: { key }, create: { key, value: v, updatedBy: by }, update: { value: v, updatedBy: by } });
    },
  };
}

/** A CrmError as its response ({error:"crm_not_configured"} is 503); anything else is rethrown. */
export function crmFailure(e: unknown): Response {
  if (e instanceof CrmError) return json({ error: e.code }, e.status);
  throw e;
}

/** A LineError as its response ({error:"line_not_configured"} is 503); anything else is rethrown. */
export function lineFailure(e: unknown): Response {
  if (e instanceof LineError) return json({ error: e.code }, e.status);
  throw e;
}
