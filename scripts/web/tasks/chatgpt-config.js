// kun task adapter: chatgpt-config — plain browser script, evaluated in ChatGPT's own signed-in webview (the Machine app
// opens it in the chatgpt seat's data store). It puts kun's compiled public brief into Settings → Personalization →
// Custom instructions, turns memory on when the page offers it, then reads the field back and reports what it applied.
// Contract (.claude/scripts/bootstrap/CONTRACT.md §5): window.__kunTask = { id, state(), step(input) }.
// Input (from Machine, read from ~/.kun/seats/chatgpt/): { text, marker }. Done detail is JSON:
//   {"plan","features":{"instructions","memory","projects"},"applied":{"instructions","memory","project","marker"}}
// `projects` is reported false in v1: a project's context file is uploaded by a person, not tracked here yet.
// Never touches login, billing, passwords or challenges (those are `your-turn`).
// UNVERIFIED: every selector below is written from known markup with text fallbacks and needs one signed-in live run.
(() => {
  const id = "chatgpt-config";
  // ---- shared helpers (identical in every task adapter; each file stays self-contained) ----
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
      const e = $$(s, root).find(visible);
      if (e) return e;
    }
    return null;
  };
  const visible = (e) =>
    !!e &&
    !e.hidden &&
    e.type !== "hidden" &&
    (e.offsetParent !== null || e.getClientRects().length > 0);
  const text = () =>
    (document.body ? document.body.innerText : "").replace(/\s+/g, " ").trim();
  const enabled = (b) =>
    !!b && !b.disabled && b.getAttribute("aria-disabled") !== "true";
  const label = (b) =>
    (
      (b.innerText || b.textContent || "") +
      " " +
      (b.value || "") +
      " " +
      (b.getAttribute("aria-label") || "")
    )
      .replace(/\s+/g, " ")
      .trim();
  const buttons = (root = document) =>
    $$(
      'button, input[type="submit"], input[type="button"], [role="button"]',
      root,
    ).filter(visible);
  const byText = (re, root) => buttons(root).find((b) => re.test(label(b)));
  function fill(el, value) {
    el.focus();
    const proto =
      el.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: value,
      }),
    );
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const out = (state, detail) => ({ state, detail: detail || "" });
  const challenge = () =>
    /just a moment|verify you are human|checking your browser|performing security verification|are you a robot/i.test(
      document.title + " " + text(),
    ) ||
    !!first([
      'iframe[src*="challenges.cloudflare.com"]',
      'iframe[src*="turnstile" i]',
      'iframe[src*="captcha" i]',
      ".cf-turnstile",
      "#challenge-form",
      "[data-sitekey]",
    ]);
  let lastClick = { key: "", at: 0 };
  const recently = (key) =>
    lastClick.key === key && Date.now() - lastClick.at < 5000;
  const mark = (key) => {
    lastClick = { key, at: Date.now() };
  };

  // ---- ChatGPT ----
  let input = null; // the last {text, marker} Machine handed in
  let polls = 0; // polls spent looking for the field; past MAX_POLLS it is the person's turn
  const MAX_POLLS = 20;
  const PASTE =
    "Paste the copied text into Settings → Personalization → Custom instructions, then Save";
  const dialog = () => first(['[role="dialog"]']);
  const signedOut = () =>
    !!first(['[data-testid="login-button"]', 'a[href*="/auth/login"]']) ||
    (/\b(log in|sign up)\b/i.test(text()) &&
      !first(["#prompt-textarea", '[data-testid="profile-button"]']));
  function plan() {
    const t = text();
    const m =
      t.match(/\bChatGPT (Plus|Pro|Team|Business|Enterprise|Edu)\b/) ||
      t.match(/\b(Plus|Pro|Team|Business|Enterprise) plan\b/i);
    if (m) return m[1].toLowerCase();
    if (/upgrade (plan|to plus|your plan)|get plus/i.test(t)) return "free";
    return "free";
  }
  // The custom-instructions field: a textarea in the settings dialog whose label/placeholder talks about traits or instructions.
  function field() {
    const root = dialog() || document;
    const areas = $$("textarea", root).filter(visible);
    const named = areas.find((a) =>
      /traits|how (would|should) chatgpt|custom instructions|respond|instructions/i.test(
        (a.placeholder || "") +
          " " +
          (a.getAttribute("aria-label") || "") +
          " " +
          ((a.closest("label, div") || {}).innerText || "").slice(0, 200),
      ),
    );
    return named || areas[0] || null;
  }
  // The memory switch, when this plan offers one.
  function memorySwitch() {
    const root = dialog() || document;
    return (
      $$('[role="switch"], button[aria-checked], input[type="checkbox"]', root)
        .filter(visible)
        .find((s) =>
          /memor/i.test(
            ((s.closest("div") || {}).innerText || "") +
              " " +
              (s.getAttribute("aria-label") || ""),
          ),
        ) || null
    );
  }
  const on = (s) =>
    !!s &&
    (s.getAttribute("aria-checked") === "true" ||
      s.getAttribute("data-state") === "checked" ||
      s.checked === true);
  function detail(memOn, hasMem) {
    return JSON.stringify({
      plan: plan(),
      features: { instructions: true, memory: hasMem, projects: false },
      applied: {
        instructions: true,
        memory: hasMem ? memOn : false,
        project: false,
        marker: input && input.marker,
      },
    });
  }

  function state() {
    if (challenge()) return out("your-turn", "Complete the security check");
    if (signedOut())
      return out("your-turn", "Sign in to ChatGPT (free is fine)");
    if (document.readyState !== "complete") return out("loading");
    if (!input) return out("needs-input", "Ready to apply the databayt brief");
    const f = field();
    if (!f)
      return polls >= MAX_POLLS
        ? out("your-turn", PASTE)
        : out("needs-input", "Opening Personalization");
    if (f.maxLength > 0 && input.text.length > f.maxLength)
      return out(
        "your-turn",
        `The brief is ${input.text.length} chars; this field takes ${f.maxLength}. ${PASTE}`,
      );
    if (!(f.value || "").includes(input.marker))
      return out("needs-input", "Writing custom instructions");
    const s = memorySwitch();
    if (s && !on(s)) return out("needs-input", "Turning memory on");
    // Saved and read back: the field carries the marker. Close the dialog only after the save landed.
    if (
      byText(/^save$/i, dialog() || document) &&
      enabled(byText(/^save$/i, dialog() || document))
    )
      return out("needs-input", "Saving");
    return out("done", detail(on(s), !!s));
  }

  function step(given) {
    if (
      given &&
      typeof given.text === "string" &&
      typeof given.marker === "string" &&
      given.text.includes(given.marker)
    )
      input = given;
    const s = state();
    if (s.state !== "needs-input" || !input) return s;
    const f = field();
    if (!f) {
      polls += 1;
      if (
        !/settings\/Personalization/i.test(location.hash) &&
        !recently("open")
      ) {
        mark("open");
        location.hash = "settings/Personalization";
      }
      // Newer layouts put the fields behind a "Custom instructions" row.
      const row = byText(/^custom instructions\b/i, dialog() || document);
      if (row && !recently("row")) {
        mark("row");
        row.click();
      }
      return state();
    }
    if (!(f.value || "").includes(input.marker)) {
      fill(f, input.text);
      return state();
    }
    const sw = memorySwitch();
    if (sw && !on(sw) && !recently("memory")) {
      mark("memory");
      sw.click();
      return state();
    }
    const save = byText(/^save$/i, dialog() || document);
    if (enabled(save) && !recently("save")) {
      mark("save");
      save.click();
    }
    return state();
  }

  window.__kunTask = { id, state, step };
})();
