// gateway.mjs — the gateway's status once it has settled. OmniRoute takes a few seconds to start, and a "down" written in
// that window stands until the next harvest, 30 minutes later (databayt/kun#481). Only "down" is asked again.
export async function settledStatus(probe, options = {}) {
  const tries = options.tries ?? 4;
  const delayMs = options.delayMs ?? 10000;
  const wait = options.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));

  for (let i = 0; i < tries; i++) {
    const status = await probe();
    if (status === "ok" || status === "missing" || i === tries - 1) {
      return status;
    }
    await wait(delayMs);
  }
}
