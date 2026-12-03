# Task adapters

Plain browser scripts the Kun app injects into its own sign-in webviews. No model, no imports, no network.
Contract: `.claude/scripts/bootstrap/CONTRACT.md` section 5. Each sets `window.__kunTask = { id, state(), step(input) }`.

| id | url | input | notes |
| --- | --- | --- | --- |
| `github-device` | `https://github.com/login/device` | `{code}` | types the code (8 boxes or one input), presses Continue, then Authorize |
| `claude-login` | the URL `claude auth login` prints (index `url` is empty on purpose) | `{email?}` | presses Authorize/Allow; a code the page shows comes back as `detail: "code:<value>"` |

Never typed or touched: passwords, CAPTCHAs / Cloudflare challenges, 2FA and email codes (those return `your-turn`).

Verification status: the GitHub signed-out `/login` form is a live snapshot (`fixtures/github-signed-out.html`).
claude.ai blocks headless browsers (Cloudflare), and GitHub's code-entry, authorize and success pages need a session,
so those selectors are written from known markup with text fallbacks and are UNVERIFIED. Check them on the first real run.

Test: `node --test scripts/web/tasks/tasks.test.mjs` (real headless Chromium through `playwright-core`; skips if none).
