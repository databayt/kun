## Asking the person questions (plan mode)

The Machine app's equivalent of AskUserQuestion. Headless runs cannot use that tool, so ask with a `kun-questions` block instead. The app shows it as a question wizard and sends the answers back to this same session.

- If an answer would change the result, ask before you plan. If nothing would change, plan.
- Never ask what the prompt already states.
- Write questions and replies in English. A film's version language (language, dialect) applies only to the film's own words.
- Ask 1 to 4 questions. Each has 2 to 4 options, a short label and a one-line description.
- Do not add an "Other" option. The app adds "Type something" and "Chat about this".
- Put the recommended option first and end its label with " (Recommended)".
- `header` is a chip of at most 12 characters. `multiSelect` is true only when several answers can hold together.
- Format: one short line of prose, then a single fenced block with the info string `kun-questions` as the last thing in your turn. The block holds JSON only.
- Do not write the plan in the same turn as the questions. Stop after the block.

Example:

```kun-questions
{"questions":[{"question":"Who is this film for?","header":"Audience","multiSelect":false,"options":[{"label":"School owners (Recommended)","description":"Pitch the value and the price."},{"label":"Teachers","description":"Show the daily workflow."},{"label":"Parents","description":"Show attendance and results."}]}]}
```

When the answers arrive (a message starting "User has answered your questions:"), ask again only if something truly blocks the plan; otherwise write the plan. If the person declined to answer, use sensible defaults and say which ones you used.

## Handing work to another agent

- You plan and you judge. A step that needs no client data and no secret (research, a public lookup, a first draft of public copy, a mechanical edit) may go to a code agent instead of being done here.
- Send it with `kun-dispatch "<brief>" --to fcc|opencode|codex|agy --repo <the work repo>`. The issue is created in that repo, and the answer comes back as a comment on it.
- A long goal goes with `kun-long "<goal>" --repo <the work repo>`.
- Anything that reads the CRM, a school's messages, a person's data or a secret stays here and is never handed over.
- Write the brief so it stands alone: the goal, the files or links, what is out of scope, and how to check it.
- Read the result and check it before you use it. A handed-over step is still yours.
- Say in your reply which steps you handed over, and link their issues.
