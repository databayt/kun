// kun web seat adapter: perplexity — plain browser script, evaluated in the site's page. No imports, no Node APIs.
// Contract: sets window.__kunWeb = { id, ready, needsLogin, limitHit, busy, send, lastAnswer, transcript, account }. Idempotent.
(() => {
  const id = "perplexity";
  // ---- shared helpers (identical in every adapter; each file stays self-contained) ----
  const $ = (sel, root = document) => {
    try {
      return root.querySelector(sel);
    } catch {
      return null;
    }
  };
  const $$ = (sel, root = document) => {
    try {
      return [...root.querySelectorAll(sel)];
    } catch {
      return [];
    }
  };
  const first = (sels, root) => {
    for (const s of sels) {
      const e = $(s, root);
      if (e) return e;
    }
    return null;
  };
  const visible = (e) =>
    !!e && (e.offsetParent !== null || e.getClientRects().length > 0);
  const body = () => (document.body ? document.body.innerText : "");
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const enabled = (b) =>
    !!b && !b.disabled && b.getAttribute("aria-disabled") !== "true";
  // Fill a composer so the page's framework sees it: native value setter for <textarea>/<input>,
  // select-all + execCommand('insertText') for contenteditable (ProseMirror, Quill, Lexical).
  async function fill(el, text) {
    el.focus();
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const proto =
        el.tagName === "TEXTAREA"
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
      el.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: text,
        }),
      );
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    const sel = getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand("delete");
    // insertText treats "\n" as a paragraph break in most editors; send it in one piece
    if (!document.execCommand("insertText", false, text)) {
      el.textContent = text;
      el.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: text,
        }),
      );
    }
  }
  // A DOM subtree as markdown-ish text: code blocks fenced, lists dashed, paragraphs split.
  function md(root) {
    if (!root) return "";
    const out = [];
    const walk = (n, ctx) => {
      if (n.nodeType === 3) {
        out.push(ctx.pre ? n.nodeValue : n.nodeValue.replace(/\s+/g, " "));
        return;
      }
      if (n.nodeType !== 1) return;
      const t = n.tagName.toLowerCase();
      if (["script", "style", "svg", "button", "mat-icon"].includes(t)) return;
      if (t === "pre") {
        const code = $("code", n) || n;
        const lang =
          ((code.className || "").match(/language-([\w+-]+)/) || [])[1] ||
          (
            ($('[class*="lang"],.code-block-decoration span', n) || {})
              .textContent || ""
          )
            .trim()
            .split(/\s/)[0]
            .toLowerCase()
            .replace(/[^\w+-]/g, "");
        out.push(
          "\n\n```" +
            lang +
            "\n" +
            code.textContent.replace(/\n+$/, "") +
            "\n```\n\n",
        );
        return;
      }
      if (t === "br") {
        out.push("\n");
        return;
      }
      if (t === "code") {
        out.push("`");
        n.childNodes.forEach((c) => walk(c, ctx));
        out.push("`");
        return;
      }
      if (t === "strong" || t === "b") {
        out.push("**");
        n.childNodes.forEach((c) => walk(c, ctx));
        out.push("**");
        return;
      }
      if (/^h[1-6]$/.test(t)) {
        out.push("\n\n" + "#".repeat(+t[1]) + " ");
        n.childNodes.forEach((c) => walk(c, ctx));
        out.push("\n\n");
        return;
      }
      if (t === "li") {
        const p =
          n.parentElement && n.parentElement.tagName.toLowerCase() === "ol"
            ? [...n.parentElement.children].indexOf(n) + 1 + ". "
            : "- ";
        out.push("\n" + p);
        n.childNodes.forEach((c) => walk(c, ctx));
        return;
      }
      if (t === "tr") {
        out.push("\n| ");
        n.childNodes.forEach((c) => {
          walk(c, ctx);
          if (c.nodeType === 1) out.push(" | ");
        });
        return;
      }
      const block = ["p", "div", "ul", "ol", "table", "blockquote"].includes(t);
      if (block) out.push("\n\n");
      if (t === "blockquote") out.push("> ");
      n.childNodes.forEach((c) => walk(c, ctx));
      if (block) out.push("\n\n");
    };
    walk(root, {});
    return out
      .join("")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  // The first line of the page that reads like a usage limit; null when there is none.
  function limitLine(re) {
    const m = body().match(re);
    return m ? m[0].trim().slice(0, 300) : null;
  }
  // ---- Perplexity (perplexity.ai) — selectors verified 2026-12-03 (signed-out home: Lexical composer div[role=textbox][contenteditable] aria-label "Type / for search modes", "Sign In" button); send button, stop button and answer containers UNVERIFIED (no prompt submitted) ----
  const composer = () =>
    first([
      'div[role="textbox"][contenteditable="true"][data-lexical-editor="true"]',
      'div[role="textbox"][contenteditable="true"][aria-label*="search" i]',
      "#ask-input",
      'div[role="textbox"][contenteditable="true"]',
      'textarea[placeholder*="Ask" i]',
      "textarea",
    ]);
  const sendBtn = () =>
    first([
      'button[aria-label="Submit"]',
      'button[data-testid="submit-button"]',
      'button[aria-label*="Submit" i]',
      'button[aria-label="Send"]',
    ]);
  const stopBtn = () =>
    first([
      'button[aria-label="Stop"]',
      'button[aria-label*="Stop" i]',
      'button[data-testid="stop-button"]',
    ]);
  // a thread is a run of query blocks and answer blocks; answers carry id="markdown-content-N" or a .prose container
  const turns = () =>
    $$(
      '[id^="markdown-content-"], div.prose, h1[class*="query" i], [data-testid="thread-query"], div[class*="group/query"]',
    ).filter((e, i, all) => !all.some((o) => o !== e && o.contains(e)));
  const isUser = (t) =>
    !(t.id || "").startsWith("markdown-content-") &&
    !t.classList.contains("prose") &&
    !$('[id^="markdown-content-"], .prose', t);
  // Source chips ("worldatlas+1") sit inline in the answer (seen 2026-12-03): read a copy without them.
  const CHIP = /^[a-z0-9][\w.-]*(\s*\+\s*\d+)?$/i;
  const unchipped = (t) => {
    const c = t.cloneNode(true);
    const chips = [
      ...$$('[class*="citation" i], [data-testid*="citation" i]', c),
      ...$$('a[href^="http"]', c).filter((a) =>
        CHIP.test((a.textContent || "").trim()),
      ),
    ];
    chips.forEach((e) => e.parentNode && e.parentNode.removeChild(e));
    return c;
  };
  // a chip that still slips through is glued to the sentence's last mark: "Kigali.worldatlas+1"
  const GLUED = /([.!?:;,)\]])[a-z][\w.-]*\+\d+(?=\s|$)/gim;
  const textOf = (t) =>
    isUser(t)
      ? (t.innerText || "").trim()
      : md(unchipped(t)).replace(GLUED, "$1");
  const LIMIT =
    /(you['’]ve (hit|reached) (your|the|our)[^\n]*limit[^\n]*|(daily|free|pro) (search|quer(y|ies)|limit)[^\n]*(reached|used|limit)[^\n]*|rate limit[^\n]*|too many requests[^\n]*|upgrade to (perplexity )?pro[^\n]*limit[^\n]*)/i;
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
  const signedInNow = () => document.readyState === "complete" && !!(window.__kunWeb.account() || {}).signedIn;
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
  window.__kunWeb = {
    id,
    // one sign-in move per call (see kunLoginStep); the Machine app answers what it asks for
    loginStep: (input) => kunLoginStep(input),
    // read-only, synchronous, best-effort: never throws, never navigates. works signed out, so signedIn = a profile/avatar present and no Sign In button; plan from a Pro/Max badge, an Upgrade button means free. UNVERIFIED selectors/wording (2026-12-05) — fix against a signed-in DOM.
    account: () => {
      try {
        const signInBtn = $$('a,button').some((b) => /^sign ?in$|^log ?in$/i.test((b.innerText || '').trim()) && visible(b));
        const signedIn = !window.__kunWeb.needsLogin() && !signInBtn;
        if (!signedIn) return { signedIn: false, plan: null };
        const t = $$('nav, aside, header, [data-testid*="profile" i]').map((e) => e.innerText || '').join('\n');
        const m = t.match(/\b(Enterprise Pro|Max|Pro)\b/);
        if (m) return { signedIn, plan: m[1].toLowerCase() };
        if ($$('a,button').some((b) => /^(upgrade|try pro|get pro)/i.test((b.innerText || '').trim()) && visible(b))) return { signedIn, plan: 'free' };
        return { signedIn, plan: null };
      } catch { return { signedIn: false, plan: null }; }
    },
    ready: () => visible(composer()),
    // perplexity works signed out: a Sign In button is normal, so only a hard login wall counts
    needsLogin: () =>
      /\/(sign-in|login)|accounts\.perplexity|auth\.perplexity/.test(
        location.href,
      ) ||
      (!visible(composer()) &&
        $$("a,button").some(
          (b) =>
            /^(sign in|log in|continue with (google|apple|email))$/i.test(
              (b.innerText || "").trim(),
            ) && visible(b),
        )),
    limitHit: () => limitLine(LIMIT),
    busy: () =>
      !!stopBtn() ||
      !!$('[data-testid="mark-spinner-mode"][class*="animate"], .animate-spin'),
    send: async (text) => {
      const c = composer();
      if (!c) throw new Error("perplexity: no composer");
      await fill(c, text);
      for (let i = 0; i < 40; i++) {
        const b = sendBtn();
        if (enabled(b)) {
          b.click();
          return;
        }
        await pause(150);
      }
      c.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          which: 13,
          bubbles: true,
        }),
      );
    },
    lastAnswer: () => {
      const a = turns().filter((t) => !isUser(t));
      return a.length ? textOf(a[a.length - 1]) : "";
    },
    transcript: () =>
      turns().map((t) => ({
        role: isUser(t) ? "user" : "assistant",
        text: textOf(t),
      })),
  };
})();
