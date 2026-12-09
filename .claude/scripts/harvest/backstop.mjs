// backstop.mjs — the second wall on Cloudflare spend: switch the connection off near the free allowance.
//
// Why: the gateway's token cap is a first wall that lets a request through when its own quota
// check errors, and tokens are not neurons. harvest.mjs prices today's usage in neurons; at
// limits.stop_neurons (9,000 of the 10,000 free) this decides to switch the connection off until
// 00:00 UTC. It records that WE did it (the ledger's `backstop` on the provider row), re-enables
// only what it switched off itself once that time passes, and never touches a connection a
// person switched off. A person who re-enables it while the record stands is obeyed: the record
// is marked `overridden` and the backstop does not trip again before the day ends.
// Pure: no I/O. harvest.mjs does the PUT /api/providers/<id> {isActive}.

// → { action: "off" | "on" | null, record: {...} | null }
//   neurons: today's priced neurons or null (unknown → never trips) · stop: threshold ·
//   active: the connection's isActive now · record: the ledger's previous `backstop` or null
export function backstopStep({ now = Date.now(), neurons, stop, active, record }) {
  if (record) {
    if (now >= Date.parse(record.until)) return { action: active ? null : "on", record: null };
    if (active) return { action: null, record: { ...record, overridden: true } };
    return { action: null, record };
  }
  if (active && neurons != null && stop > 0 && neurons >= stop) {
    const day = new Date(now).toISOString().slice(0, 10);
    const until = new Date(Date.parse(day) + 86400e3).toISOString();
    return { action: "off", record: { switched_off_at: new Date(now).toISOString(), until, neurons: Math.round(neurons), by: "harvest" } };
  }
  return { action: null, record: null };
}
