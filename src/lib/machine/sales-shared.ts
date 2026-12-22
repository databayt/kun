// The documents both computers share (wave ledgers, proposals, the policy, the checked and held lists, the email clock), one
// MachineKv row each. A write names the version it read; the version is the row's updatedAt. A ledger travels without contacts.
import { z } from "zod";
import { waveId } from "./sales-runner";

export const SHARED_PREFIX = "sales:shared:";
export const MAX_DOC_BYTES = 400 * 1024;
const PLAIN_NAMES = ["policy-email", "checked", "hold", "state:email-clock"];
/** Fields whose values may hold an "@": the variant id and message ids. */
const AT_ALLOWED = new Set(["variant", "messageId", "resendId"]);

export function validDocName(name: string): boolean {
  if (PLAIN_NAMES.includes(name)) return true;
  const m = /^(?:ledger|proposal):(.+)$/.exec(name);
  return !!m && waveId.safeParse(m[1]).success;
}

export const putSchema = z.object({
  name: z.string().refine(validDocName),
  value: z.custom<unknown>((v) => v !== undefined && v !== null),
  base: z.string().datetime({ offset: true }).nullable(),
});

export interface DocsDb {
  list(prefix: string): Promise<{ key: string; updatedAt: Date }[]>;
  read(key: string): Promise<{ value: unknown; updatedAt: Date } | null>;
  /** False when the key exists already. */
  create(key: string, value: unknown, by: string, at: Date): Promise<boolean>;
  /** One statement: writes only when the row's updatedAt is still `base`. */
  replace(key: string, base: Date, value: unknown, by: string, at: Date): Promise<boolean>;
}

const hasAt = (v: unknown): boolean => {
  if (typeof v === "string") return v.includes("@");
  if (!v || typeof v !== "object") return false;
  return Object.entries(v).some(([k, x]) => k.includes("@") || (!AT_ALLOWED.has(k) && hasAt(x)));
};

/** Does a ledger still carry a contact: a name or an address on a row, a note on an event, or an "@" anywhere else? */
export function ledgerHasContacts(value: unknown): boolean {
  const rows = (value as { rows?: unknown } | null)?.rows;
  const named = Object.values(rows && typeof rows === "object" ? rows : {}).some((r) => {
    const row = r as { name?: unknown; to?: unknown; events?: unknown } | null;
    // A note is free text: it can hold a phone or a reply.
    const notes = (Array.isArray(row?.events) ? row.events : []).map((e) => (e as { note?: unknown } | null)?.note);
    return [row?.name, row?.to, ...notes].some((x) => x !== undefined && x !== null && x !== "");
  });
  return named || hasAt(value);
}

export async function listDocs(db: DocsDb): Promise<{ name: string; version: string }[]> {
  return (await db.list(SHARED_PREFIX)).map((r) => ({ name: r.key.slice(SHARED_PREFIX.length), version: r.updatedAt.toISOString() }));
}

export async function readDoc(db: DocsDb, name: string): Promise<{ name: string; version: string; value: unknown } | null> {
  const row = await db.read(SHARED_PREFIX + name);
  return row && { name, version: row.updatedAt.toISOString(), value: row.value };
}

export type Put =
  | { ok: true; version: string }
  | { ok: false; status: 400; error: "contacts" }
  | { ok: false; status: 413; error: "too_big" }
  | { ok: false; status: 409; error: "no_lease" }
  | { ok: false; status: 409; error: "stale"; version: string | null };

/** `leased`: the caller holds the lease. `engine`: the engine Mac, which may import a document that does not exist without it. */
export async function putDoc(
  db: DocsDb,
  input: { name: string; value: unknown; base: string | null },
  by: string,
  caller: { leased: boolean; engine: boolean },
  now: Date = new Date(),
): Promise<Put> {
  const { name, value, base } = input;
  if (new TextEncoder().encode(JSON.stringify(value)).length > MAX_DOC_BYTES) return { ok: false, status: 413, error: "too_big" };
  if (name.startsWith("ledger:") && ledgerHasContacts(value)) return { ok: false, status: 400, error: "contacts" };
  const key = SHARED_PREFIX + name;
  if (!caller.leased && !(caller.engine && base === null && !(await db.read(key)))) return { ok: false, status: 409, error: "no_lease" };
  // Always later than the version replaced, so two writes in one millisecond cannot share a version.
  const at = new Date(Math.max(now.getTime(), base === null ? 0 : Date.parse(base) + 1));
  const written = base === null ? await db.create(key, value, by, at) : await db.replace(key, new Date(base), value, by, at);
  if (written) return { ok: true, version: at.toISOString() };
  return { ok: false, status: 409, error: "stale", version: (await db.read(key))?.updatedAt.toISOString() ?? null };
}
