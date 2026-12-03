// kun task adapter: claude-login — plain browser script, evaluated in the app's own webview on the OAuth URL that
// `claude auth login` prints (claude.ai / platform.claude.com). No imports, no network.
// Contract (.claude/scripts/bootstrap/CONTRACT.md §5): window.__kunTask = { id, state(), step(input) }.
// step({email}) fills the email field and presses Continue when an email is given; step() presses Authorize/Allow.
// Never types a password or an email code, never touches a CAPTCHA / Cloudflare challenge.
// UNVERIFIED: claude.ai answers headless browsers with a Cloudflare "Just a moment" challenge, so the live DOM could not be read;
// selectors come from the known sign-in markup (input[type=email], "Continue with email", "Authorize") with text fallbacks.
(() => {
  const id = 'claude-login';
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
  function fill(el, value) {
    el.focus();
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const out = (state, detail) => ({ state, detail: detail || '' });
  // ---- Claude ----
  const challenge = () =>
    /just a moment|verify you are human|checking your browser|performing security verification/i.test(document.title + ' ' + text()) ||
    !!first(['iframe[src*="challenges.cloudflare.com"]', 'iframe[src*="turnstile" i]', 'iframe[src*="captcha" i]', '.cf-turnstile', '#challenge-form', '[data-sitekey]']);
  const emailField = () => first(['input[type="email"]', '#email', 'input[name="email"]', 'input[data-testid="email"]', 'input[autocomplete="email"]', 'input[autocomplete="username"]']);
  const codeField = () => first(['input[autocomplete="one-time-code"]', 'input[name="code"]', 'input[inputmode="numeric"]', 'input[data-testid="code"]']);
  const consentBtn = () => first(['button[data-testid="authorize"]', 'button[data-testid="allow"]', 'button[data-testid="oauth-authorize"]', 'button[type="submit"][name="authorize"]']) || byText(/^(authorize|allow|approve|accept)\b/i);
  const emailContinue = () => {
    const f = (emailField() || {}).form;
    return (f && (byText(/continue|sign in|log in|send|next/i, f) || first(['button[type="submit"]'], f))) || byText(/^continue( with email)?$/i);
  };
  // A code the page shows for pasting back into the CLI (the manual/callback page).
  function shownCode() {
    const fields = [...$$('input[readonly]'), ...$$('[data-testid*="code" i]'), ...$$('code'), ...$$('pre')].filter(visible);
    for (const el of fields) {
      const v = ((el.value || el.innerText || el.textContent || '') + '').trim();
      if (/^[A-Za-z0-9_#.~-]{16,}$/.test(v)) return v;
    }
    const m = text().match(/(?:authorization|authentication|auth)?\s*code\s*[:\-]?\s*([A-Za-z0-9_#.~-]{20,})/i);
    return m ? m[1] : '';
  }
  let lastClick = { key: '', at: 0 };
  const recently = (key) => lastClick.key === key && Date.now() - lastClick.at < 5000;
  const mark = (key) => { lastClick = { key, at: Date.now() }; };

  function state() {
    const t = text();
    const code = shownCode();
    if (code && /paste|copy|enter this code|your code|authorization code|authentication code/i.test(t)) return out('done', 'code:' + code);
    if (/you can (now )?close (this|the) (window|tab)|return to (your|the) (terminal|cli)|successfully (logged|signed) in|authorization (was )?successful|you.?re (now )?(logged|signed) in|login successful/i.test(t) && !consentBtn()) return out('done', 'Signed in');
    if (challenge()) return out('your-turn', 'Complete the security check');
    if (/access denied|authorization (failed|error)|invalid (request|state)|link (has )?expired|something went wrong/i.test(t) && !consentBtn() && !emailField()) {
      const hit = t.match(/[^.]{0,50}(access denied|failed|error|expired|invalid|went wrong)[^.]{0,50}/i);
      return out('error', (hit ? hit[0] : 'Sign-in failed').trim().slice(0, 140));
    }
    if (consentBtn() && /authori[sz]e|allow|claude code|permission|access/i.test(t)) return out('needs-input', 'Authorize');
    if (codeField() || /check your email|verification code|enter the code|we sent|magic link|sent you a (link|code)/i.test(t)) return out('your-turn', 'Enter the code Claude emailed you');
    if (emailField()) return out('your-turn', 'Enter your email on the Claude sign-in page');
    if (first(['input[type="password"]'])) return out('your-turn', 'Sign in to Claude');
    if (/sign in|log in|continue with (google|email)/i.test(t)) return out('your-turn', 'Sign in to Claude');
    return out('loading', 'Waiting for Claude');
  }

  function step(input) {
    const s = state();
    const email = input && typeof input.email === 'string' ? input.email.trim() : '';
    if (s.state === 'your-turn' && email && emailField() && !codeField() && !challenge() && !recently('email:' + email)) {
      fill(emailField(), email);
      mark('email:' + email);
      const b = emailContinue();
      if (enabled(b)) b.click();
      return state();
    }
    if (s.state === 'needs-input') {
      const b = consentBtn();
      if (enabled(b) && !recently('consent')) { mark('consent'); b.click(); }
      return state();
    }
    return s;
  }

  window.__kunTask = { id, state, step };
})();
