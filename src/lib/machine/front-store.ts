import "server-only";

import { db } from "@/lib/db";
import type { FrontStore } from "./front";

/**
 * The front layer's spend record in Postgres (model FrontSpend). Two kinds of row: `month:YYYY-MM` (team micro-dollars + `closed`)
 * and `day:YYYY-MM-DD:<login>` (calls). Each cap is ONE conditional statement on the row it locks, so concurrent requests, in any
 * number of isolates, cannot both pass: the second waits for the first row lock and then re-checks the new total.
 * `updatedAt` is set by hand because @updatedAt has no database default.
 */
export const prismaFrontStore: FrontStore = {
  async reserveDay(key, limit) {
    const rows = await db.$queryRaw<unknown[]>`
      INSERT INTO "FrontSpend" ("key", "calls", "updatedAt")
      VALUES (${key}::text, 1, CURRENT_TIMESTAMP)
      ON CONFLICT ("key") DO UPDATE
        SET "calls" = "FrontSpend"."calls" + 1, "updatedAt" = CURRENT_TIMESTAMP
        WHERE "FrontSpend"."calls" < ${limit}::integer
      RETURNING "calls"`;
    return rows.length > 0;
  },

  async releaseDay(key) {
    await db.$executeRaw`
      UPDATE "FrontSpend" SET "calls" = GREATEST(0, "calls" - 1), "updatedAt" = CURRENT_TIMESTAMP
      WHERE "key" = ${key}::text`;
  },

  async reserveMonth(key, estimate, cap) {
    const rows = await db.$queryRaw<unknown[]>`
      INSERT INTO "FrontSpend" ("key", "microUsd", "updatedAt")
      SELECT ${key}::text, ${estimate}::integer, CURRENT_TIMESTAMP
      WHERE ${estimate}::integer <= ${cap}::integer
      ON CONFLICT ("key") DO UPDATE
        SET "microUsd" = "FrontSpend"."microUsd" + ${estimate}::integer, "updatedAt" = CURRENT_TIMESTAMP
        WHERE NOT "FrontSpend"."closed"
          AND "FrontSpend"."microUsd" + ${estimate}::integer <= ${cap}::integer
      RETURNING "microUsd"`;
    return rows.length > 0;
  },

  async adjustMonth(key, delta) {
    await db.$executeRaw`
      UPDATE "FrontSpend" SET "microUsd" = GREATEST(0, "microUsd" + ${delta}::integer), "updatedAt" = CURRENT_TIMESTAMP
      WHERE "key" = ${key}::text`;
  },

  async closeMonth(key) {
    await db.$executeRaw`
      INSERT INTO "FrontSpend" ("key", "closed", "updatedAt") VALUES (${key}::text, true, CURRENT_TIMESTAMP)
      ON CONFLICT ("key") DO UPDATE SET "closed" = true, "updatedAt" = CURRENT_TIMESTAMP`;
  },
};
