// daily.mjs — the once-a-day look at what the providers list: candidates for a person to add.
//
// Why: free models come and go (hy4-flash and ling-3.2-flash lost their free period in a week).
// Once a day harvest.mjs syncs each connected source's model list into OmniRoute (a renamed model
// cannot serve before that) and reads the public lists of OpenRouter and Nous. A `:free` text
// model that accepts tools and is not in providers.json becomes a `candidate` in the ledger — a
// list for a person; nothing is ever added by itself (it must pass the bench first).
export const DAILY_MS = 20 * 3600e3;
export const LISTS = {
  openrouter: "https://openrouter.ai/api/v1/models",
  nous: "https://inference-api.nousresearch.com/v1/models",
};

export const dueDaily = (at, now = Date.now()) => !(now - Date.parse(at || 0) < DAILY_MS);

// list: a /v1/models body · known: Set of model ids the catalog already holds for that provider
export function candidatesFrom(list, known, provider) {
  const out = [];
  for (const m of list?.data || []) {
    if (typeof m.id !== "string" || !m.id.endsWith(":free") || known.has(m.id)) continue;
    const a = m.architecture || {};
    if (!(a.output_modalities || ["text"]).includes("text") || !(a.input_modalities || ["text"]).includes("text")) continue;
    if (!(m.supported_parameters || []).includes("tools")) continue;
    out.push({ provider, id: m.id, context: m.context_length ?? null });
  }
  return out.sort((x, y) => x.id.localeCompare(y.id));
}

export function knownModels(cat, providerId) {
  const p = cat.providers.find((x) => x.id === providerId);
  const s = new Set(Object.keys(p?.context || {}));
  for (const l of Object.values(p?.roles || {})) for (const m of l) s.add(m);
  return s;
}

export async function fetchCandidates(cat, fetchImpl = fetch) {
  const out = [];
  for (const [provider, url] of Object.entries(LISTS)) {
    try {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(20000) });
      if (r.ok) out.push(...candidatesFrom(await r.json(), knownModels(cat, provider), provider));
    } catch {}
  }
  return out;
}
