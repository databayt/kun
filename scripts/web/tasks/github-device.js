// kun task adapter: github-device — plain browser script, evaluated in the app's own webview on github.com.
// No imports, no network. Contract (.claude/scripts/bootstrap/CONTRACT.md §5): window.__kunTask = { id, state(), step(input) }.
// step({code}) types the device code and presses Continue; step() presses Authorize. Never touches a password or a CAPTCHA.
// Verified live 2026-12-04: the signed-out redirect (/login form), the signed-in account chooser, the
// 8-box code entry (user-code-0..8; box 4 is a hidden readonly "-", skipped). UNVERIFIED (signed-in only, written from GitHub's known
// markup with text fallbacks): code entry, authorize, success, 2FA, sudo, device-verification, error pages.
(() => {
  const id = 'github-device';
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
  // ---- GitHub ----
  const captcha = () =>
    !!first(['iframe[src*="captcha" i]', 'iframe[src*="arkose" i]', 'iframe[src*="recaptcha" i]', 'iframe[src*="hcaptcha" i]', 'iframe[src*="funcaptcha" i]', '#captcha', '[data-captcha]', '.js-captcha', 'arkose-container', 'captcha-container']) ||
    /verify you are human|solve this puzzle|complete the (security )?(challenge|puzzle)|are you a robot/i.test(text());
  const passwordField = () => first(['input[type="password"]']);
  const codeBoxes = () => {
    const boxes = $$('input[id^="user-code-"]:not([readonly]), input[name^="user-code-"]:not([readonly])').filter(visible);
    boxes.sort((a, b) => (parseInt((a.id || a.name).replace(/\D+/g, ''), 10) || 0) - (parseInt((b.id || b.name).replace(/\D+/g, ''), 10) || 0));
    return boxes;
  };
  const codeSingle = () => first(['#user-code', 'input[name="user_code"]', 'input[name="user-code"]', 'form[action*="/login/device"] input[type="text"]:not([name^="required_field"])']);
  const authorizeBtn = () => first(['button[name="authorize"][value="1"]', 'button[name="authorize"]', 'input[name="authorize"]', 'form[action*="/login/device/authorize"] button[type="submit"]']) || byText(/^authorize\b/i);
  // Signed in already: GitHub asks which account first (/login/device/select_account, "Signed in as <login>").
  // Verified live 2026-12-04.
  const selectAccountBtn = () => {
    const f = $('form[action*="/login/device/select_account"]');
    return f && /signed in as/i.test(text()) ? first(['button[type="submit"]', 'input[type="submit"]'], f) : null;
  };
  const continueBtn = () => {
    const form = (codeBoxes()[0] || codeSingle() || {}).form;
    return (form && (byText(/continue|submit|verify/i, form) || first(['button[type="submit"]', 'input[type="submit"]'], form))) || byText(/^continue$/i);
  };
  let lastSubmit = { key: '', at: 0 };
  const recently = (key) => lastSubmit.key === key && Date.now() - lastSubmit.at < 5000;
  const mark = (key) => { lastSubmit = { key, at: Date.now() }; };

  function state() {
    const t = text();
    if (/congratulations|you.?re all set|device is now connected|you may now close this (window|tab)|you have (successfully )?(authorized|signed in)|you can (now )?close this/i.test(t) && !authorizeBtn() && !codeSingle() && !codeBoxes().length) return out('done', 'Connected');
    if (/code[^.]{0,40}(invalid|incorrect|expired|not valid|didn.?t work)|(invalid|incorrect|expired)[^.]{0,20}code/i.test(t)) {
      const hit = t.match(/[^.]{0,60}(invalid|incorrect|expired)[^.]{0,60}/i);
      return out('error', (hit ? hit[0] : 'The code was rejected').trim().slice(0, 140));
    }
    if (captcha()) return out('your-turn', 'Solve the CAPTCHA');
    if (/two-factor|2fa|authentication code|authenticator app|security key|verify your identity.*(app|sms)/i.test(t) && first(['#app_totp', '#sms_totp', '#otp', 'input[name="otp"]', 'input[name="app_otp"]', 'input[autocomplete="one-time-code"]']) && !codeSingle() && !codeBoxes().length)
      return out('your-turn', 'Enter your two-factor code');
    if (/device verification|verification code.{0,60}(email|sent)|we sent.{0,40}(code|email)|verify your (email|device)|check your email/i.test(t) && !codeBoxes().length) return out('your-turn', 'Enter the code GitHub emailed you');
    if (/confirm access|sudo mode|confirm your password|re-?enter your password/i.test(t) && passwordField()) return out('your-turn', 'Confirm your GitHub password');
    if (passwordField() || first(['#login_field', 'input[name="login"]'])) return out('your-turn', 'Sign in to GitHub (or create a free account)');
    if (selectAccountBtn()) return out('needs-input', 'Continue as the signed-in account');
    if (authorizeBtn()) return out('needs-input', 'Authorize');
    if (codeBoxes().length || codeSingle()) return out('needs-input', 'Enter the device code');
    if (document.readyState !== 'complete') return out('loading');
    return out('loading', 'Waiting for GitHub');
  }

  function step(input) {
    const s = state();
    if (s.state !== 'needs-input') return s;
    if (selectAccountBtn()) {
      const b = selectAccountBtn();
      if (enabled(b) && !recently('account')) { mark('account'); b.click(); }
      return state();
    }
    if (authorizeBtn()) {
      const b = authorizeBtn();
      if (enabled(b) && !recently('authorize')) { mark('authorize'); b.click(); }
      return state();
    }
    const raw = input && typeof input.code === 'string' ? input.code.replace(/[^A-Za-z0-9]/g, '').toUpperCase() : '';
    if (!raw) return out('needs-input', 'Enter the device code');
    if (captcha() || recently('code:' + raw)) return state();
    const boxes = codeBoxes();
    if (boxes.length > 1) {
      const n = Math.min(boxes.length, raw.length);
      for (let i = 0; i < n; i++) fill(boxes[i], raw[i]);
    } else {
      const el = boxes[0] || codeSingle();
      const max = parseInt(el.getAttribute('maxlength') || '0', 10);
      fill(el, max && max < 9 && raw.length === 8 ? raw : raw.length === 8 ? raw.slice(0, 4) + '-' + raw.slice(4) : raw);
    }
    mark('code:' + raw);
    const b = continueBtn();
    if (enabled(b)) b.click();
    else { const f = (boxes[0] || codeSingle()).form; if (f) f.requestSubmit ? f.requestSubmit() : f.submit(); }
    return state();
  }

  window.__kunTask = { id, state, step };
})();
