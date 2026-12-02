---
name: school-support
description: School technical support from WhatsApp — read the groups and voice notes, diagnose on prod, draft the reply, record the answer in the knowledge base, log it in the ledger
when_to_use: "Use for the NEW support pipeline — the head-of-support trial, the support loop, a case from the Kun app, the ledger or scorecard, or a school other than Al-Ibda (config: scripts/support/schools/<school>.json). Real Al-Ibda replies today are alabidae-support. Triggers on: school support, support desk, دعم المدرسة, support trial, support loop, support scorecard, support ledger."
argument-hint: <school> [chat|case]
lane: work
effort: medium
---

# School support runbook (any model, any lane)

> **New pipeline — development. Never sends, never writes prod. Today's pipeline is `alabidae-support`:** a request
> to read or answer Al-Ibda's WhatsApp groups for real goes there, not here, until Abdout approves the autopilot.

Argument: `$ARGUMENTS` — the school (default `alabidae`). Config: `scripts/support/schools/<school>.json`
(`schoolId`, `chats`, `replyChat`, `readOnlyChats`). Tools: `scripts/support/` (see its README). Paths below are
relative to the kun repo (`/Users/abdout/kun`). The kun repo is PUBLIC: never put message text, names, phone
numbers, PINs or URLs with credentials into it.

Read first: `~/.claude/projects/-Users-abdout-kun/memory/MEMORY.md`, then the school's history
(`project_alabidae_onboarding.md` — read its last 15 lines), `feedback_alabidae_one_channel.md`,
`feedback_hogwarts_production_window.md`, `feedback_check_signins_before_reissue.md`,
`feedback_whatsapp_desktop_collision.md`.

## Hard rules (a weaker model must not bend these)

1. **Read freely; write only on Abdout's word.** A prod write needs him to type `apply`; a WhatsApp send needs `send`. Until then: draft to `~/.cache/support/<school>/replies-<MMDD>/<topic>.txt` and show him.
2. **One channel.** Replies go ONLY to the school's `replyChat` (alabidae: chat 6, «مدرسة الابداع»). Every chat in `readOnlyChats` (alabidae: parents 191, teachers 140, owner 118) is read-only. No DMs, ever — not to parents, teachers or د. سمية.
3. **No deploys, restarts, schema changes or heavy reads during the school day** (first class → 21:00 Khartoum, Sat–Wed). Code fixes wait for a Claude session.
4. **Never re-issue a PIN that works** (check `login_attempts` first). Never print a PIN in chat; it lives in `~/.cache/support/<school>/pins/`.
5. **Backup before every prod write** (the scripts write it to `~/.cache/support/<school>/backups/`), one transaction, check row counts.
6. Run `date` before saying what time it is. School time = CAT (UTC+2), same as this Mac.
7. Production data stays read-only unless `q.sh -w` is used after `apply`. The database URL is never printed or stored in a file: `SUPPORT_DATABASE_URL` or Keychain `cf-hogwarts-DATABASE_URL`.

## The per-case loop

1. **Read** — `scripts/support/wa-read.sh <school> <chat> "YYYY-MM-DD HH:MM"` (chat = admin | teachers | parents | owner or a number). Voice notes are transcribed inline; "not downloaded" = ask Abdout to open that chat once. Empty output = the time is wrong: `date`, widen the window; never report "no messages" without a wider try.
2. **Diagnose** — `scripts/support/q.sh [-s <school>] -c "<sql>"` (read-only; the school id is `:'school'`). First check the help: grep `~/hogwarts/content/docs-ar/support/*.mdx` and `~/hogwarts/src/components/chatbot/support-index.json`, and `kb.mjs list`.
   - Person: `students` / `teachers` (givenName, surname, userId) → `"User"` (username = 6-digit login code).
   - Sign-in: `login_attempts` (email column holds what was typed, incl. the code).
   - Class: `live_class_sessions`, `live_class_participants` (joinedAt, leftAt, reconnectCount, client, platform), `live_class_events` (track_published = mic/camera on, client_trace = network/visibility).
   - Device: `user_activity` (lastClient, lastPlatform, lastAppVersion; lastAppAt null = never used the app).
   - Timetable: `timetables` (dayOfWeek 0=Sun … 6=Sat, periodId, sectionId, subjectId, teacherId) + `subject_teachers`.
