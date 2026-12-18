// daily.test.mjs — when the daily look is due, and which listed models become candidates (databayt/kun#493)
import assert from "node:assert/strict";
import { test } from "node:test";
import { dueDaily, fetchCandidates } from "./daily.mjs";

const NOW = Date.parse("2026-12-18T12:00:00Z");

test("dueDaily: missing date, a fresh one, and one over a day old", () => {
  assert.strictEqual(dueDaily(undefined, NOW), true);
  assert.strictEqual(dueDaily(null, NOW), true);

  // Fresh (1 hour ago)
  const fresh = new Date(NOW - 3600e3).toISOString();
  assert.strictEqual(dueDaily(fresh, NOW), false);

  // Over a day old (25 hours ago)
  const old = new Date(NOW - 25 * 3600e3).toISOString();
  assert.strictEqual(dueDaily(old, NOW), true);
});

test("fetchCandidates: a good answer, a model already in the catalog, and a source that fails", async () => {
  const cat = {
    providers: [
      {
        id: "openrouter",
        context: { "already-known:free": 128000 },
      },
      { id: "nous" }
    ]
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("openrouter.ai")) {
      return {
        ok: true,
        json: async () => ({
          data: [
            { id: "new-model:free", supported_parameters: ["tools"], context_length: 4096, architecture: { output_modalities: ["text"], input_modalities: ["text"] } },
            { id: "already-known:free", supported_parameters: ["tools"] }
          ]
        })
      };
    }
    if (String(url).includes("nousresearch.com")) {
      throw new Error("network failure");
    }
    return { ok: false };
  };

  try {
    const results = await fetchCandidates(cat);
    assert.deepEqual(results, [
      { provider: "openrouter", id: "new-model:free", context: 4096 }
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
