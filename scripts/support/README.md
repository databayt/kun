# scripts/support — school support desk tools

Generalised from the Al-Ibda runbook tools. One config per school in `schools/<school>.json`
(ids only: `schoolId`, `subdomain`, `loginPrefix`, `chats`, `replyChat`, `readOnlyChats`).
Runbook: `.claude/skills/school-support/SKILL.md`.

**This repo is public.** Nothing here contains a secret, a PIN, a phone number or message content.
Private state (voice transcripts, PINs, backups, reply drafts) lives under `~/.cache/support/<school>/`.

| Tool                                                                                   | What                                                                                                       |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `wa-read.sh <school> <chat> "<since>"`                                                 | Read a WhatsApp chat (local ChatStorage.sqlite, read-only), voice notes transcribed (ffmpeg + mlx_whisper) |
| `q.sh [-w] [-s school] -c "sql"`                                                       | psql on prod, read-only unless `-w`; school id as `:'school'`                                              |
| `issue-login.mjs <school> <teacherId> [apply]`                                         | First login for a teacher without one; refuses re-issues                                                   |
| `example-move-classes-1125.mjs <school> --from --to --sections [apply --expect N/M/K]` | Move a teacher's timetable rows; backup first, counts verified                                             |
| `kb.mjs <add\|list\|retire\|promoted>`                                                 | Wrapper over `~/hogwarts/scripts/support/kb.ts`                                                            |
| `ledger.mjs [school] [--since D] [--db]`                                               | Baseline: asks, first-reply latency, who solved them → `~/.claude/state/support-ledger.json`               |

Database URL: `SUPPORT_DATABASE_URL`, else Keychain item `cf-hogwarts-DATABASE_URL` — never a file, never printed.
`pg` and `bcryptjs` resolve from the hogwarts checkout (`HOGWARTS_DIR`, default `~/hogwarts`).
Writes need Abdout's literal word (`apply`); sends need `send`; production window after 21:00 Sat–Wed.