3. **Fix** (only after `apply`, backup first):
   - New teacher's first login: `cd ~/hogwarts && node /Users/abdout/kun/scripts/support/issue-login.mjs <school> <teacherId>` (dry run) → add `apply`. Refuses anyone who already has a login.
   - Move classes to a teacher: `scripts/support/example-move-classes-1125.mjs <school> --from … --to … --sections …` (dry run prints counts + backup; `apply --expect N/M/K`).
   - Android: app link `cdn.databayt.org/balqalam/app/<subdomain>/<subdomain>.apk`; web `<subdomain>.balqalam.com`.
4. **Reply draft** — Arabic, short, human, addressed to the group, no PINs, steps the person can do. Save to `~/.cache/support/<school>/replies-<MMDD>/<topic>.txt`; show Abdout.
5. **Send** (after `send`; only to `replyChat`): Mac unlocked and Abdout idle ≥ 120 s (`ioreg -c IOHIDSystem | awk '/HIDIdleTime/{print int($NF/1e9); exit}'`) — otherwise hand him the text. Open the chat, screenshot, LOOK: header must be the reply chat and the composer empty; then the send script, which prints the sent row — no row = not sent. Never re-send blind.
6. **Knowledge base** — once the answer is confirmed, `node scripts/support/kb.mjs add …` (scrubbed: no names, phones, PINs; live at once). `kb.mjs list | retire | promoted` manage it. kb.mjs runs the hogwarts script and passes the exit code through.
7. **Ledger** — `node scripts/support/ledger.mjs <school> [--since YYYY-MM-DD] [--db]` refreshes `~/.claude/state/support-ledger.json` (asks, first-reply latency, who solved: us / school / none; no names or text).

## The loop (automation)

`scripts/support/loop.mjs` runs steps 1, 2 (triage), 4 and 6 unattended as six `support:*` jobs (ingest, sla, promote, digest, ledger, bench). It is a dry run until `engine.json → jobs.$support.live` is true, never sends (`loop.mjs send <case>` only prints the steps and marks the case send-requested), and posts nothing to GitHub that fails the scrub gate. A case waiting at stage `send` is yours: read its draft, then step 5. `loop.mjs status` lists cases; `pin` fixes a stage to a lane. The trial (the head of support runs a school from Kun; `jobs.$support.trial`, off until Abdout flips it) adds `loop.mjs pull | close | mark | kbdraft | scorecard` — each prints one JSON line; posting needs `$support.live` OR `$support.trial` and always passes the scrub gate. "Diagnose with agent" in the app starts this skill with: `school-support alabidae case <caseId>: read the case, diagnose read-only, draft the reply. Never send, never write prod.` Docs: `content/docs/support.mdx` (the department) and `content/docs/support-loop.mdx` (the machinery).

## Ledger (databayt/kun#214)

One issue per case, keyed `support-<caseid>`, `--dept support` (`--type ops`, `bug` when the cause is a product fault),
`--rate 1`, `--for <the support person's kun login>`. The loop files it with those labels (`loop.mjs`); a case worked by
hand opens it the same way through `scripts/issues/ensure.mjs` (idempotent by key). The evidence goes on it as comments:
the diagnosis (scrubbed), the reply draft path, the KB entry id, the backup path of any prod write, the first-reply time.
No names, phones, PINs or message text: the scrub gate applies to every comment. Closing is the lead's accept loop.

## Write back

Append one dated line per outcome to the school's memory (`project_<school>_onboarding.md`): what changed, ids, backup file, what is still open. No PINs. Then snapshot memory (local git, never pushed): `git -C ~/.claude/projects/-Users-abdout-kun/memory add -A && git -C ~/.claude/projects/-Users-abdout-kun/memory commit -qm "<what you learned>"`.
