// kun web seat adapter: chatgpt — plain browser script, evaluated in the site's page. No imports, no Node APIs.
// Contract: sets window.__kunWeb = { id, ready, needsLogin, limitHit, busy, send, lastAnswer, transcript, account, voice, diag }. Idempotent.
(() => {
  const id = 'chatgpt';
  // ---- shared helpers (identical in every adapter; each file stays self-contained) ----
  const $ = (sel, root = document) => { try { return root.querySelector(sel); } catch { return null; } };
  const $$ = (sel, root = document) => { try { return [...root.querySelectorAll(sel)]; } catch { return []; } };
  const first = (sels, root) => { for (const s of sels) { const e = $(s, root); if (e) return e; } return null; };
  const visible = (e) => !!e && (e.offsetParent !== null || e.getClientRects().length > 0);
  const body = () => (document.body ? document.body.innerText : '');
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const enabled = (b) => !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  // Fill a composer so the page's framework sees it: native value setter for <textarea>/<input>,
  // select-all + execCommand('insertText') for contenteditable (ProseMirror, Quill, Lexical).
  async function fill(el, text) {
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const sel = getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('delete');
    // insertText treats "\n" as a paragraph break in most editors; send it in one piece
    if (!document.execCommand('insertText', false, text)) {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
  }
  // A DOM subtree as markdown-ish text: code blocks fenced, lists dashed, paragraphs split.
  function md(root) {
    if (!root) return '';
    const out = [];
    const walk = (n, ctx) => {
      if (n.nodeType === 3) { out.push(ctx.pre ? n.nodeValue : n.nodeValue.replace(/\s+/g, ' ')); return; }
      if (n.nodeType !== 1) return;
      const t = n.tagName.toLowerCase();
      if (['script', 'style', 'svg', 'button', 'mat-icon'].includes(t)) return;
      if (t === 'pre') {
        const code = $('code', n) || n;
        const lang = ((code.className || '').match(/language-([\w+-]+)/) || [])[1] || (($('[class*="lang"],.code-block-decoration span', n) || {}).textContent || '').trim().split(/\s/)[0].toLowerCase().replace(/[^\w+-]/g, '');
        out.push('\n\n```' + lang + '\n' + code.textContent.replace(/\n+$/, '') + '\n```\n\n');
        return;
      }
      if (t === 'br') { out.push('\n'); return; }
      if (t === 'code') { out.push('`'); n.childNodes.forEach((c) => walk(c, ctx)); out.push('`'); return; }
      if (t === 'strong' || t === 'b') { out.push('**'); n.childNodes.forEach((c) => walk(c, ctx)); out.push('**'); return; }
      if (/^h[1-6]$/.test(t)) { out.push('\n\n' + '#'.repeat(+t[1]) + ' '); n.childNodes.forEach((c) => walk(c, ctx)); out.push('\n\n'); return; }
      if (t === 'li') {
        const p = n.parentElement && n.parentElement.tagName.toLowerCase() === 'ol' ? [...n.parentElement.children].indexOf(n) + 1 + '. ' : '- ';
        out.push('\n' + p); n.childNodes.forEach((c) => walk(c, ctx)); return;
      }
      if (t === 'tr') { out.push('\n| '); n.childNodes.forEach((c) => { walk(c, ctx); if (c.nodeType === 1) out.push(' | '); }); return; }
      const block = ['p', 'div', 'ul', 'ol', 'table', 'blockquote'].includes(t);
      if (block) out.push('\n\n');
      if (t === 'blockquote') out.push('> ');
      n.childNodes.forEach((c) => walk(c, ctx));
      if (block) out.push('\n\n');
    };
    walk(root, {});
    return out.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  // The first line of the page that reads like a usage limit; null when there is none.
  function limitLine(re) {
    const m = body().match(re);
    return m ? m[0].trim().slice(0, 300) : null;
  }
  // ---- ChatGPT (chatgpt.com) — selectors verified 2026-11-24 (logged-out DOM) + known logged-in testids ----
  const composer = () => first(['#prompt-textarea', 'div.ProseMirror[contenteditable="true"]', 'textarea[name="prompt-textarea"]', 'textarea[placeholder*="Ask" i]', 'textarea'].filter(Boolean));
  const sendBtn = () => first(['[data-testid="send-button"]', 'button[aria-label="Send prompt"]', 'button[aria-label="Send message"]', 'button[aria-label="Send"]']);
  const stopBtn = () => first(['[data-testid="stop-button"]', 'button[aria-label="Stop streaming"]', 'button[aria-label="Stop generating"]']);
  // Three DOMs seen: the classic [data-message-author-role], the <li data-message-role> transcript (logged-out, 2026-11-24),
  // and the 2026-12 thread (signed-in, Safari UA): a reply is [data-chatgpt-assistant-response], a user turn is the block
  // under a screen-reader heading "You said:", its text in .bg-user-message. Turns come back in page order.
  const USER_HEAD = /^(you said|قلت)/i;
  const turns = () => {
    const old = $$('[data-message-author-role], li[data-message-role]');
    if (old.length) return old;
    const users = $$('main h4, main h5').filter((h) => USER_HEAD.test((h.textContent || '').trim())).map((h) => h.parentElement).filter(Boolean);
    const replies = $$('[data-chatgpt-assistant-response]');
    return [...users, ...replies].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  };
  const roleOf = (el) => {
    if (el.hasAttribute('data-chatgpt-assistant-response')) return 'assistant';
    const r = el.getAttribute('data-message-author-role') || el.getAttribute('data-message-role');
    return r ? (r === 'user' ? 'user' : 'assistant') : 'user';
  };
  const textOf = (el) => (roleOf(el) === 'user'
    ? ($('[data-user-message-bubble], .bg-user-message', el) || el).innerText.replace(/^(you said|قلت):?\s*(you)?\s*/i, '').trim()
    : md($('[data-assistant-markdown-root], .markdown', el) || el).replace(/^#+\s*(chatgpt said|قال chatgpt):?\s*(chatgpt)?\s*/i, '').trim());
  const LIMIT = /(you['’]ve (hit|reached) (the|your|our)[^\n]*limit[^\n]*|you['’]re (sending|chatting) (messages )?too (fast|quickly)[^\n]*|too many (requests|messages)[^\n]*|(free )?(plan )?usage (cap|limit)[^\n]*(reached|hit)[^\n]*|limit (reached|hit)[^\n]*come back[^\n]*)/i;
  // ---- sign-in step (databayt/machine#136): one move per call; Kun answers what the page asks for. Reads nothing back, stores nothing. ----
  const LOGIN_FLAG = "kunLoginEmail";
  const SOCIAL = /google|apple|microsoft|github|facebook|phone|passkey|sso|single sign|\bx\b|twitter/i;
  const NOT_FOUND = /no account (found|exists|associated)|account (does ?n[o']t|doesn['’]t) exist|couldn['’]t find (your|an|any) account|could not find (your|an|any) account|(is ?n['’]?t|not) registered|user (does not exist|not found)|email (is )?not (found|registered)/i;
  const sized = (e) => {
    if (!visible(e)) return false;
    const r = e.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const loginText = (e) => ((e && (e.innerText || e.value || e.getAttribute("aria-label"))) || "").trim();
  const setValue = (el, v) => {
    el.focus();
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const fields = (sels) => $$(sels).filter((e) => sized(e) && !e.readOnly && !e.disabled);
  const emailField = () =>
    fields(
      'input[type="email"], input[name="email"], input[name="username"], input[autocomplete="username"], input[autocomplete="email"], input[placeholder*="email" i], input[id*="email" i], input[aria-label*="email" i]',
    )[0] || null;
  const passwordField = () => fields('input[type="password"]')[0] || null;
  const codeBoxes = () => {
    const b = fields('input[maxlength="1"]');
    return b.length >= 4 ? b : [];
  };
  const codeField = () =>
    fields(
      'input[autocomplete="one-time-code"], input[name*="code" i], input[name*="otp" i], input[id*="code" i], input[placeholder*="code" i], input[aria-label*="code" i], input[inputmode="numeric"]',
    )[0] || codeBoxes()[0] || null;
  const captchaUp = () =>
    $$(
      'iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], iframe[src*="turnstile" i], iframe[src*="challenges.cloudflare" i], iframe[src*="arkoselabs" i], iframe[src*="funcaptcha" i], .g-recaptcha, .h-captcha, .cf-turnstile',
    ).some((e) => sized(e) && !e.closest(".grecaptcha-badge") && e.getBoundingClientRect().height > 40) ||
    /verify you are human|are you a robot|confirm you are (a )?human|checking (if|that) you are (a )?human/i.test(body().slice(0, 4000));
  const flagged = () => {
    try {
      return sessionStorage.getItem(LOGIN_FLAG) === "1";
    } catch {
      return false;
    }
  };
  const flag = (on) => {
    try {
      if (on) sessionStorage.setItem(LOGIN_FLAG, "1");
      else sessionStorage.removeItem(LOGIN_FLAG);
    } catch {}
  };
  // Click the form's forward button (never a social one); Enter on the field when there is none.
  function submitFrom(field) {
    const root = field.closest('form, [role="dialog"], main') || document;
    const terms = $$('input[type="checkbox"]', root).find(
      (c) => sized(c) && !c.checked && /agree|terms|privacy|policy|read/i.test((c.closest("label") || c.parentElement || {}).innerText || ""),
    );
    if (terms) terms.click();
    const all = $$('button, input[type="submit"], [role="button"]', root).filter((b) => sized(b) && enabled(b) && !SOCIAL.test(loginText(b)));
    const after = all.filter((b) => field.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const pick = (list) =>
      list.find((b) => b.type === "submit") ||
      list.find((b) => /^(continue|next|log ?in|sign ?in|submit|verify|confirm|send)\b/i.test(loginText(b)));
    const btn = pick(after) || pick(all);
    if (btn) return btn.click();
    const form = field.closest("form");
    if (form && form.requestSubmit) return form.requestSubmit();
    ["keydown", "keypress", "keyup"].forEach((t) =>
      field.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true })),
    );
  }
  const clickText = (re) => {
    const b = $$('a, button, [role="button"]').find((e) => sized(e) && enabled(e) && re.test(loginText(e)));
    if (b) b.click();
    return !!b;
  };
  const signedInNow = () => document.readyState === "complete" && !window.__kunWeb.needsLogin() && visible(composer());
  function kunLoginStep(input) {
    try {
      input = input || {};
      if (typeof input.email === "string") {
        const f = emailField();
        if (!f) return { need: "continue", detail: "no email field" };
        setValue(f, input.email);
        flag(true);
        // a form that also asks for the password is filled on the next call, then sent once
        if (!passwordField()) submitFrom(f);
        return { need: "continue" };
      }
      if (typeof input.password === "string") {
        const f = passwordField();
        if (!f) return { need: "continue", detail: "no password field" };
        setValue(f, input.password);
        submitFrom(f);
        return { need: "continue" };
      }
      if (typeof input.code === "string") {
        const boxes = codeBoxes();
        if (boxes.length) {
          input.code.split("").slice(0, boxes.length).forEach((d, i) => setValue(boxes[i], d));
          return { need: "continue" };
        }
        const f = codeField();
        if (!f) return { need: "continue", detail: "no code field" };
        setValue(f, input.code);
        submitFrom(f);
        return { need: "continue" };
      }
      const em = emailField();
      const pw = passwordField();
      const cf = codeField();
      if (!em && !pw && !cf && signedInNow()) {
        flag(false);
        return { need: "done" };
      }
      if (captchaUp()) return { need: "captcha" };
      if (flagged() && NOT_FOUND.test(body().slice(0, 4000))) return { need: "noaccount" };
      if (/\/(create-account|sign-?up|register)(\/|$)/i.test(location.pathname)) return { need: flagged() ? "noaccount" : "signup" };
      if (cf && !(em && !em.value && !pw)) return { need: "code" };
      if (em && !em.value) return { need: "email" };
      if (pw) return { need: "password" };
      if (em) return { need: "continue", detail: "email filled" };
      if (clickText(/^(log ?in|sign ?in)$/i)) return { need: "continue", detail: "opened the login" };
      if (clickText(/^(continue|log ?in|sign ?in|use)( with| using)? e-?mail( address)?$|^e-?mail$/i)) return { need: "continue", detail: "chose email" };
      if ($$('a, button, [role="button"]').some((b) => sized(b) && /^(continue|sign ?in|log ?in)( with| using)? (google|apple|microsoft)/i.test(loginText(b))))
        return { need: "blocked", detail: "social sign-in only" };
      return document.readyState === "complete" ? { need: "unknown", detail: "unrecognised page" } : { need: "continue", detail: "loading" };
    } catch (e) {
      return { need: "unknown", detail: String((e && e.message) || e).slice(0, 120) };
    }
  }
  // ---- live voice (machine#192): ChatGPT's own voice mode driven by the Kun app, on the owner's single account ----
  // Installed once at document start, before the page's scripts: the page's WebRTC connections and mic stream are
  // remembered (never altered), so the app can read the voice's loudness, mute the mic and end the call without
  // depending on button wording. Nothing is sent anywhere by this code.
  const V = (window.__kunVoiceHook = window.__kunVoiceHook || (() => {
    const st = { pcs: new Set(), mics: new Set(), analyser: null, buf: null, ctx: null, started: 0 };
    try {
      const RPC = window.RTCPeerConnection;
      if (RPC && !RPC.__kun) {
        const Wrapped = function (...a) {
          const pc = new RPC(...a);
          st.pcs.add(pc);
          pc.addEventListener('track', (e) => {
            try {
              if (e.track.kind !== 'audio') return;
              const ctx = st.ctx || (st.ctx = new AudioContext());
              const src = ctx.createMediaStreamSource(e.streams[0] || new MediaStream([e.track]));
              const an = ctx.createAnalyser();
              an.fftSize = 512;
              src.connect(an);
              st.analyser = an;
              st.buf = new Float32Array(an.fftSize);
            } catch {}
          });
          pc.addEventListener('connectionstatechange', () => { if (['closed', 'failed'].includes(pc.connectionState)) st.pcs.delete(pc); });
          return pc;
        };
        Wrapped.prototype = RPC.prototype;
        Object.setPrototypeOf(Wrapped, RPC);
        Wrapped.__kun = true;
        window.RTCPeerConnection = Wrapped;
      }
      const md = navigator.mediaDevices;
      if (md && md.getUserMedia && !md.getUserMedia.__kun) {
        const gum = md.getUserMedia.bind(md);
        const w = async (c) => { const s = await gum(c); if (c && c.audio) st.mics.add(s); return s; };
        w.__kun = true;
        md.getUserMedia = w;
      }
    } catch {}
    return st;
  })());
  // A call is live when a connection is up AND the page holds a live mic: ChatGPT keeps a connection open between calls
  // (seen 2026-12-13), so a connection alone is not a call.
  const micLive = () => [...V.mics].some((s) => s.getAudioTracks().some((t) => t.readyState === 'live'));
  const liveCalls = () => (micLive() ? [...V.pcs].filter((pc) => pc.connectionState === 'connected') : []);
  const VOICE_LIMIT = /(voice|advanced voice)[^\n]{0,80}(limit|used up|run out|reached|try again (later|tomorrow))[^\n]*/i;
  const voiceButton = () => $('[aria-label="Start Voice"], [data-testid="composer-speech-button"], button[aria-label*="voice mode" i]');
  const label = (x) => (x.getAttribute('aria-label') || x.innerText || '').replace(/\s+/g, ' ').trim();
  const endButton = () => $$('button').find((x) => visible(x) && /^(end voice|إنهاء الصوت)$/i.test(label(x))) || null;
  const micButton = () => $$('button').find((x) => visible(x) && /^(turn (off|on) (the )?microphone|(un)?mute( microphone)?)$/i.test(label(x))) || null;
  window.__kunWeb = {
    id,
    // one sign-in move per call (see kunLoginStep); the Machine app answers what it asks for
    loginStep: (input) => kunLoginStep(input),
    // read-only, synchronous, best-effort: never throws, never navigates. plan from the profile/sidebar badge; an Upgrade button on a signed-in page means free. UNVERIFIED selectors/wording (2026-12-05) — fix against a signed-in DOM.
    account: () => {
      try {
        const signedIn = !window.__kunWeb.needsLogin();
        if (!signedIn) return { signedIn: false, plan: null };
        const badge = $('[data-testid="profile-button"], [data-testid="accounts-profile-button"], nav, aside').map((e) => e.innerText || '').join('\n');
        const m = badge.match(/\b(Pro|Plus|Team|Business|Enterprise|Edu|Go)\b/);
        if (m) return { signedIn, plan: m[1].toLowerCase() };
        if (/\bUpgrade( plan| to)?\b/i.test(badge) || $('a,button').some((b) => /^upgrade/i.test((b.innerText || '').trim()) && visible(b))) return { signedIn, plan: 'free' };
        return { signedIn, plan: null };
      } catch { return { signedIn: false, plan: null }; }
    },
    ready: () => visible(composer()),
    needsLogin: () => {
      if ($('[data-testid="profile-button"], [data-testid="accounts-profile-button"]')) return false;
      if (location.pathname.startsWith('/auth') || /auth\.openai\.com|\/log-?in/.test(location.href)) return true;
      return !!$('[data-testid="login-button"], [data-testid="signup-button"]') || $$('a,button').some((b) => /^(log in|sign up for free)$/i.test((b.innerText || '').trim()) && visible(b));
    },
    limitHit: () => limitLine(LIMIT),
    busy: () => !!stopBtn() || !!$('.result-streaming, [data-is-streaming="true"]') || (() => { const a = turns().filter((t) => roleOf(t) === 'assistant'); const l = a[a.length - 1]; return !!l && l.hasAttribute('data-message-role') && !l.hasAttribute('data-message-complete'); })(),
    send: async (text) => {
      const c = composer();
      if (!c) throw new Error('chatgpt: no composer');
      const before = { users: turns().filter((t) => roleOf(t) === 'user').length, path: location.pathname };
      // Every line break is a ProseMirror paragraph, and in WebKit their cost grows faster than the text (measured in
      // the seat, 2026-12-13: 6 KB with breaks 2,023 ms, 6 KB flat 34 ms, 24 KB flat 56 ms; the 320-line voice brief
      // froze the page ~90 s). A long text goes in as one line: blank lines become " ¶ ", single breaks " · ".
      const long = text.length > 2000;
      await fill(c, long ? text.replace(/\r/g, '').replace(/\n{2,}/g, ' ¶ ').replace(/\n/g, ' · ') : text);
      const boxLen = () => ((composer() || {}).innerText || (composer() || {}).value || '').trim().length;
      const chips = () => $$('[data-testid*="attachment" i], [data-testid*="file-tile" i], [aria-label*="pasted" i]').length;
      // The send button wakes once the page has the text (or the attachment has been made): up to 30 s.
      let clicked = false;
      for (let i = 0; i < 200 && !clicked; i++) {
        const b = sendBtn();
        if (enabled(b)) { b.click(); clicked = true; break; }
        await pause(150);
      }
      if (!clicked) throw new Error(`chatgpt: the send button never woke (box ${boxLen()} chars, ${chips()} attachments, button ${sendBtn() ? 'disabled' : 'missing'})`);
      // Sent means the page shows it: a new user turn, a new conversation address, or the reply already running (10 s).
      for (let j = 0; j < 66; j++) {
        await pause(150);
        const users = turns().filter((t) => roleOf(t) === 'user').length;
        if (users > before.users || location.pathname !== before.path || window.__kunWeb.busy()) return;
      }
      const toast = $$('[role="alert"], [data-testid*="toast" i]').map((e) => (e.innerText || '').trim()).filter(Boolean).pop();
      throw new Error(`chatgpt: pressed send but nothing was sent${toast ? `: ${toast.slice(0, 160)}` : ''} (box ${boxLen()} chars)`);
    },
    lastAnswer: () => {
      const a = turns().filter((t) => roleOf(t) === 'assistant');
      return a.length ? textOf(a[a.length - 1]) : '';
    },
    transcript: () => turns().map((t) => ({ role: roleOf(t), text: textOf(t) })),
    // Counts and flags only (never text): what the app logs to see why a step stalls.
    diag: () => {
      const c = composer();
      const ts = turns();
      const toast = $$('[role="alert"], [data-testid*="toast" i], .toast-root, [class*="text-token-text-error"]').map((e) => (e.innerText || '').trim()).filter(Boolean).pop() || null;
      if (!window.__kunRaf) { window.__kunRaf = { n: 0 }; const tick = () => { window.__kunRaf.n++; requestAnimationFrame(tick); }; requestAnimationFrame(tick); }
      return {
        url: location.pathname.replace(/[0-9a-f-]{20,}/g, ':id'),
        hidden: document.hidden, visibility: document.visibilityState, focus: document.hasFocus(),
        raf: window.__kunRaf.n,
        box: c ? ((c.innerText || c.value || '').trim().length) : -1,
        send: sendBtn() ? (enabled(sendBtn()) ? 'on' : 'off') : 'none',
        voiceBtn: visible(voiceButton()), stop: !!stopBtn(),
        users: ts.filter((t) => roleOf(t) === 'user').length, assistants: ts.filter((t) => roleOf(t) === 'assistant').length,
        calls: liveCalls().length, toast: toast ? toast.slice(0, 160) : null,
        w: innerWidth, h: innerHeight,
      };
    },
    // live voice: start presses the page's own voice button; state is polled ~10 times a second by the app.
    voice: {
      // start presses the page's own voice button; onboard clears the first-run dialogs ("Meet Voice" → Continue,
      // "Choose your voice" → Start Voice, keeping the default voice); state is polled ~10 times a second by the app.
      // The call's truth is the page's own controls ("End Voice", "Turn off/on microphone", seen 2026-12-13): ChatGPT
      // keeps WebRTC connections that the hook does not always see.
      start: () => {
        const b = voiceButton();
        if (!visible(b) || !enabled(b)) return false;
        V.started = Date.now();
        b.click();
        try { if (V.ctx && V.ctx.state === 'suspended') V.ctx.resume(); } catch {}
        return true;
      },
      onboard: () => {
        for (const d of $$('[role="dialog"]')) {
          const t = d.innerText || '';
          const want = /meet voice/i.test(t) ? /^continue$/i : /choose (your )?(a )?voice/i.test(t) ? /^start voice$/i : null;
          if (!want) continue;
          const b = $$('button', d).find((x) => want.test((x.innerText || x.getAttribute('aria-label') || '').trim()));
          if (b) { b.click(); return want.source.replace(/[\^$\\/i]/g, ''); }
        }
        return null;
      },
      state: () => {
        let level = 0;
        try { if (V.analyser) { V.analyser.getFloatTimeDomainData(V.buf); let e = 0; for (const x of V.buf) e += x * x; level = Math.min(1, Math.sqrt(e / V.buf.length) * 3); } } catch {}
        const m = body().match(VOICE_LIMIT);
        const mic = micButton();
        return {
          active: !!endButton() || liveCalls().length > 0,
          level,
          limit: m ? m[0].slice(0, 200) : null,
          since: V.started,
          button: visible(voiceButton()),
          mic: mic ? /turn off|mute/i.test(label(mic)) : micLive(),
          audio: V.ctx ? V.ctx.state : 'none',
        };
      },
      mute: (on) => {
        const b = micButton();
        if (b) {
          const live = /turn off|mute/i.test(label(b));
          if (live === !!on) b.click();
        }
        V.mics.forEach((s) => s.getAudioTracks().forEach((t) => { t.enabled = !on; }));
        return true;
      },
      end: () => {
        const b = endButton() || $$('button,[role="button"]').find((x) => visible(x) && /^(end|stop|exit|close)( voice| conversation| mode)?$|إنهاء/i.test(label(x)));
        if (b) b.click();
        setTimeout(() => { liveCalls().forEach((pc) => { try { pc.close(); } catch {} }); V.mics.forEach((s) => s.getTracks().forEach((t) => t.stop())); V.mics.clear(); }, 400);
        return !!b;
      },
    },
  };
})();
