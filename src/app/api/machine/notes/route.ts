import { db } from "@/lib/db";
import { authenticate, isResponse, json, readBody, sha256Hex } from "@/lib/machine/auth";
import { NOTE_MAX_BYTES, notePathSchema, putNoteSchema } from "@/lib/machine/contract";
import type {
  NoteDoc,
  NoteMeta,
  NoteResponse,
  NotesResponse,
  PutNoteResponse,
} from "@/lib/machine/contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE = 500;

interface MetaRow {
  path: string;
  hash: string;
  author: string;
  department: string | null;
  updatedAt: Date;
  deleted: boolean;
}

const toMeta = (n: MetaRow): NoteMeta => ({
  path: n.path,
  hash: n.hash,
  author: n.author,
  department: n.department,
  updatedAt: n.updatedAt.toISOString(),
  deleted: n.deleted,
});
const toDoc = (n: MetaRow & { body: string }): NoteDoc => ({ ...toMeta(n), body: n.body });

const isUniqueViolation = (e: unknown): boolean =>
  typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2002";

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const params = new URL(request.url).searchParams;

  const rawPath = params.get("path");
  if (rawPath !== null) {
    const path = notePathSchema.safeParse(rawPath);
    if (!path.success) return json({ error: "bad_request" }, 400);
    const note = await db.machineNote.findUnique({ where: { path: path.data } });
    if (!note) return json({ error: "not_found" }, 404);
    return json({ note: toDoc(note) } satisfies NoteResponse);
  }

  let since: Date | undefined;
  const rawSince = params.get("since");
  if (rawSince) {
    since = new Date(rawSince);
    if (Number.isNaN(since.getTime())) return json({ error: "bad_request" }, 400);
  }
  // The cursor is taken before the query: a write landing mid-query is re-read next time (>=), never missed.
  const start = new Date();
  const rows = await db.machineNote.findMany({
    where: since ? { updatedAt: { gte: since } } : {},
    orderBy: { updatedAt: "asc" },
    take: PAGE,
    select: {
      path: true,
      hash: true,
      author: true,
      department: true,
      updatedAt: true,
      deleted: true,
    },
  });
  const more = rows.length === PAGE;
  // `updatedAt` is stamped before a write commits, so a write in flight can land just behind `start`:
  // the cursor looks back a few seconds, and the client treats a note it already has as a no-op.
  const now = more ? rows[rows.length - 1].updatedAt.toISOString() : new Date(start.getTime() - 5000).toISOString();
  return json({ notes: rows.map(toMeta), now, more } satisfies NotesResponse);
}

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const input = await readBody(request, putNoteSchema);
  if (isResponse(input)) return input;
  if (new TextEncoder().encode(input.body).length > NOTE_MAX_BYTES)
    return json({ error: "too_large" }, 413);

  const isDelete = input.deleted === true;
  const body = isDelete ? "" : input.body;
  const hash = await sha256Hex(body);
  const { path, baseHash } = input;

  const conflict = async (): Promise<Response> => {
    const server = await db.machineNote.findUnique({ where: { path } });
    return json(
      { ok: false, error: "conflict", note: server ? toDoc(server) : null },
      409,
    );
  };

  const existing = await db.machineNote.findUnique({ where: { path } });

  if (existing) {
    // An idempotent retry: the write already landed.
    if (existing.hash === hash && existing.deleted === isDelete)
      return json({ ok: true, note: toMeta(existing) } satisfies PutNoteResponse);
    // A tombstone may be recreated by a writer that believes the note is new.
    const stale = existing.deleted
      ? baseHash !== null && baseHash !== existing.hash
      : existing.hash !== baseHash;
    if (stale) return conflict();

    // Conditional on the row still being what we read, so two racing writers cannot both win.
    const res = await db.machineNote.updateMany({
      where: { path, hash: existing.hash, deleted: existing.deleted },
      data: {
        body,
        hash,
        deleted: isDelete,
        author: auth.login,
        department: auth.profile.department ?? null,
      },
    });
    if (res.count === 0) return conflict();
  } else {
    try {
      await db.machineNote.create({
        data: {
          path,
          body,
          hash,
          deleted: isDelete,
          author: auth.login,
          department: auth.profile.department ?? null,
        },
      });
    } catch (e) {
      if (isUniqueViolation(e)) return conflict();
      throw e;
    }
  }

  const note = await db.machineNote.findUnique({ where: { path } });
  if (!note) return json({ error: "internal" }, 500);
  return json({ ok: true, note: toMeta(note) } satisfies PutNoteResponse);
}
