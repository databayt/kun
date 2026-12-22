// media — the one file for every media seat (Seedance, MiniMax, Pinterest, Nano Banana, Veo) of the Kun app.
// It answers one question, is the person signed in, by looking at the page they opened. It never types, clicks or navigates.
// Contract: window.__kunWeb like a chat adapter, so the app reads it the same way; there is nothing to ask, so ready() is false.
// account() is null while the page cannot say: a missing "Sign in" alone is never proof (a half-loaded or error page has none).
// Signed-out markers verified live 2026-12-22 (WebKit). Signed-in markers are UNVERIFIED until the first signed-in run.
(() => {
  const $$ = (sel) => {
    try {
      return [...document.querySelectorAll(sel)];
    } catch {
      return [];
    }
  };
  const visible = (e) => e.getClientRects().length > 0;
  const shows = (sel) => $$(sel).some(visible);
  const says = (re) =>
    $$('a, button, [role="button"], div, span').some(
      (e) =>
        e.children.length < 3 &&
        re.test((e.textContent || "").trim()) &&
        visible(e),
    );
  const SIGN_IN =
    /^(sign ?in|log ?in|sign in to start creating|sign ?up( now)?|sign up & get rewards|تسجيل الدخول)$/i;
  // `out`: this page is signed out. `shell`: the site's own frame is on the page, so a missing "Sign in" means something.
  // `sure`: a marker only a signed-in page has.
  const SITES = [
    {
      host: /(^|\.)dreamina\.capcut\.com$/,
      out: () => says(SIGN_IN),
      shell: () => says(/^(Create|Explore)$/),
    },
    {
      host: /(^|\.)hailuoai\.video$/,
      out: () => says(SIGN_IN),
      shell: () => says(/^(Create|Assets|Tools)$/),
    },
    {
      host: /(^|\.)pinterest\.[a-z.]+$/,
      out: () =>
        shows(
          '[data-test-id="one-tap-desktop"], [data-test-id="simple-login-button"], [data-test-id="simple-signup-button"], input[type="password"]',
        ) || says(SIGN_IN),
      sure: () =>
        shows(
          '[data-test-id="header-profile"], [data-test-id="header-avatar"], [data-test-id="homefeed-feed"]',
        ),
    },
    {
      host: /^gemini\.google\.com$/,
      out: () => says(SIGN_IN),
      sure: () =>
        shows('a[aria-label^="Google Account"], a[href*="SignOutOptions"]'),
    },
    {
      host: /^(labs|flow)\.google(\.com)?$/,
      out: () => /\/about\/?$/.test(location.pathname) || says(SIGN_IN),
      sure: () =>
        shows(
          '[aria-label^="Google Account"], img[src*="googleusercontent.com/a/"]',
        ),
    },
  ];
  const HOLD_MS = 15000; // Seedance and Flow never finish loading: the frame must hold this long with no "Sign in" drawn
  let since = 0;
  function account() {
    try {
      const site = SITES.find((s) => s.host.test(location.hostname));
      if (!site) return null;
      if (site.out()) {
        since = 0;
        return { signedIn: false, plan: null };
      }
      if (!(site.sure ? site.sure() : site.shell())) {
        since = 0;
        return null;
      }
      if (!since) since = Date.now();
      return Date.now() - since >= HOLD_MS
        ? { signedIn: true, plan: null }
        : null;
    } catch {
      return null;
    }
  }
  window.__kunWeb = {
    id: "media",
    account,
    ready: () => false,
    needsLogin: () => (account() || {}).signedIn === false,
    limitHit: () => null,
    busy: () => false,
    lastAnswer: () => "",
    transcript: () => [],
  };
})();
