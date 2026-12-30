// kun task adapter: hermes-login — plain browser script, evaluated in the app's own webview on the Nous Portal address that
// `hermes auth add nous --type oauth --no-browser` prints (the address carries the code). No imports, no network.
// Contract (.claude/scripts/bootstrap/CONTRACT.md §5): window.__kunTask = { id, state(), step(input) }.
// It only reads: the page also manages a subscription, so step() never presses anything. Hermes' own exit is what ends the
// sign-in (machine: setup/cli_signin.rs).
// UNVERIFIED (needs a session): the approval page and its success text.
(() => {
  const id = 'hermes-login';
  const text = () => (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim();
  const out = (state, detail) => ({ state, detail: detail || '' });
  function state() {
    const t = text();
    if (!t) return out('loading', 'Waiting for Nous');
    if (/(code|link|request)[^.]{0,30}(expired|invalid)/i.test(t)) return out('error', 'The code expired');
    if (/sign in|log in|continue with/i.test(t)) return out('your-turn', 'Sign in to Nous Portal (free account)');
    return out('your-turn', 'Approve Hermes on the page');
  }
  window.__kunTask = { id, state, step: () => state() };
})();
