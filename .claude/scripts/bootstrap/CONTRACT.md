# App-first install — the contract between the Kun app and kun's scripts (kun#254, machine#39)

The one-liner opens the Kun app; the app installs. Scripts never ask anything; the app shows every
"your turn" moment. This file is the interface both sides build against — change it first, then the code.

## 1. One-liner (app-first)
`curl -fsSL https://kun.databayt.org/install | bash` → download the app (no sudo, no git), strip quarantine,
open it, exit. Terminal fallback (today's full installer) when `KUN_NO_APP=1`, no GUI session, or the app
download fails. The app knows to show **Install** because `~/kun/.claude/machine/readiness.json` is missing.

## 2. Files the app fetches (no kun clone yet)
Base `https://raw.githubusercontent.com/databayt/kun/main/.claude/scripts/` into
`<machine dir>/bootstrap/` (`~/.kun/machine/bootstrap/`, keep relative paths):
`bootstrap/privileged-mac.sh`, `bootstrap/from-app-mac.sh`, `onboarding-mac.sh`, `lib/zero-touch.sh`,
`lib/agents.sh` (Linux: `-linux` twins; Windows: `bootstrap/from-app-windows.ps1`).

## 3. Runs, in order
1. **Privileged (once, the system password dialog):**
   macOS `osascript -e 'do shell script "/bin/bash <dir>/bootstrap/privileged-mac.sh <user>" with administrator privileges'`;
   Linux `pkexec /bin/bash <dir>/bootstrap/privileged-linux.sh <user>`; Windows: none (the MSI's UAC was it).
   Idempotent, root, ≤ 15 min (CLT download). Does only what needs root, nothing per-user.
2. **Bootstrap (as the user, stdin `/dev/null`):** `/bin/bash <dir>/bootstrap/from-app-mac.sh`.
   Runs `onboarding-mac.sh --bootstrap --quiet --from-app` (no sudo inside), then org auto-accept + profile
   write (`lib/zero-touch.sh`), then clones kun if missing.

## 4. Lines the scripts print (stdout or stderr; one per line; anything else is log)
| Line | Meaning |
| --- | --- |
| `PROGRESS:<n>:<label>` | phase n started (label in English) |
| `STEP_OK:<id>` / `STEP_FAIL:<id>:<message>` | one item finished (`id` like `brew`, `gh`, `claude.cli`, `repo.kun`) |
| `GH_CODE:<XXXX-XXXX>` | gh's device code is ready — app opens the `github-device` task page |
| `GH_DONE:<login>` | gh is authenticated |
| `ORG:<active\|pending\|none>` | databayt membership after the auto-accept |
| `TOUCH:<label>` | a prompt the person saw (counted; target total 3) |
| `DONE` / `FAILED:<message>` | end of the run; exit code agrees |

## 5. Task pages (in-app webviews, no model)
Adapters live in `scripts/web/tasks/<id>.js` (index `scripts/web/tasks/index.json`: `{id, url}`), separate
from the Brainstorm seats. Same rules as seat adapters: plain browser script, idempotent, no network of its
own. Each sets `window.__kunTask = { id, state(), step(input) }`:
- `state()` → `{ state, detail }`, `state` one of `loading`, `needs-input` (adapter can act), `your-turn`
  (person must act: password, sign-up form, CAPTCHA, email code, 2FA), `done`, `error`.
- `step(input)` → does the next automatic action (fill the code, press Continue, press Authorize) and returns
  `state()`. Never types a password, never touches a CAPTCHA, never clicks a CAPTCHA-gated submit.
- Ids: `github-device` (url `https://github.com/login/device`, input `{code}`), `claude-login` (url from
  `claude auth login`'s printed URL; input `{}`).
The app polls `state()` every second, calls `step()` on `needs-input`, brings the window forward and shows
one line on `your-turn`, closes it on `done`.
