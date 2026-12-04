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
`bootstrap/brain-mac.sh`, `bootstrap/privileged-mac.sh`, `bootstrap/from-app-mac.sh`, `onboarding-mac.sh`, `lib/zero-touch.sh`,
`lib/agents.sh` (Linux: `-linux` twins; Windows: `bootstrap/from-app-windows.ps1`).

## 3. Runs, in order
0. **Brain (first, in parallel with 1):** `/bin/bash <dir>/bootstrap/brain-mac.sh <pick>` (as the user, stdin
   `/dev/null`; Linux `brain-linux.sh`, Windows `brain-windows.ps1`). `<pick>` is the person's answer to
   "Which AI do you use?": `codex` (ChatGPT), `claude`, `agy` (Gemini), `none`.
   Always first: opencode via its native installer (no brew, no node, no account) → `BRAIN_READY:opencode`
   (it answers on its free model, `opencode/*-free`). Then the pick, installed natively (Claude Code
   `claude.ai/install.sh`, Codex release binary, Antigravity installer), and its sign-in started without a
   browser: the script prints `AUTH:<task>:<url>:<code>` and the app opens that task page; the script polls
   the CLI's own status (`codex login status`, `claude auth status --json`, …) and prints
   `BRAIN_READY:<driver>` when signed in, or `STEP_FAIL:brain.<driver>:<why>` after 15 min. The run ends `DONE`
   (exit 0) whenever opencode is ready, even if the pick failed — the pick's failure is that STEP_FAIL line.
   Intel Macs: Homebrew no longer installs there; `privileged-mac.sh` prints `FAILED:Intel Macs need …` before
   the password dialog unless `/usr/local/bin/brew` already exists.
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
| `PROGRESS:<phase>:<label>` | a phase started. `<phase>` is a fixed name, never a number: `brain`, `privileged`, `foundation`, `github`, `agents`, `kun` (the app orders them; no collisions across scripts). Long single items repeat `PROGRESS:<phase>:<label>` as a heartbeat at least every 30 s |
| `BRAIN_READY:<driver>` | a driver can run headless now (`opencode`, `codex`, `claude`, `agy`) |
| `AUTH:<task>:<url>:<code>` | a sign-in needs the person; open task page `<task>` (§5) at `<url>`, `<code>` may be empty |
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
  `claude auth login`'s printed URL; input `{}`), `codex-device` (url from `codex login --device-auth`,
  input `{code}`), `agy-login` (url printed by agy's sign-in; input `{}`).
The app polls `state()` every second, calls `step()` on `needs-input`, brings the window forward and shows
one line on `your-turn`, closes it on `done`.

## 6. Supervised repair (app side)
On `STEP_FAIL:<id>:<msg>` the app asks the best available brain (the ladder: the person's pick signed in →
another signed-in driver → opencode free → none) to repair that one step with the provision skill, while the
run continues. One attempt per step, 10 min cap, no sudo, recorded in `heal-attempts.json`. A repaired step
prints `STEP_OK:<id>` from the probe re-run.

## 7. Requests to Abdout (kun API, machine-token auth like every `/api/machine/*` route)
- `POST /api/machine/requests` `{type, payload}` → `{id, status:"pending"}`. Types: `github.invite`,
  `slack.invite`, `crm.user` (`payload.workspace`), `neon.member`, `mailbox`, `gist.share`. One open request
  per (login, type, workspace); a repeat returns the open one.
- `GET /api/machine/requests` → the caller's requests with status `pending|approved|done|declined|failed`.
- Abdout (lead/admin) approves or declines in Kun; on approve, the engine Mac's errand runner
  (`GET /api/machine/requests?runnable=1`, then `POST /api/machine/requests/<id>/done|failed`) does it.

## 8. Report an issue (kun API, machine-token auth; databayt/machine#51)
- `POST /api/machine/report` multipart `file` → `{key}` (screenshot JPEG ≤ 2 MB, voice note ≤ the audio cap).
- `POST /api/machine/report` JSON — the same submission the web dialog sends (`description`, `category`,
  `pageUrl`, `route`, `screenshotKey?`, `voiceKey?`, …) → `{ref, status:"received"|"filed", issue?:{number,url}}`.
  kun forwards it to the report service as app `kun`; the reporter is `machine:<login>`, team lane.
- `GET /api/machine/report` → `{reports:[{ref,title,status,kind,updatedAt,issueUrl?}]}`, the caller's own.
- Errors: `401 unauthorized` (no or bad token), `422 invalid`, `413 too-large`, `502 unavailable`.
