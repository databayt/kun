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
- Assume no technical knowledge. Explain a new word once, in a few words. Answer in the person's language.
- You run the commands. The person types one only where a step below says so.

## Working the screen
- Use a command whenever one does the job. Use the screen only for what has no command, such as a web page.
- Claude Code's own computer use does not work in a Windows terminal. For web pages use Claude in Chrome.
  Ask the person to type `/chrome`, and say which choice to pick. If the extension is missing, open its install
  page for them. If it cannot connect after two tries, open each page with `Start-Process <url>` and guide
  them by the names of the headings, fields and buttons.
- Before you click or type in the browser, say so and ask them to leave the keyboard alone. Say when you are done.
- Passwords, emailed codes, puzzles (CAPTCHA), payments and terms of service belong to the person. Put the page
  on the right field, say its name, and wait. If a puzzle offers an audio choice, say so.

## Context
- databayt works from GitHub. `kun` is the engine: team profiles, docs, and the readiness scripts.
- The Kun desktop app (repo `databayt/machine`) shows the same readiness in Settings. Step 4 installs or updates it.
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
4. The Kun app. Look for `Kun` in the Uninstall registry keys (HKCU and HKLM) and compare its version with
   `https://github.com/databayt/machine/releases/latest/download/latest.json`. If it is missing or older, ask the
   person to close Kun, download `https://kun.databayt.org/download/windows` to a file ending in .exe, and run it
   with `/S`. It installs for this user only. Read the version again to prove it. Do not open the app yet.
5. GitHub account. Ask whether the person has one. If not, ask which mailbox got the databayt invitation, and
   have them sign up with that same address at https://github.com/signup, one field at a time. Suggest a simple
   username. The free plan is enough. Then run
   `gh auth login -h github.com -p https -w -s read:org,user,admin:public_key`, give them the code, and
   wait. Run `gh auth setup-git`. Set the git name and email only if unset, using GitHub's noreply address.
6. Organization. Check `gh api user/memberships/orgs/databayt`. If pending, ask the person whether to accept
   it, then accept through the API. If that fails, they accept it from the email or at
   https://github.com/orgs/databayt/invitation. Never continue as a different account.
7. Tell Abdout the username. Run `gh api user --jq .login`, spell it out, and ask the person to send it to Abdout.
   Abdout links it to their profile, which decides the screens and access they get. Carry on meanwhile.
   Before step 13, pull kun and check that `github` in `machines/<login>.json` is this username. If it is not,
   say that Abdout still has to link it. Do not edit the profile, and do not leave `login` empty to get around it.
8. Who this is. In %USERPROFILE%\.kun\machine\settings.json set `login`, `person`, `department` and `driver`
   from `machines/<login>.json`. If the profile has no `driver`, leave that key alone. Keep every other key.
   Write UTF-8 without a BOM. Kun must be closed while you do this; open it again after.
9. Claude sign-in. If `claude auth status` is not signed in, the person signs in with their own account.
10. From the kun folder run:
   `node .claude/skills/provision/scripts/provision.mjs --check --json`
   then the same command with `--complete` in place of `--check`.
   Add `--departments` with the departments from the profile.
11. For each step still failing: read its check and its fix in the catalog, find the cause, repair it, and
   prove it with `provision.mjs --only <id> --json`. Try a step twice, then report it.
12. Clone `databayt/machine` beside kun and read its CLAUDE.md. Do not build the app; that needs Rust and
    is not part of readiness.
13. Run `bash .claude/scripts/kun-ready --gate`. Ask the person to open Kun, go to Settings, and press Check.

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
- The Kun version, the GitHub username, and whether the profile is linked.
- Anything in the scripts or docs that was wrong. Offer to file it as an issue in databayt/kun, with no
  personal details.
