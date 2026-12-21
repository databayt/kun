// node --test scripts/machine/funding-wave.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fundingWaveToShow } from "./sales-sync.mjs";

test("a batch that waits for a yes is not hidden by a newer one", () => {
  const dir = mkdtempSync(join(tmpdir(), "waves-"));
  const put = (wave, approved) => writeFileSync(join(dir, `${wave}.proposal.json`), JSON.stringify({ wave, approved }));
  try {
    assert.equal(fundingWaveToShow(dir), null);
    put("f1", null);
    put("f2", null);
    assert.equal(fundingWaveToShow(dir).wave, "f1");
    put("f1", { by: "x" });
    assert.equal(fundingWaveToShow(dir).wave, "f2");
    put("f2", { by: "x" });
    put("f10", { by: "x" });
    assert.equal(fundingWaveToShow(dir).wave, "f10");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
