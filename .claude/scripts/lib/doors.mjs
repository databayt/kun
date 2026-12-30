// doors.mjs — an automatic door that is on but has not opened for two days, and what holds it. A closed door is a deferral, not a
// failure, so the job that carries it stays green; without this line nobody hears that nothing is being picked. Pure.

export const SHUT_HOURS = 48
const ms = (t) => (typeof t === "number" ? t : Date.parse(t ?? ""))

/**
 * facts: { sprint: status.json | null, pool: { on, blocked: {why, since} | null }, fixes: { waiting: [updatedAt], shipOn },
 *          mkan: { parked: string | null } }. before: the doors of the last look, which carries `since` for a door that keeps none.
 * -> [{ id, name, why, since }]: every door that is shut now, however long.
 */
export function shutDoors(facts, before = [], now = Date.now()) {
  const since = (id) => before.find((d) => d.id === id)?.since ?? now
  const doors = []
  const s = facts.sprint
  if (s && s.go === false) {
    const why = (s.blockers?.length ? s.blockers : [String(s.why ?? "").replace(/^waiting: /, "")]).join(", ")
    doors.push({ id: "sprint", name: "Sprint tasks", why, since: ms(s.lastRun) || since("sprint") })
  }
  if (facts.pool?.on && facts.pool.blocked) doors.push({ id: "pool", name: "Free pool", why: facts.pool.blocked.why, since: ms(facts.pool.blocked.since) || since("pool") })
  const waiting = (facts.fixes?.waiting ?? []).map(ms).filter(Number.isFinite)
  if (waiting.length) doors.push({ id: "release", name: `${waiting.length} report fix${waiting.length > 1 ? "es" : ""} not live`, why: facts.fixes.shipOn ? "not shipped yet" : "nightly release is off", since: Math.min(...waiting) })
  if (facts.mkan?.parked) doors.push({ id: "mkan", name: "mkan sprints", why: facts.mkan.parked, since: since("mkan") })
  return doors
}

/** One line per door shut for two days or more, keyed so the day count never sends the same warning again. */
export function doorAlerts(doors, now = Date.now()) {
  const long = doors.filter((d) => now - d.since >= SHUT_HOURS * 36e5)
  return Object.fromEntries(long.map((d) => [`door_shut:${d.id}`, `${d.name}, ${Math.floor((now - d.since) / 864e5)} d: ${d.why}`]))
}
