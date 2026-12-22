// The database behind sales-runner.ts and sales-shared.ts (they take these as arguments, so their tests need no database).
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import type { SendsDb } from "./sales-runner";
import type { DocsDb } from "./sales-shared";

export const sendsDb = (): SendsDb => ({
  insert: (row) => db.salesSend.create({ data: row, select: { id: true } }),
  insertMissing: async (rows) => (await db.salesSend.createMany({ data: rows, skipDuplicates: true })).count,
  find: async (where) => {
    const row = "id" in where
      ? await db.salesSend.findUnique({ where: { id: where.id } })
      : await db.salesSend.findUnique({ where: { companyId_lane_touch: where } });
    return row as Awaited<ReturnType<SendsDb["find"]>>;
  },
  settle: async (id, machineId, data) => (await db.salesSend.updateMany({ where: { id, machineId, status: "claimed" }, data })).count,
  clear: async (id) => (await db.salesSend.deleteMany({ where: { id, status: { in: ["claimed", "failed"] } } })).count,
  list: async ({ status, since, take }) =>
    (await db.salesSend.findMany({
      where: { ...(status ? { status } : {}), ...(since ? { claimedAt: { gte: since } } : {}) },
      orderBy: { claimedAt: "desc" },
      take,
    })) as Awaited<ReturnType<SendsDb["list"]>>,
});

const isUnique = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "P2002";

export const docsDb = (): DocsDb => ({
  list: (prefix) => db.machineKv.findMany({ where: { key: { startsWith: prefix } }, select: { key: true, updatedAt: true }, orderBy: { key: "asc" } }),
  read: (key) => db.machineKv.findUnique({ where: { key }, select: { value: true, updatedAt: true } }),
  create: async (key, value, by, at) => {
    try {
      await db.machineKv.create({ data: { key, value: value as Prisma.InputJsonValue, updatedBy: by, updatedAt: at } });
      return true;
    } catch (e) {
      if (isUnique(e)) return false;
      throw e;
    }
  },
  replace: async (key, base, value, by, at) =>
    (await db.machineKv.updateMany({ where: { key, updatedAt: base }, data: { value: value as Prisma.InputJsonValue, updatedBy: by, updatedAt: at } })).count === 1,
});
