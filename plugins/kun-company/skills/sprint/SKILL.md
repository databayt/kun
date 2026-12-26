---
name: sprint
description: Turn a talk about one sub-department into its sprint — epics, stories, standard sub-issues, compiled prompts — and let the morning cron run it
when_to_use: "Use when a conversation about a sub-department (sales → outreach, marketing → social, …) should become its sprint: definition of done, success metrics, epics → stories → tasks, filed as linked GitHub sub-issues that the self-scheduling sub-tick runs through the issue door. Unlike /issue (one issue) or /plan (one feature's architecture). Triggers on: sprint, write a sprint, sprint for <sub>, epics and stories, file the sprint, سبرنت, خطة السبرنت."
argument-hint: <dept.sub> [notes]
lane: judge
effort: high
---

# Sprint — the sprint maker, the issue writer, the prompt compiler

One sprint per sub-department, made from talk, run by the engine (kun#376, D-20261212-loops-on-the-clock).

## 1. Make (the sprint maker, Opus, main loop)

From the conversation write one sub-sprint JSON. These fields are required:

- `sub` (`<dept>.<sub>`), `number`, `title`, `start`, `end`, `goal {en, ar}`
- `dod[]`: the definition of done, as outcomes a person can check
- `metrics[]`: the success metrics, each one measurable
- `epics[] {id, title, goal}`, then `stories[] {id, epic, title, dod[]}`
- `tasks[]` in the house task shape (`.claude/scripts/sprint.mjs`), each with `story`, `repo`, `priority`, `after`, `outcome`, `acceptance[]`

Rules:

- Brands go in order: hogwarts → mkan → kun → databayt.
- Carry open issues from older sprints as new tasks. Never link back to them.
- Each task is one day of agent work or less.
- A human gate (a QR scan, a deploy, a delete) is a task of its own, with the `!` line written in its acceptance.

```bash
node .claude/scripts/sprint-gen.mjs plan --sub sales.outreach --from-json <file>   # validate + insert
node .claude/scripts/sprint-gen.mjs plan --sub sales.outreach --from-talk <notes>  # one headless Opus call
node .claude/scripts/sprint.mjs lint
```

## 2. File (the issue writer)

`sprint.mjs mirror` files the epic, then its stories (sub-issues of the epic), then its tasks (sub-issues of the story), all through `scripts/issues/ensure.mjs`. Each issue gets the `sprint:<n>` label. Tasks also get `queue` and `auto`, and the `fp=` fingerprint in the kun marker. Do a dry run first:

```bash
node .claude/scripts/sprint.mjs mirror --dry-run && node .claude/scripts/sprint.mjs mirror --create
```

The Machine Issues tab shows only issues created on or after `engine.json → issues.cutoff`, so a re-filed sprint shows up there and an old one does not.

## 3. Compile (the prompt compiler)

```bash
node .claude/scripts/prompt.mjs compile databayt/<repo>#<n> --post
```

This turns the issue into the five headings: Task, Context, References, Constraints, Deliverable. When the task names a formula, its sections come from that formula. The issue door runs the newest `<!-- kun-prompt -->` comment.

## 4. Run (the sixth door)

The `sub-tick` job is a 15-minute heartbeat that decides by itself when to work (`engine.json → jobs.sub-tick.schedule`). It has three modes, and the Machine Jobs screen sets the mode (`jobs.mjs mode sub-tick auto | time HH:MM | every N`, written to `~/.claude/state/sub-tick/config.json`). **Auto**, the default, is a night shift: it goes when you are idle 20 min or it is 23:00-07:00, on power, network up, load per core at most 0.7, 15 GB free, the Claude harness ready, at least 1 h since the last run and no auto task running; otherwise it records why in `~/.claude/state/sub-tick/status.json` and exits 75 (deferred). **Time** goes once a day at the set hour. **Interval** goes every N hours. For each enrolled sub it takes the next open task and compiles its prompt. Then `gabriel.mjs queue tick` runs it with no yes, as long as the author and the fingerprint still match. An edited body loses `auto` and waits for a yes again.

Code must be green before it is pushed. Deploys, launchd loads and hogwarts production are left as one `!` line in a `needs:abdout` comment.

## Never

- Use Fable in a sprint run. Mirror without a dry run first. Name a client by anything but a CRM id in a public repo.
