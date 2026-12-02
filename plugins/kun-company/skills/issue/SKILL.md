---
name: issue
description: Create a GitHub issue in the appropriate databayt repo
when_to_use: "Use when a task, bug, chore or follow-up should become a tracked, labelled GitHub issue in the right databayt repo, including turning Slack messages into issues — as distinct from /idea, which captures feature ideas with user stories. Triggers on: open/file an issue, create a GitHub issue in the right databayt repo."
argument-hint: <title> [description]
lane: build
effort: medium
---

Create a GitHub issue in the appropriate databayt repo.

Arguments: $ARGUMENTS (title and description, or just a topic to expand)

## Repos

| Repo                      | Use for                                                           |
| ------------------------- | ----------------------------------------------------------------- |
| **kun**                   | Engine config: agents, skills, MCP, hooks, rules, memory, scripts |
| **hogwarts**              | Education product: features, bugs, improvements                   |
| **souq**                  | E-commerce product                                                |
| **mkan**                  | Rental product                                                    |
| **shifa**                 | Medical product                                                   |
| **codebase**              | Shared patterns, components, templates                            |
| **shadcn**                | UI component library                                              |
| **ios-app / android-app** | Mobile apps (iOS / Android)                                       |
| **marketing**             | Landing pages, marketing site                                     |

## The ledger (databayt/kun#214)

GitHub issues are the ledger: work that never touched an issue did not happen. One taxonomy lives in
`.claude/issues.json`; **never write a bare `gh issue create`**. Every issue is born ready through
`scripts/issues/ensure.mjs`:

| Axis     | Labels                                                                       |
| -------- | ---------------------------------------------------------------------------- |
| Priority | `P0` drop everything · `P1` this week · `P2` this sprint · `P3` backlog       |
| Type     | `type:feature` `type:bug` `type:chore` `type:docs` `type:refactor` `type:ops` |
| Dept     | `dept:tech` `business` `sales` `marketing` `video` `image` `support` `rnd`    |
| Ledger   | `rate:<n>` (1, 2, 3, 5, 8) · `for:<kun login>` (who does the work)            |

`holder:`, `status:in-progress|review`, `accepted`, `accepted-by:`, `challenge` and `rated-late` belong to
machines and the accept loop: never set them here. Logins come from `departments/team.json`.

## Steps

1. Determine the correct repo from the topic
2. Pick priority, `--type`, `--dept`, `--rate` (default per type) and `--for <kun login>` (the person who will do it)
3. Select milestone if applicable (Phase 1/2/3 for kun; the current sprint `Sprint <yyyy>-W<ww>` for team tasks)
4. Write a clear title (imperative, <70 chars)
5. Write a structured body (piped on stdin):
   - **Context**: Why this matters
   - **Action**: What needs to be done (checklist)
   - **Verification**: How to confirm it's done (becomes `## Acceptance`)
6. Create it through ensure.mjs (idempotent by `--key`; add `--parent databayt/<repo>#<n>` for a follow-up):

```bash
node ~/kun/scripts/issues/ensure.mjs --repo <repo> --title "<title>" \
  --type <type> --dept <dept> --priority P<n> --rate <n> --for <kun login> \
  [--key <stable id>] [--parent databayt/<repo>#<n>] --body-file - --json <<'EOF'
<body>
EOF
```

7. Post to Slack `#dev` with the issue link
8. Report the issue URL

## Team task shape

When the issue is a task for a person on the team (a department's work, not an engine chore), use the
machine app's shape (`src/lib/machine/contract.ts`; full example in `.claude/skills/captain/SKILL.md`,
"Task shape"):

- ensure.mjs stamps `dept:` + `P0`..`P3` + `type:` + `rate:` + `for:` (it creates missing labels).
- Milestone = the current sprint, `Sprint <yyyy>-W<ww>` (`date +%G-W%V`), created if missing with the goal as description.
- Body: Goal, Acceptance checklist, Context links, then the last line
  `<!-- kun: repos=<repos>; items=<skill:x,agent:y from departments/<d>/pack.json>; after=<repo#n,#n> -->`
  (ensure.mjs adds `task=<key>` to an existing kun block).
- Never set `holder:` / `status:` labels and never close it for the person: machines manage those; the
  department lead's accept loop closes.
- Creating it still waits for Abdout's explicit "send" when the captain or weekly drafted it.

## Slack Integration

After creating an issue, post to Slack:

```bash
curl -s -X POST -H "Authorization: Bearer $SLACK_BOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"channel":"#dev","text":"New issue: repo#N — title"}' \
  https://slack.com/api/chat.postMessage
```

## From Slack

When asked to create issues from Slack messages:

1. Read recent messages from the specified channel using Slack API
2. Identify actionable items (bugs, feature requests, tasks)
3. For each item:
   - Determine repo from context
   - Create GitHub issue with original message as context
   - Reply in Slack thread with the issue link
4. Use `users:read` to identify who reported the issue

If creating issues across multiple repos, create them in parallel.
ensure.mjs creates any missing label in the target repo.
