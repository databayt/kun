---
name: team
description: The team WhatsApp group loop — read, follow up, answer tags
when_to_use: "Use when the team's WhatsApp group («المدرسة 2.0») must be read, followed up or answered. Triggers on: team group, المدرسة 2.0, read the group, what did the team say, follow up with the team, قروب الفريق, متابعة الفريق."
argument-hint: "[tick|digest|status|approve|send <nn>|pause|resume]"
allowed-tools: Bash(node *), Bash(gh *)
lane: build
effort: medium
---

# team — the loop over the team's WhatsApp group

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
  Intents answered automatically from templates over real data: my tasks, sprint status, an issue's status,
  find a document, publishing status, add a task, mark done. Everything else (prices, clients, contracts,
  people, promises, unclear) gets one fixed holding reply and an outbox draft for the owner.
- **digest** (18:00 Sudan time): a private markdown digest, one follow-up draft, a one-line count to the owner.

## The gates

- Tagged answers are automatic once `jobs.$team.reply` is true; everything else needs the owner's «send»
  (`send <nn> --yes`, an attended session only). Issue writes need `jobs.$team.issues`. Both start false.
- `pause` turns replies off by a state file; `resume` clears it.
- Replies: this group only, start with «🧭 كن», 900 characters at most, 20 a day, nothing older than
  6 hours, no retry after an uncertain send.

## Commands

`node .claude/scripts/team-loop.mjs tick [--dry-run] [--since YYYY-MM-DD]` · `digest [--dry-run]` ·
`status` · `approve <key|all>` · `send <nn> --yes` · `pause` · `resume`.
`--dry-run` calls the model but writes nothing: no cursor, sprint, GitHub or WhatsApp.

## Where the data lives, and what never goes in git

`~/.claude/state/team/` (`TEAM_STATE_DIR` overrides): `loop.json`, `promises.jsonl`, `decisions.jsonl`,
`pending.json`, `replies.jsonl`, `events.jsonl`, `outbox/`, `digest-*.md`, `config.json`, and
`private-words.json` (school and client names, kept out of the repo; `team/private-words.mjs` refreshes it from
the CRM at each digest, hand-added names go in `private-words.extra.json`). Without it no public issue is written.
A private task goes straight to the private repo and never into `departments/sprint.json`, which is public. Chat text, names, numbers and
secrets never go in git, in a public issue, or in a notification. kun is public.

The weekly skill's steps 7.5 and 9 point here.
