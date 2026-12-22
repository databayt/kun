// Shared plumbing of the /api/machine/sales/* routes: auth with a rights check, the MachineKv store, the CRM error answer.
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { authenticate, isResponse, json, type MachineAuth } from "./auth";
import { CrmError, StoreBusy, canPush, canRunSales, canUseSales, type Store } from "./sales";
import { LineError } from "./sales-line";

/** The caller, or the Response to return: 401/429 from authenticate, 403 when sales (or engine, or `run`) rights are missing; `any` lets every signed-in profile through (the jobs route filters by department itself). */
export async function salesAuth(request: Request, opts: { engine?: boolean; run?: boolean; any?: boolean } = {}): Promise<MachineAuth | Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  if (opts.any && !opts.engine && !opts.run) return auth;
  const may = opts.engine ? canPush : opts.run ? canRunSales : canUseSales;
  if (!may(auth.profile)) return json({ error: "forbidden" }, 403);
  return auth;
}

const isUnique = (e: unknown): boolean => typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2002";

/** The MachineKv-backed store. `mutate` is an optimistic lock on the row's updatedAt: a write that lost a race reads again and re-applies. */
export function salesStore(): Store {
  return {
    get: async (key) => (await db.machineKv.findUnique({ where: { key }, select: { value: true } }))?.value ?? null,
    set: async (key, value, by) => {
      const v = value as Prisma.InputJsonValue;
      await db.machineKv.upsert({ where: { key }, create: { key, value: v, updatedBy: by }, update: { value: v, updatedBy: by } });
    },
    mutate: async (key, fn, by) => {
      for (let attempt = 0; attempt < 6; attempt++) {
        const row = await db.machineKv.findUnique({ where: { key }, select: { value: true, updatedAt: true } });
        const next = fn(row?.value ?? null);
        if (next === undefined) return;
        const v = next as Prisma.InputJsonValue;
        if (!row) {
          try {
            await db.machineKv.create({ data: { key, value: v, updatedBy: by } });
            return;
          } catch (e) {
            if (isUnique(e)) continue; // someone created it first: read again
            throw e;
          }
        }
        const { count } = await db.machineKv.updateMany({ where: { key, updatedAt: row.updatedAt }, data: { value: v, updatedBy: by } });
        if (count === 1) return;
      }
      throw new StoreBusy();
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
