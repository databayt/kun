# Set up this Windows computer for databayt

You are setting up a teammate's Windows computer so they can contribute. The person gave you their
databayt login; if not, ask for it. Do all the work you can yourself. Finish with the readiness
gate green, or with a short list of what only a person can do.

## How to talk
- Write for a screen reader: short plain sentences. No tables, ASCII art, emoji or symbols as status.
- Ask for one human step at a time. Say what will open, what to do there, and what happens next.
- For a one-time code: copy it to the clipboard, and spell it out one character at a time.
- Before a long step, say what it is. After it, say in one line whether it worked.
- Never ask the person to look at a screenshot or describe the screen.

## Context
- databayt works from GitHub. `kun` is the engine: team profiles, docs, and the readiness scripts.
- The Kun desktop app (repo `databayt/machine`) is already installed. It shows the same readiness in Settings.
- The app is weeks old. If a script is wrong, report it; do not hide it.
- The catalog of steps is `.claude/machine/readiness.json` in kun. Steps starting with `win.` are this computer's.
- Some docs describe a Mac. On Windows, trust the catalog and the scripts.

## References, after kun is cloned to %USERPROFILE%\kun
- `.claude/skills/provision/SKILL.md`: how the readiness script works, and its rules
- `.claude/scripts/kun-ready`: one check per step, and the gate. Run it with Git Bash
- `.claude/scripts/bootstrap/from-app-windows.ps1`: the app's own installer, for the exact commands
- `machines/<login>.json` and `machines/README.md`: what this person gets
- `content/docs/machine/onboard.mdx`, `content/docs/machine/readiness.mdx`, `content/docs/machine/github-workflow.mdx`

## Steps
1. Look first. Report the Windows version, and which of these exist: winget, git, gh, node, pnpm, jq, uv, claude.
   If winget is missing, the person installs "App Installer" from the Microsoft Store.
2. Install what is missing with winget, user scope where possible. Warn the person before a Windows
   permission prompt appears. Refresh PATH after each install.
3. Clone https://github.com/databayt/kun to %USERPROFILE%\kun. It is public and needs no sign-in.
   If it exists, pull only when it has no local changes. Read the references above.
4. GitHub. If there is no account, the person creates one from the databayt invitation email. Then run
   `gh auth login -h github.com -p https -w -s read:org,user,admin:public_key`, give them the code, and
   wait. Run `gh auth setup-git`. Set the git name and email only if unset, using GitHub's noreply address.
5. Organization. Check `gh api user/memberships/orgs/databayt`. If pending, ask the person whether to accept
   it, then accept through the API. If that fails, they accept it from the email or at
   https://github.com/orgs/databayt/invitation. Never continue as a different account.
6. Who this is. In %USERPROFILE%\.kun\machine\settings.json set `login`, `person`, `department` and `driver`
   from `machines/<login>.json`. Keep every other key. Write UTF-8 without a BOM. Ask the person to
   close Kun first and open it again after.
7. Claude sign-in. If `claude auth status` is not signed in, the person signs in with their own account.
8. From the kun folder run:
   `node .claude/skills/provision/scripts/provision.mjs --check --json`
   then the same command with `--complete` in place of `--check`.
   Add `--departments` with the departments from the profile.
9. For each step still failing: read its check and its fix in the catalog, find the cause, repair it, and
   prove it with `provision.mjs --only <id> --json`. Try a step twice, then report it.
10. Clone `databayt/machine` beside kun and read its CLAUDE.md. Do not build the app; that needs Rust and
    is not part of readiness.
11. Run `bash .claude/scripts/kun-ready --gate`. Ask the person to open Kun, go to Settings, and press Check.

## Rules
- Never print a secret, a token or an environment value. Never read credential files into the output.
- No deletes outside caches. No production deploys. No force-push, no destructive database command.
- Do not turn off antivirus, SmartScreen or any Windows protection.
- A sign-in, a code or a payment belongs to the person. Say what to do, and wait.
- Optional extras (Hermes, the token pool keys, server mode) come last, and only if the person wants them.

## Finish with a receipt
- Fixed: what changed.
- Remains: each failing step, with the reason in one line.
- Who must act: the person, or Abdout, and on what.
- The gate's color and the readiness percent.
- Anything in the scripts or docs that was wrong. Offer to file it as an issue in databayt/kun, with no
  personal details.
