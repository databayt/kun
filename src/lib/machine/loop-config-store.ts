// No "server-only" import: lib/social-core.ts reads this and its tests load it in plain node.
import { db } from "@/lib/db";
import { defaultConfig, mergeConfig, type LoopConfigDoc, type LoopId } from "./loops";

/** The stored loop config over the defaults; the defaults when no row exists. */
export async function readLoopConfig(loop: LoopId): Promise<LoopConfigDoc> {
  const row = await db.loopConfig.findUnique({ where: { loop } });
  if (!row)
    return { loop, version: 0, updatedAt: null, updatedBy: null, config: defaultConfig(loop) };
  return {
    loop,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
    config: mergeConfig(loop, row.config),
  };
}
