/** The film mirror's database side (MachineKv rows `films:<login>`, no schema change) and the text the brief reads (kun#449). */
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { FILMS_KEY_PREFIX, filmsBodySchema, filmsSection, mergeFilms } from "./films";
import type { FilmsBody, FilmsRow, MirroredFilm } from "./films";

export const filmsKey = (login: string) => `${FILMS_KEY_PREFIX}${login}`;

export async function saveFilms(login: string, body: FilmsBody): Promise<void> {
  const value = body as unknown as Prisma.InputJsonValue;
  await db.machineKv.upsert({
    where: { key: filmsKey(login) },
    create: { key: filmsKey(login), value, updatedBy: login },
    update: { value, updatedBy: login },
  });
}

/** Every machine's rows, merged (one organisation: the machines table has no tenant). A row that no longer parses is skipped. */
export async function loadFilms(): Promise<MirroredFilm[]> {
  const rows = await db.machineKv.findMany({ where: { key: { startsWith: FILMS_KEY_PREFIX } }, select: { key: true, value: true } });
  const parsed: FilmsRow[] = [];
  for (const r of rows) {
    const p = filmsBodySchema.safeParse(r.value);
    if (p.success) parsed.push({ machine: r.key.slice(FILMS_KEY_PREFIX.length), at: p.data.at, films: p.data.films });
  }
  return mergeFilms(parsed);
}

/** The Films lines, or "" when there are none or the read fails (a failed read never fails a brief). */
export async function filmsText(): Promise<string> {
  try {
    return filmsSection(await loadFilms(), Date.now());
  } catch {
    return "";
  }
}
