// adapters/media.js on scripted pages: it says "signed in" only when it can prove it. Run: node --test scripts/web/media.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("./adapters/media.js", import.meta.url), "utf8");

/** A page: `texts` are the visible labels on it, `marks` the selectors that match something. */
function page(hostname, { texts = [], marks = [], pathname = "/" } = {}) {
  const p = { texts, marks, now: 1_000_000 };
  const el = (textContent) => ({ textContent, children: [], getClientRects: () => [1] });
  const document = {
    querySelectorAll: (sel) => (sel.startsWith("a, button") ? p.texts.map(el) : p.marks.some((m) => sel.includes(m)) ? [el("")] : []),
  };
  const window = {};
  vm.runInNewContext(source, { window, document, location: { hostname, pathname }, Date: { now: () => p.now } });
  // Through JSON: the answer comes from another realm, as it does in the app.
  p.account = () => JSON.parse(JSON.stringify(window.__kunWeb.account()));
  p.web = window.__kunWeb;
  return p;
}
const OUT = { signedIn: false, plan: null };
const IN = { signedIn: true, plan: null };

test("a page with a sign-in control is signed out", () => {
  assert.deepEqual(page("dreamina.capcut.com", { texts: ["Create", "Sign in to start creating"] }).account(), OUT);
  assert.deepEqual(page("hailuoai.video", { texts: ["Create", "Sign In"] }).account(), OUT);
  assert.deepEqual(page("www.pinterest.com", { marks: ["one-tap-desktop"] }).account(), OUT);
  assert.deepEqual(page("gemini.google.com", { texts: ["Sign in"] }).account(), OUT);
  assert.deepEqual(page("flow.google.com", { pathname: "/about" }).account(), OUT);
});

test("a blank page, an error page and a site it does not know say nothing", () => {
  for (const host of ["dreamina.capcut.com", "hailuoai.video", "www.pinterest.com", "gemini.google.com", "labs.google", "example.com"]) {
    const p = page(host, { texts: ["Something went wrong"] });
    p.account();
    p.now += 60_000;
    assert.equal(p.account(), null, host);
  }
});

test("signed in needs the proof to hold, and a late sign-in button takes it back", () => {
  const p = page("hailuoai.video", { texts: ["Create"] });
  assert.equal(p.account(), null, "not on the first look");
  p.now += 16_000;
  assert.deepEqual(p.account(), IN);
  p.texts = ["Create", "Sign In"];
  assert.deepEqual(p.account(), OUT);
  p.texts = ["Create"];
  assert.equal(p.account(), null, "the wait starts again");
});

test("Google and Pinterest need a mark only a signed-in page has", () => {
  for (const [host, mark] of [["gemini.google.com", "Google Account"], ["labs.google", "Google Account"], ["www.pinterest.com", "header-profile"]]) {
    const p = page(host, { marks: [mark] });
    p.account();
    p.now += 16_000;
    assert.deepEqual(p.account(), IN, host);
  }
});

test("a media seat is never ready for a question", () => {
  assert.equal(page("hailuoai.video", { texts: ["Create"] }).web.ready(), false);
});
