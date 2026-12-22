// Two computers, one outreach department: the lease (who is sending now) and the claim (who owns one touch of one school).
// Logic only, on injected stores; the database adapters are in sales-runner-db.ts and the routes in
// src/app/api/machine/sales/{runner,sends}/. The holder is the MACHINE, never the login. Ids only, no contacts.
import { z } from "zod";
import { validCompanyId, type Store } from "./sales";

export const LEASE_KEY = "sales:runner";
export const LEASE_MS = 10 * 60_000;
export const MAX_IMPORT = 500;
export const MAX_SENDS = 500;
const MAX_SEND_NOTE = 200;

export interface Holder {
  machineId: string;
  login: string;
}
interface Lease {
  machineId: string;
  by: string;
  until: string;
}

/** The lease still running at `now`, or null. */
function liveLease(v: unknown, now: Date): Lease | null {
  const l = v as Partial<Lease> | null;
  if (!l || typeof l.machineId !== "string" || typeof l.until !== "string") return null;
  return Date.parse(l.until) > now.getTime() ? { machineId: l.machineId, by: String(l.by ?? ""), until: l.until } : null;
}

type LockedStore = Store & Required<Pick<Store, "mutate">>;

/** Takes the lease when it is free or expired, renews it when it is mine. */
export async function takeLease(
  store: LockedStore,
  who: Holder,
  now: Date = new Date(),
): Promise<{ ok: true; until: string } | { ok: false; by: string; until: string }> {
  const mine: Lease = { machineId: who.machineId, by: who.login, until: new Date(now.getTime() + LEASE_MS).toISOString() };
  let other: Lease | null = null;
  await store.mutate(
    LEASE_KEY,
    (cur) => {
      const l = liveLease(cur, now);
      other = l && l.machineId !== who.machineId ? l : null;
      return other ? undefined : mine;
    },
    who.login,
  );
  const held = other as Lease | null;
  return held ? { ok: false, by: held.by, until: held.until } : { ok: true, until: mine.until };
}

/** Frees my own lease; somebody else's stays. */
export async function releaseLease(store: LockedStore, who: Holder, now: Date = new Date()): Promise<void> {
  await store.mutate(LEASE_KEY, (cur) => (liveLease(cur, now)?.machineId === who.machineId ? {} : undefined), who.login);
}

export async function readLease(store: Store, now: Date = new Date()): Promise<{ by: string; until: string } | null> {
  const l = liveLease(await store.get(LEASE_KEY), now);
  return l && { by: l.by, until: l.until };
}

export async function holdsLease(store: Store, machineId: string, now: Date = new Date()): Promise<boolean> {
  return liveLease(await store.get(LEASE_KEY), now)?.machineId === machineId;
}

// ---------------------------------------------------------------------------------------------
// The sends
// ---------------------------------------------------------------------------------------------

const companyId = z.string().refine(validCompanyId);
const lane = z.enum(["email", "whatsapp"]);
export const waveId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/i);
const touchRow = {
  companyId,
  lane,
  touch: z.number().int().min(1).max(99),
  wave: waveId,
  variant: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._@-]{0,79}$/),
};
const sendId = z.string().min(1).max(64);

export const sendsSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("claim"), ...touchRow }),
  z.object({ action: z.literal("settle"), id: sendId, status: z.enum(["sent", "failed"]), note: z.string().max(2000).optional() }),
  z.object({ action: z.literal("clear"), id: sendId }),
  z.object({ action: z.literal("import"), rows: z.array(z.object({ ...touchRow, at: z.string().datetime({ offset: true }) })).max(MAX_IMPORT) }),
]);
export type TouchKey = { companyId: string; lane: "email" | "whatsapp"; touch: number };
export type ClaimInput = TouchKey & { wave: string; variant: string };
export type SendStatus = "claimed" | "sent" | "failed";

export interface NewSend extends ClaimInput {
  status: SendStatus;
  machineId: string;
  by: string;
  claimedAt: Date;
  settledAt?: Date;
}
export interface Send extends Omit<NewSend, "settledAt"> {
  id: string;
  settledAt: Date | null;
  note: string | null;
}

/** The slice of the SalesSend table used here. Every write is one conditional statement. */
export interface SendsDb {
  /** Throws `{code: "P2002"}` when (companyId, lane, touch) already has a row. */
  insert(row: NewSend): Promise<{ id: string }>;
  insertMissing(rows: NewSend[]): Promise<number>;
  find(where: TouchKey | { id: string }): Promise<Send | null>;
  /** Only a row that is still "claimed" by this machine; the number changed. */
  settle(id: string, machineId: string, data: { status: "sent" | "failed"; settledAt: Date; note: string | null }): Promise<number>;
  /** Only a row that is "claimed" or "failed"; the number deleted. */
  clear(id: string): Promise<number>;
  list(q: { status?: SendStatus; since?: Date; take: number }): Promise<Send[]>;
}

export type Claim =
  | { ok: true; id: string }
  | { ok: false; error: "no_lease" }
  | { ok: false; error: "claimed"; status: string; by: string; at: string };

/** The insert decides: the unique key lets exactly one caller through, and nothing is read before it but the lease. */
export async function claimSend(db: SendsDb, store: Store, who: Holder, input: ClaimInput, now: Date = new Date()): Promise<Claim> {
  if (!(await holdsLease(store, who.machineId, now))) return { ok: false, error: "no_lease" };
  const { companyId, lane, touch, wave, variant } = input;
  try {
    const { id } = await db.insert({ companyId, lane, touch, wave, variant, status: "claimed", machineId: who.machineId, by: who.login, claimedAt: now });
    return { ok: true, id };
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code !== "P2002") throw e;
    const row = await db.find({ companyId, lane, touch });
    // A row cleared in between: still refused, the next run may claim it.
    return { ok: false, error: "claimed", status: row?.status ?? "claimed", by: row?.by ?? "", at: row?.claimedAt.toISOString() ?? now.toISOString() };
  }
}

/** A send error can quote an address or a number; the table keeps neither. */
export const cleanNote = (note: string | undefined): string | null =>
  (note ?? "")
    .replace(/\S*@\S*/g, "[address]")
    // Nine digits or more is a phone; an SMTP code or a date stays readable.
    .replace(/\+?\d[\d\s().-]*\d/g, (m) => (m.replace(/\D/g, "").length >= 9 ? "[number]" : m))
    .trim()
    .slice(0, MAX_SEND_NOTE) || null;

export async function settleSend(db: SendsDb, who: Holder, id: string, status: "sent" | "failed", note?: string, now: Date = new Date()): Promise<boolean> {
  return (await db.settle(id, who.machineId, { status, settledAt: now, note: cleanNote(note) })) === 1;
}

/** A person looked: frees a claimed or failed touch. A sent one is never removed. */
export async function clearSend(db: SendsDb, id: string): Promise<"ok" | "sent" | "not_found"> {
  if ((await db.clear(id)) === 1) return "ok";
  return (await db.find({ id }))?.status === "sent" ? "sent" : "not_found";
}

/** What was sent before this table existed; rows already there stay as they are. */
export async function importSends(db: SendsDb, who: Holder, rows: (ClaimInput & { at: string })[]): Promise<number> {
  if (rows.length === 0) return 0;
  return db.insertMissing(
    rows.map(({ at, companyId, lane, touch, wave, variant }) => {
      const when = new Date(at);
      return { companyId, lane, touch, wave, variant, status: "sent" as const, machineId: who.machineId, by: who.login, claimedAt: when, settledAt: when };
    }),
  );
}
