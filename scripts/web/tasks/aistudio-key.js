// kun task adapter: aistudio-key — plain browser script, evaluated in the app's own webview on https://aistudio.google.com/apikey.
// Contract (.claude/scripts/bootstrap/CONTRACT.md §5): window.__kunTask = { id, state(), step(input), key() }. key() is the one exception
// to the contract: it returns the full key (AIza...) once visible; the app reads it once into the OS keychain, never logs it.
// state(): signed out (accounts.google.com) -> your-turn 'Sign in (free)'; key page -> needs-input 'Create key'; full key -> done, detail 'key:<first 4>…'.
// step() presses Create API key, then the dialog's confirm (Create key in new project / Create). If the dialog needs a project choice the
// confirm button stays disabled and the state stays needs-input. Never types credentials; Google sign-in (email/password/2FA) is your-turn.
// Verified live 2026-12-04: signed out, /apikey redirects to accounts.google.com/v3/signin/identifier (input#identifierId).
// UNVERIFIED (signed-in only): the API keys table, Create API key button, the project dialog, key reveal (AIza pattern, 39 chars).
(() => {
  const id = 'aistudio-key';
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
  // ---- Google AI Studio ----
  const P = {
    name: 'AI Studio',
    keyRe: 'AIza[0-9A-Za-z_-]{35}',
    signedOut: ['#identifierId', 'input[name="identifier"]', 'input[type="password"]'],
    signedOutUrl: /accounts\.google\.com/i,
    create: /^(\+\s*)?create( an)? (api )?key\b/i,
    confirm: /^(create (api )?key( in new project)?|create|generate)$/i,
  };
  // ---- key page (shared logic; only the provider block below differs) ----
  const KEY_RE = new RegExp(P.keyRe);
  const signedOutBox = () => first(P.signedOut);
  const createBtn = () => byText(P.create);
  const confirmBtn = () => {
    const dlg = first(['[role="dialog"]', '[aria-modal="true"]', 'dialog[open]', '.modal']);
    return dlg ? byText(P.confirm, dlg) : null;
  };
  // The full key, if the page shows one: readonly/text inputs, code blocks, then the page text. Masked keys ("sk-…abc") never match.
  function findKey() {
    const els = [...$$('input'), ...$$('textarea'), ...$$('code'), ...$$('pre'), ...$$('[data-testid*="key" i]'), ...$$('[class*="key" i]')].filter(visible);
    for (const el of els) {
      if (el.type === 'password' && !el.value) continue;
      const m = ((el.value || '') + ' ' + (el.textContent || '')).match(KEY_RE);
      if (m) return m[0];
    }
    const m = (document.body ? document.body.innerText : '').match(KEY_RE);
    return m ? m[0] : '';
  }
  const signedOut = () => !!signedOutBox() || P.signedOutUrl.test(location.href + ' ' + location.hostname + location.pathname) && !createBtn();

  function state() {
    const k = findKey();
    if (k) return out('done', 'key:' + k.slice(0, 4) + '…');
    if (challenge()) return out('your-turn', 'Complete the security check');
    if (confirmBtn()) return out('needs-input', 'Confirm the new key');
    if (createBtn() && !signedOut()) return out('needs-input', 'Create key');
    if (signedOut()) return out('your-turn', 'Sign in (free)');
    if (document.readyState !== 'complete') return out('loading');
    return out('loading', 'Waiting for ' + P.name);
  }

  function step() {
    const s = state();
    if (s.state !== 'needs-input') return s;
    const c = confirmBtn();
    if (c) { if (enabled(c) && !recently('confirm')) { mark('confirm'); c.click(); } return state(); }
    const b = createBtn();
    if (enabled(b) && !recently('create')) { mark('create'); b.click(); }
    return state();
  }

  // The one exception to "no secrets through the adapter": the app calls key() once when state() is done, stores the
  // value in the OS keychain and never logs it. state() and step() only ever expose the first 4 characters.
  function key() { return findKey(); }

  window.__kunTask = { id, state, step, key };
})();
