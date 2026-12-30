// Profile lookups over the generated JSON (Cloudflare has no fs). Regenerate with
// `pnpm exec tsx scripts/machine-profiles.mts` after editing machines/*.json or departments/*/pack.json.
import { DEPARTMENTS } from "./contract";
import type { Department } from "./contract";
import { DEPARTMENT_PACKS, LEADS, MACHINE_PROFILES } from "./profiles.generated";

export interface Profile {
  login: string;
  /** The GitHub login that may self-register this machine (lowercase); "" when nobody has confirmed it. */
  github: string;
  name: string;
  os: string;
  /** The default department, set by the registry; one of `departments`. */
  department: Department | null;
  departments: Department[];
  repos: string[];
  catalog: string;
  /** The engine Mac (machines/<login>.json access.host): may push the Mac's state, e.g. the sales files. */
  engine?: boolean;
  /** May run outreach (machines/<login>.json access.sales: "run"). */
  salesRun?: boolean;
  /** May take issues from the opened-issue queue (machines/<login>.json access.queue: "run"). */
  queueRun?: boolean;
  /** Departments this login leads (departments/team.json lead_of): may accept or reject their brain proposals. */
  leadOf?: string[];
}

const isDept = (d: string): d is Department => (DEPARTMENTS as readonly string[]).includes(d);

/** The registry's `department` when it is one of the authorized list, else the first of them. */
function defaultDepartment(d: string | null, list: Department[]): Department | null {
  return d && isDept(d) && list.includes(d) ? d : (list[0] ?? null);
}

export function allProfiles(): Profile[] {
  return MACHINE_PROFILES.map((p) => ({
    login: p.login,
    github: p.github,
    name: p.name,
    os: p.os,
    department: defaultDepartment(p.department, [...p.departments].filter(isDept)),
    departments: [...p.departments].filter(isDept),
    repos: [...p.repos],
    catalog: p.catalog,
    engine: p.engine,
    salesRun: p.salesRun,
    queueRun: p.queueRun,
    leadOf: [...p.leadOf],
  }));
}

export function getProfile(login: string): Profile | null {
  return allProfiles().find((p) => p.login === login) ?? null;
}

/** The profile a GitHub login may register as. */
export function profileForGithub(github: string): Profile | null {
  const g = github.toLowerCase();
  return (g && allProfiles().find((p) => p.github === g)) || null;
}

/** Departments whose pack lists `repo` (packs without a repos list contribute nothing). */
export function departmentsOfRepo(repo: string): Department[] {
  return DEPARTMENT_PACKS.filter((p) => (p.repos as readonly string[]).includes(repo))
    .map((p) => p.name)
    .filter(isDept);
}

/** profile.repos ∪ repos of the profile's departments; `catalog: all` sees everything (null). */
export function allowedRepos(profile: Profile): Set<string> | null {
  if (profile.catalog === "all") return null;
  const set = new Set(profile.repos);
  for (const pack of DEPARTMENT_PACKS)
    if (profile.departments.includes(pack.name as Department))
      for (const r of pack.repos as readonly string[]) set.add(r);
  return set;
}

/** The columns of a Machine row a Profile is built from. */
export interface MachineRowProfile {
  login: string;
  name: string;
  os: string;
  github: string | null;
  department: string | null;
  departments: unknown;
}

/** Keep only real departments, once each, in order. */
export function validDepartments(list: unknown): Department[] {
  if (!Array.isArray(list)) return [];
  const out: Department[] = [];
  for (const d of list) if (typeof d === "string" && isDept(d) && !out.includes(d)) out.push(d);
  return out;
}

/** A Profile for a self-registered machine: its row, the department packs' repos, the "profile" catalog. */
export function profileFromRow(row: MachineRowProfile): Profile {
  const departments = validDepartments(row.departments);
  const department = defaultDepartment(row.department, departments);
  if (department && !departments.includes(department)) departments.unshift(department);
  const repos = new Set<string>();
  for (const pack of DEPARTMENT_PACKS)
    if (departments.includes(pack.name as Department)) for (const r of pack.repos as readonly string[]) repos.add(r);
  return {
    login: row.login,
    github: row.github ?? row.login,
    name: row.name,
    os: row.os,
    department,
    departments,
    repos: [...repos],
    catalog: "profile",
    leadOf: [...(LEADS[row.login] ?? [])],
  };
}

/**
 * Who a Machine row is. In order:
 *  a) the static profile with the row's login;
 *  b) the static profile whose `github` equals the row's `github` (case-insensitive, only when the row's github is
 *     non-empty: registration proved it with a GitHub token): one person on a second computer, e.g. a Windows machine;
 *  c) a profile built from the row.
 * An aliased profile keeps the person's login (so messages, tasks, approvals and the roster all key on one name), but it
 * is a self-registered computer: never `engine`, and a catalog of "all" comes down to "profile".
 * `statics` is injectable for tests.
 */
export function resolveProfile(row: MachineRowProfile, statics: Profile[] = allProfiles()): Profile {
  const own = statics.find((p) => p.login === row.login);
  if (own) return own;
  const g = (row.github ?? "").trim().toLowerCase();
  const person = g ? statics.find((p) => p.github !== "" && p.github.toLowerCase() === g) : undefined;
  if (!person) return profileFromRow(row);
  const { engine: _engine, ...rest } = person;
  return { ...rest, catalog: person.catalog === "all" ? "profile" : person.catalog };
}

/**
 * The roster: every static profile, then the machines that registered themselves without one, each person once.
 * A row that resolves to a person (its own login or an aliased github) gives that person its live status; when a person has
 * several rows, the most recently seen one speaks.
 */
export function buildRoster<R extends MachineRowProfile & { lastSeenAt?: Date | null }>(
  rows: R[],
  statics: Profile[] = allProfiles(),
): { profile: Profile; row: R | undefined }[] {
  const byPerson = new Map<string, { profile: Profile; row: R }>();
  for (const row of rows) {
    const profile = resolveProfile(row, statics);
    const seen = byPerson.get(profile.login);
    const t = (r: R) => r.lastSeenAt?.getTime() ?? 0;
    if (!seen || t(row) > t(seen.row)) byPerson.set(profile.login, { profile, row });
  }
  const staticLogins = new Set(statics.map((p) => p.login));
  return [
    ...statics.map((profile) => ({ profile, row: byPerson.get(profile.login)?.row })),
    ...[...byPerson.values()].filter((x) => !staticLogins.has(x.profile.login)),
  ];
}
