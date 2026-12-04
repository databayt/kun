// kun task adapter: agy-login — plain browser script, evaluated in the app's own webview on the Google OAuth URL that
// `agy` prints on first run ("Authentication required. Please visit the URL to log in:" -> accounts.google.com/o/oauth2/auth ...
// redirect_uri=https://antigravity.google/oauth-callback; agy also accepts the authorization code pasted back). No imports, no network.
// Contract (.claude/scripts/bootstrap/CONTRACT.md §5): window.__kunTask = { id, state(), step(input) }.
// Mostly state detection: email / password / 2FA / account chooser / challenges are all `your-turn`; credentials are never typed.
// step() only presses the consent button (Allow / Continue) on Google's "wants to access your Google Account" screen.
// A code shown on the callback page comes back as detail "code:<value>" with state done (the app pastes it into agy).
// Verified live 2026-12-04: the URL + flow from `agy -p` in a scratch HOME (no `agy login` subcommand exists; auth starts on first run),
// and the Google signed-out identifier page (input#identifierId). UNVERIFIED (needs a session): account chooser, consent,
// 2FA, the antigravity.google/oauth-callback page and its success / code text.
(() => {
  const id = 'agy-login';
  // ---- shared helpers (identical in every task adapter; each file stays self-contained) ----
  const $ = (sel, root = document) => { try { return root.querySelector(sel); } catch { return null; } };
  const $$ = (sel, root = document) => { try { return [...root.querySelectorAll(sel)]; } catch { return []; } };
  const first = (sels, root) => { for (const s of sels) { const e = $$(s, root).find(visible); if (e) return e; } return null; };
  const visible = (e) => !!e && !e.hidden && e.type !== 'hidden' && (e.offsetParent !== null || e.getClientRects().length > 0);
  const text = () => (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim();
  const enabled = (b) => !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  const label = (b) => ((b.innerText || b.textContent || '') + ' ' + (b.value || '') + ' ' + (b.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim();
  const buttons = (root = document) => $$('button, input[type="submit"], input[type="button"], [role="button"]', root).filter(visible);
  const byText = (re, root) => buttons(root).find((b) => re.test(label(b)));
  // Set a value so React / web components see it: native setter + input/change events.
  function fill(el, value) {
    el.focus();
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const out = (state, detail) => ({ state, detail: detail || '' });
  const challenge = () =>
    /just a moment|verify you are human|checking your browser|performing security verification|are you a robot/i.test(document.title + ' ' + text()) ||
    !!first(['iframe[src*="challenges.cloudflare.com"]', 'iframe[src*="turnstile" i]', 'iframe[src*="captcha" i]', 'iframe[src*="recaptcha" i]', 'iframe[src*="hcaptcha" i]', '.cf-turnstile', '#challenge-form', '[data-sitekey]', '.g-recaptcha']);
  let lastClick = { key: '', at: 0 };
  const recently = (key) => lastClick.key === key && Date.now() - lastClick.at < 5000;
  const mark = (key) => { lastClick = { key, at: Date.now() }; };
  // ---- Google / Antigravity ----
  const host = () => location.hostname;
  const consentBtn = () => (/accounts\.google\.com$/.test(host()) && /wants to access|access your google account|sign in to antigravity|allow antigravity|antigravity/i.test(text()) && !passwordField() && !emailField()) ? (first(['#submit_approve_access', 'button[data-idom-class*="submit" i]']) || byText(/^(allow|continue|approve|accept)\b/i)) : null;
  const passwordField = () => first(['input[type="password"]', 'input[name="Passwd"]']);
  const emailField = () => first(['#identifierId', 'input[type="email"][name="identifier"]', 'input[name="identifier"]']);
  const mfaField = () => first(['input[autocomplete="one-time-code"]', 'input[name="totpPin"]', 'input[name="Pin"]', 'input[type="tel"]']);
  function shownCode() {
    if (!/antigravity\.google$/.test(host())) return '';
    const fields = [...$$('input[readonly]'), ...$$('[data-testid*="code" i]'), ...$$('code'), ...$$('pre')].filter(visible);
    for (const el of fields) {
      const v = ((el.value || el.innerText || el.textContent || '') + '').trim();
      if (/^[A-Za-z0-9_#.~\/-]{16,}$/.test(v)) return v;
    }
    return '';
  }

  function state() {
    const t = text();
    const code = shownCode();
    if (code) return out('done', 'code:' + code);
    if (/antigravity\.google$/.test(host()) && /oauth-callback/.test(location.pathname) && /you can (now )?close|successfully|signed in|authenticated|return to (the |your )?(terminal|cli|agy)|authorization (code|complete)/i.test(t)) return out('done', 'Signed in');
    if (challenge()) return out('your-turn', 'Complete the security check');
    if (/access (blocked|denied)|this app (is )?blocked|authorization error|error 4\d\d|something went wrong|couldn.?t sign you in/i.test(t) && !emailField() && !passwordField()) {
      const hit = t.match(/[^.]{0,50}(access (blocked|denied)|blocked|error|went wrong|couldn.?t sign you in)[^.]{0,50}/i);
      return out('error', (hit ? hit[0] : 'Sign-in failed').trim().slice(0, 140));
    }
    if (passwordField()) return out('your-turn', 'Enter your Google password');
    if (mfaField() || /2-step verification|check your phone|verify it.?s you|enter the code|try another way|confirm your recovery/i.test(t) && /accounts\.google\.com$/.test(host())) return out('your-turn', 'Finish Google 2-step verification');
    if (emailField()) return out('your-turn', 'Sign in with Google (or create a free account)');
    if (consentBtn()) return out('needs-input', 'Allow Antigravity');
    if (/accounts\.google\.com$/.test(host()) && /choose an account|use another account/i.test(t)) return out('your-turn', 'Choose your Google account');
    if (/accounts\.google\.com$/.test(host()) && /sign in/i.test(t)) return out('your-turn', 'Sign in with Google');
    if (document.readyState !== 'complete') return out('loading');
    return out('loading', 'Waiting for Google');
  }

  function step() {
    const s = state();
    if (s.state !== 'needs-input') return s;
    const b = consentBtn();
    if (enabled(b) && !recently('consent')) { mark('consent'); b.click(); }
    return state();
  }

  window.__kunTask = { id, state, step };
})();
