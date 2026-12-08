---
name: team
description: The team WhatsApp group loop — read the group, file tasks, record questions. Never posts
when_to_use: "Use when the team's WhatsApp group («المدرسة 2.0») must be read or followed up. Triggers on: team group, المدرسة 2.0, read the group, what did the team say, follow up with the team, قروب الفريق, متابعة الفريق."
argument-hint: "[tick|digest|status|approve]"
allowed-tools: Bash(node *), Bash(gh *)
lane: build
effort: medium
---

# team — the loop over the team's WhatsApp group (read only)

One script, `.claude/scripts/team-loop.mjs`. It reads the group's new messages, lets a model with
no tools classify them to JSON, and does the rest itself: the model never acts, and a message in the
group can never run anything. Every field the model returns is checked in code.

## What it does

- **tick** (every 5 minutes, launchd `team-loop`): new messages only, no model call when there are none.
  Secrets, phones and emails are scrubbed before any text reaches a model.
- **Tasks**: a clear task (owner and deliverable) comments on a matching issue, or becomes a task in the
  current sprint and is mirrored by `sprint.mjs`. A vague one waits in `pending.json` for a yes
  (`approve <key|all>`). Clients, money, contracts, salaries and people matters go to the private repo.
  Public text passes `public-guard`. At most 8 new issues a day.
- **Done** in the group: a comment and `status:review`, only from the issue's `for:` person. Never closes.
- **Tags**: code decides what is a tag (starts with «كن» / «يا كن» / «@كن» / kun, or replies to a Kun message).
  A tagged clear task follows the task path, a tagged "done" follows the done path. Any other tagged message is
  a question: it is written once (by message id) to `questions.jsonl` with the time, the asker's login, the
  intent and the scrubbed text. Nobody is answered. Kun's own older messages start with «🧭» and are never read as tasks.
- **digest** (18:00 Sudan time): a private markdown digest and a one-line count to the owner. It lists new tasks,
  promises, late promises, done reports, decisions, pending tasks and "Questions for you".

## The gates

- Kun never writes to the group. It only reads and interprets. People see their work in the Kun app and in
  GitHub issues (the owner's decision, 2026-12-08, databayt/kun#300). There is no send command, no reply
  switch and no outbox.
- Issue writes need `jobs.$team.issues`, which starts false. Nothing is written until the owner flips it.

## Commands

`node .claude/scripts/team-loop.mjs tick [--dry-run] [--since YYYY-MM-DD]` · `digest [--dry-run]` ·
`status` · `approve <key|all>`.
`--dry-run` calls the model but writes nothing: no cursor, sprint, GitHub or question.

## Where the data lives, and what never goes in git

`~/.claude/state/team/` (`TEAM_STATE_DIR` overrides): `loop.json`, `promises.jsonl`, `decisions.jsonl`,
`pending.json`, `questions.jsonl`, `events.jsonl`, `digest-*.md`, `config.json`, and
`private-words.json` (school and client names, kept out of the repo; `team/private-words.mjs` refreshes it from
the CRM at each digest, hand-added names go in `private-words.extra.json`). Without it no public issue is written.
A private task goes straight to the private repo and never into `departments/sprint.json`, which is public. Chat text, names, numbers and
secrets never go in git, in a public issue, or in a notification. kun is public.

The weekly skill's steps 7.5 and 9 point here.
