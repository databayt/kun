---
name: school-support
description: School technical support from WhatsApp — read the groups and voice notes, diagnose on prod, draft the reply, record the answer in the knowledge base, log it in the ledger
when_to_use: "Use for the NEW support pipeline — the head-of-support trial, the support loop, a case from the Kun app, the ledger or scorecard, or a school other than Al-Ibda (config: scripts/support/schools/<school>.json). Real Al-Ibda replies today are alabidae-support. Triggers on: school support, support desk, دعم المدرسة, support trial, support loop, support scorecard, support ledger."
argument-hint: <school> [chat|case]
lane: work
effort: medium
---

# School support: pick a playbook, run its commands

`$ARGUMENTS` = the school (default `alabidae`; config `scripts/support/schools/<school>.json`) and optionally a case.
Paths are relative to the kun repo. It is PUBLIC: never put message text, names, phones, PINs or credentialed URLs in it.
Scripts check and fix; a playbook says which script and which words. Do not write SQL. Do not write long replies.

## The loop (5 steps)

1. **Read** the case. Names are already tags such as `[STUDENT_1]`; use the tags only, never the real name.
2. **Pick one playbook** from the table. No match → `unknown`.
3. **Check:** run the playbook's one `probe.mjs` command. It prints one JSON line with a `finding` word.
4. **Read the result** in the playbook (`finding` → action). If a fix is named, run its `fix.mjs` command as a DRY RUN and show it: the counts and the `hash`.
5. **Reply:** the playbook's `## Reply` text with the tags filled in, saved as a draft. A person taps Send (and Apply).

Automatic replies are PLANNED and OFF. Until a person turns them on, nothing is sent and nothing is applied by you.

## Playbooks (`.claude/skills/school-support/playbooks/<id>.md`)

| id                        | Say it when                               | probe             | fix                       |
| ------------------------- | ----------------------------------------- | ----------------- | ------------------------- |
| `empty-timetable`         | a student has no classes shown            | student-placement | place-student             |
| `sign-in`                 | cannot sign in, PIN or code does not work | sign-in           | first-login (teachers)    |
| `two-grades-one-room`     | two sections in one live room             | shared-rooms      | none                      |
| `not-recorded`            | «لم تُسجَّل هذه الحصة»                       | class-session     | none                      |
| `teacher-new-or-replaced` | a new teacher, or one replacing another   | teacher-classes   | first-login, move-classes |
| `make-admin`              | make a teacher an admin                   | teacher-classes   | set-role                  |
| `mic-camera`              | microphone or camera blocked or red       | device            | none (auto)               |
| `install-app`             | the app link, install warnings            | device            | none (auto)               |
| `unknown`                 | anything else                             | none              | none                      |

`probe.mjs <school> <probe> --case <caseId> --who "[TAG]"` is read-only. `fix.mjs <school> <verb> --case <caseId> … [apply --expect <hash>]` is a dry run until a person says `apply`.
Detail of both: `scripts/support/README.md`. Tags come from `~/.cache/support/<school>/masks/<caseId>.json` (this Mac only).

## Hard rules (never bend)

1. **Read freely; change production and send replies only on a person's yes.** `apply` and `send` are theirs. You draft.
2. **One reply chat.** Replies go ONLY to the school's `replyChat` (alabidae: chat 6, «مدرسة الابداع»). Every chat in `readOnlyChats` is read-only. No DMs, ever.
3. **Production window.** No deploys, restarts or writes during the school day: before 21:00 school time on Sat–Wed. `fix.mjs` refuses; do not work around it. Run `date` before saying what time it is (CAT, UTC+2).
4. **Never re-issue a PIN that works.** `sign-in` shows `works-recently` / `signed-in-before` → do not. Never print a PIN; it lives in `~/.cache/support/<school>/pins/`.
5. **Backup, one transaction, exact counts:** `fix.mjs apply` does all three. Backups: `~/.cache/support/<school>/backups/`.
6. **Unsure or `unknown` → stop and ask.** Ask for the exact error text or a screenshot; hand to a person. Never guess a fix.
7. Database URL: never printed, never in a file (`SUPPORT_DATABASE_URL(_RO)` or Keychain `cf-hogwarts-DATABASE_URL(_RO)`).

## Which skill

`school-support` = the new pipeline: playbooks, scripts, the Kun app desk, other schools. `alabidae-support` = today's real Al-Ibda replies (WhatsApp read and send by hand) and the fallback until the app has proven itself.
Reading and sending by hand, the knowledge base and the loop jobs: `scripts/support/README.md`, `wa-read.sh`, `kb.mjs`, `loop.mjs`; docs `content/docs/support.mdx` and `support-loop.mdx`.

## Ledger and write-back

- One issue per case, key `support-<caseid>`, via `scripts/issues/ensure.mjs --dept support --type ops --rate 1` (the loop does it). Comments: the probe finding, the draft path, the backup file name, the first-reply time. No names, phones, PINs or message text.
- A solved case becomes help text: `kb.mjs add …` (scrubbed), and the guide in `~/hogwarts/content/docs-ar/support/` + `node scripts/build-support-index.mjs`.
- Append one dated line to the school's memory (`project_<school>_onboarding.md`): what changed, backup name, what is open. No PINs. Then snapshot memory (local git, never pushed).
