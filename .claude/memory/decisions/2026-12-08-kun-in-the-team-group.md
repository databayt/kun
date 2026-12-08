# Kun reads the team group and turns clear tasks into issues (it never posts)

**ID**: D-20261208-kun-in-the-team-group
**Date**: 2026-12-08
**Decided by**: founder (Abdout, on databayt/kun#300)
**Type**: 2 (reversible: turn off `jobs.$team.issues`)
**Status**: decided
**Reviewed-by**: 2026-12-22
**Tags**: #team #gabriel #issues

## Decision

**Amendment, 2026-12-08 (same day, founder, on databayt/kun#300): Kun never posts in the group, of any kind.** It reads and interprets only. People see their work in the Kun app and in GitHub issues. The tagged-answer rule below is withdrawn, and so is the posting of answers, follow-ups and plans. A tagged message that is not a task is a question: it is kept in a private file and shown to Abdout in the 18:00 digest under "Questions for you". The sending code was deleted from `team-loop.mjs`.

The original decision, kept for history:

- Kun reads the team's WhatsApp group every day.
- Kun answers by itself **only when someone tags it**, and only about tasks, the sprint, an issue, a document or what is being published. Prices, clients, contracts, people, promises, the daily follow-up and the weekly plan still wait for Abdout's "send".
- Kun posts from Abdout's account, and every message starts with «🧭 كن». There will be no second number.
- A message with a clear owner and deliverable becomes an issue in the current sprint by itself. A vague one waits for Abdout's yes. Anything about a client, money or a contract goes to the private repo.

This replaces "post nothing without send" (2026-11-08) for tagged answers, and "create issues only after send" (weekly, step 7.5) for clear tasks from the group. Everything else in those rules stays.

## Context

The team agrees on work in the group and loses it there. A finished month of marketing content waited two weeks because nobody owned publishing it.

## Expected outcome

- **Success looks like:** by 22 December every promise made in the group has an issue or an answer, and the December posts are going out.
- **Failure looks like:** wrong or noisy issues, or a reply that Abdout has to take back.
- **Probability of success:** 0.7
