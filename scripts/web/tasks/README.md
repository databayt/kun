# Task adapters

Plain browser scripts the Kun app injects into its own sign-in webviews. No model, no imports, no network.
Contract: `.claude/scripts/bootstrap/CONTRACT.md` section 5. Each sets `window.__kunTask = { id, state(), step(input) }`.

| id | url | input | notes |
| --- | --- | --- | --- |
| `github-device` | `https://github.com/login/device` | `{code}` | types the code (8 boxes or one input), presses Continue, then Authorize |
| `claude-login` | the URL `claude auth login` prints (index `url` is empty on purpose) | `{email?}` | presses Authorize/Allow; a code the page shows comes back as `detail: "code:<value>"` |
| `codex-device` | `https://auth.openai.com/codex/device` (printed by `codex login --device-auth`; code looks like `ICIA-GZGHB`) | `{code}` | types the code, presses Continue; step() presses the consent Continue/Authorize |
| `agy-login` | the Google OAuth URL `agy` prints on first run (no login subcommand; index `url` empty on purpose) | `{}` | state detection only; step() presses Google's Allow/Continue consent; a code shown on antigravity.google/oauth-callback returns `done` with `code:<value>` |
| `openrouter-key` | `https://openrouter.ai/settings/keys` | `{}` | signed out -> your-turn "Sign in (free)"; step() presses Create key then the dialog's Create; done detail `key:<first 4>…` |
| `nvidia-key` | `https://build.nvidia.com/settings/api-keys` | `{}` | same shape; Generate API Key |
| `aistudio-key` | `https://aistudio.google.com/apikey` | `{}` | same shape; Create API key (stays needs-input if a project must be chosen) |
| `chatgpt-config` | `https://chatgpt.com/#settings/Personalization` | `{text, marker, projects?: [{name, text}]}` | pastes the compiled brief into Custom instructions, turns Memory on, then for each `databayt · <repo>` project: opens or creates it, sets its Instructions, reopens and reads back. Done detail JSON: `features.projects` (the plan offers projects), `applied.project` (every project read back equal). Input comes from `~/.kun/seats/chatgpt/{instructions.txt,marker,projects/}` (compiled by `kun compile --only seats`). Single self-contained file: the loader injects one file per id. All project selectors UNVERIFIED until the first signed-in run; tested against a mock ChatGPT page in `tasks.test.mjs` |

**The one exception: `key()`.** Only the key adapters (`openrouter-key`, `nvidia-key`, `aistudio-key`) also export `window.__kunTask.key()`, which returns the full key string when the page shows it (`''` otherwise). The app calls it once, stores the value in the OS keychain and never logs it; `state()`/`step()` only ever expose the first 4 characters.

Never typed or touched: passwords, CAPTCHAs / Cloudflare challenges, 2FA and email codes (those return `your-turn`).

Verified live 2026-12-04 (headless, signed out): `codex login --device-auth` URL + code shape (the page itself answers with a Cloudflare challenge -> your-turn, not fought); `agy` prints a Google OAuth URL (redirect `antigravity.google/oauth-callback`) on first run; OpenRouter (Clerk sign-in), NVIDIA (login modal) and AI Studio (Google identifier page) signed-out states. Everything signed-in (code entry, consent, key pages, key reveal, success pages) is UNVERIFIED; see each file's header.

Verification status: the GitHub signed-out `/login` form is a live snapshot (`fixtures/github-signed-out.html`).
claude.ai blocks headless browsers (Cloudflare), and GitHub's code-entry, authorize and success pages need a session,
so those selectors are written from known markup with text fallbacks and are UNVERIFIED. Check them on the first real run.

Test: `node --test scripts/web/tasks/tasks.test.mjs` (real headless Chromium through `playwright-core`; skips if none).
