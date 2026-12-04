// kun web seat adapter: grok — plain browser script, evaluated in the site's page. No imports, no Node APIs.
// Contract: sets window.__kunWeb = { id, ready, needsLogin, limitHit, busy, send, lastAnswer, transcript, account }. Idempotent.
(() => {
  const id = 'grok';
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
  // ---- Grok (grok.com) — selectors verified 2026-12-03 (signed-out DOM: tiptap composer aria-label "Message Grok", button[type=submit][aria-label="Send"], "Sign in" link to /sign-in); response/stop selectors UNVERIFIED signed-in ----
  const composer = () => first(['div.tiptap.ProseMirror[contenteditable="true"][aria-label*="Message" i]', 'div.ProseMirror[contenteditable="true"]', 'textarea[aria-label*="Ask" i]', 'textarea[placeholder*="ask" i]', 'div[role="textbox"][contenteditable="true"]', 'textarea']);
  const sendBtn = () => first(['button[type="submit"][aria-label="Send"]', 'button[aria-label="Submit"]', 'button[type="submit"][aria-label*="Send" i]', 'form button[type="submit"]']);
  const stopBtn = () => first(['button[aria-label="Stop model response"]', 'button[aria-label="Stop"]', 'button[aria-label*="Stop" i]']);
  const turns = () => $$('div[id^="response-"], .message-bubble').filter((e, i, all) => !all.some((o) => o !== e && o.contains(e)));
  const isUser = (t) => /items-end/.test(t.className || '') || /items-end/.test((t.parentElement && t.parentElement.className) || '');
  const textOf = (t) => (isUser(t) ? (t.innerText || '').trim() : md($('.response-content-markdown, .markdown', t) || t));
  const LIMIT = /(you['’]ve (hit|reached) (your|the|our)[^\n]*limit[^\n]*|(usage|query|message) limit[^\n]*(reached|exceeded)[^\n]*|too many requests[^\n]*|rate limit[^\n]*|upgrade to (super)?grok[^\n]*limit[^\n]*)/i;
  window.__kunWeb = {
    id,
    // read-only, synchronous, best-effort: never throws, never navigates. plan from the SuperGrok / Premium badge; an Upgrade button on a signed-in page means free. UNVERIFIED selectors/wording (2026-12-05) — fix against a signed-in DOM.
    account: () => {
      try {
        const signedIn = !window.__kunWeb.needsLogin();
        if (!signedIn) return { signedIn: false, plan: null };
        const t = $('nav, aside, [role="dialog"], header').map((e) => e.innerText || '').join('\n');
        const m = t.match(/\b(SuperGrok( Heavy)?|X Premium\+?|Premium\+?)\b/);
        if (m) return { signedIn, plan: m[1].toLowerCase().replace(/\s+/g, '-') };
        if ($('a,button').some((b) => /^upgrade/i.test((b.innerText || '').trim()) && visible(b))) return { signedIn, plan: 'free' };
        return { signedIn, plan: null };
      } catch { return { signedIn: false, plan: null }; }
    },
    ready: () => visible(composer()),
    // grok.com shows the composer signed out too, so login is read from the Sign in / Sign up links and /sign-in
    needsLogin: () => /\/sign-in|\/sign-up|accounts\.x\.ai/.test(location.href) || $$('a[href*="/sign-in"], a[href*="/sign-up"]').some(visible) || $$('a,button').some((b) => /^(sign in|sign up|log in)$/i.test((b.innerText || '').trim()) && visible(b)),
    limitHit: () => limitLine(LIMIT),
    busy: () => !!stopBtn() || !!$('[data-streaming="true"], .animate-pulse.response-loading'),
    send: async (text) => {
      const c = composer();
      if (!c) throw new Error('grok: no composer');
      await fill(c, text);
      for (let i = 0; i < 40; i++) {
        const b = sendBtn();
        if (enabled(b)) { b.click(); return; }
        await pause(150);
      }
      c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    },
    lastAnswer: () => { const a = turns().filter((t) => !isUser(t)); return a.length ? textOf(a[a.length - 1]) : ''; },
    transcript: () => turns().map((t) => ({ role: isUser(t) ? 'user' : 'assistant', text: textOf(t) })),
  };
})();
