// kun task adapter: codex-device — plain browser script, evaluated in the app's own webview on the page
// `codex login --device-auth` prints (https://auth.openai.com/codex/device; the code looks like ICIA-GZGHB, 4-5 chars). No imports, no network.
// Contract (.claude/scripts/bootstrap/CONTRACT.md §5): window.__kunTask = { id, state(), step(input) }.
// step({code}) types the device code and presses Continue; step() presses Continue/Authorize on the consent page.
// Never types a password or an email/2FA code, never touches a CAPTCHA / Cloudflare challenge.
// Verified live 2026-12-04: the CLI's printed URL + code shape; the page answers a headless browser with a Cloudflare
// "Just a moment..." challenge (redirects to auth.openai.com/oauth/authorize) -> your-turn, not fought.
// UNVERIFIED (behind the challenge / a session): sign-in form, code entry, consent, success, error pages. Markup is written
// from OpenAI's known auth pages (email/password inputs, a code input, Continue button) with text fallbacks.
(() => {
  const id = 'codex-device';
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
  // ---- Codex / OpenAI ----
  const passwordField = () => first(['input[type="password"]']);
  const emailField = () => first(['input[type="email"]', 'input[name="email"]', 'input[name="username"]', 'input[autocomplete="username"]', 'input[autocomplete="email"]']);
  const mfaField = () => first(['input[autocomplete="one-time-code"][name*="code" i]', 'input[name="code"][inputmode="numeric"]']);
  const codeBoxes = () => $$('input[data-index], input[name^="code-"], input[id^="code-"]').filter(visible).filter((e) => (e.getAttribute('maxlength') || '') === '1');
  const codeSingle = () => first(['input[name="user_code"]', 'input[name="user-code"]', 'input[id*="user-code" i]', 'input[name="code"]:not([inputmode="numeric"])', 'input[placeholder*="code" i]', 'input[aria-label*="code" i]']);
  const consentBtn = () => byText(/^(authorize|allow|approve|accept|continue)\b/i);
  const normalize = (c) => { const r = c.replace(/[^A-Za-z0-9]/g, '').toUpperCase(); return r.length === 9 ? r.slice(0, 4) + '-' + r.slice(4) : r; };

  function state() {
    const t = text();
    if (/you.?re all set|you may now close|you can (now )?close (this|the) (window|tab)|return to (the |your )?(codex|terminal|cli)|(successfully )?(signed|logged) in to codex|device (is )?(now )?(connected|authorized)|authentication (is )?complete/i.test(t) && !codeSingle() && !codeBoxes().length && !consentBtn()) return out('done', 'Connected');
    if (challenge()) return out('your-turn', 'Complete the security check');
    if (/code[^.]{0,40}(invalid|incorrect|expired|not valid|didn.?t work)|(invalid|incorrect|expired)[^.]{0,20}code/i.test(t)) {
      const hit = t.match(/[^.]{0,60}(invalid|incorrect|expired)[^.]{0,60}/i);
      return out('error', (hit ? hit[0] : 'The code was rejected').trim().slice(0, 140));
    }
    if (passwordField()) return out('your-turn', 'Sign in to ChatGPT');
    if (mfaField() || /check your inbox|verification code|enter the code we sent|two-factor|authenticator app/i.test(t) && !codeSingle()) return out('your-turn', 'Enter the verification code ChatGPT sent you');
    if (emailField()) return out('your-turn', 'Sign in to ChatGPT (or create a free account)');
    if (codeBoxes().length || codeSingle()) return out('needs-input', 'Enter the device code');
    if (consentBtn() && /codex|authorize|allow|permission|access/i.test(t)) return out('needs-input', 'Continue');
    if (/log in|sign in|sign up/i.test(t) && !consentBtn()) return out('your-turn', 'Sign in to ChatGPT (or create a free account)');
    if (document.readyState !== 'complete') return out('loading');
    return out('loading', 'Waiting for OpenAI');
  }

  function step(input) {
    const s = state();
    if (s.state !== 'needs-input') return s;
    const boxes = codeBoxes();
    const el = boxes[0] || codeSingle();
    if (!el) {
      const b = consentBtn();
      if (enabled(b) && !recently('consent')) { mark('consent'); b.click(); }
      return state();
    }
    const raw = input && typeof input.code === 'string' ? normalize(input.code) : '';
    if (!raw) return out('needs-input', 'Enter the device code');
    if (challenge() || recently('code:' + raw)) return state();
    if (boxes.length > 1) { const flat = raw.replace('-', ''); for (let i = 0; i < Math.min(boxes.length, flat.length); i++) fill(boxes[i], flat[i]); }
    else { const max = parseInt(el.getAttribute('maxlength') || '0', 10); fill(el, max && max < raw.length ? raw.replace('-', '') : raw); }
    mark('code:' + raw);
    const form = el.form;
    const b = (form && (byText(/continue|submit|verify|next/i, form) || first(['button[type="submit"]', 'input[type="submit"]'], form))) || byText(/^continue$/i);
    if (enabled(b)) b.click();
    else if (form) form.requestSubmit ? form.requestSubmit() : form.submit();
    return state();
  }

  window.__kunTask = { id, state, step };
})();
