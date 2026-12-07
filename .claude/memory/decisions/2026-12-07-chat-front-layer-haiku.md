# The chat's front layer is company Haiku for the whole team, with the 2B local model as an optional download

**ID**: D-20261207-chat-front-layer-haiku
**Date**: 2026-12-07
**Decided by**: founder (Abdout, after the bake-off on kun#298)
**Type**: 2 (reversible: revoke the key in the Console or turn the setting off, and the chat goes back to the path it had)
**Status**: decided
**Reviewed-by**: 2027-01-07
**Tags**: #billing #machine #gabriel

## Decision

The first message in the Kun app is read by a small front layer (Jibril) after the code gate. It picks the department when the gate cannot, splits work, rewrites a loose prompt, or says it is not sure. It can run on:

- **Haiku** (`claude-haiku-5-5`), the default, available to every teammate with the Kun installation. One company key, kept on the Kun server and never on a laptop. It may read first messages, private ones included.
- **MiniCPM5-2B on the computer**, an optional download (1.6 GB).
- **Both**: the 2B first, Haiku for what the 2B is not sure about and for messages with several jobs.

Haiku is paid **only** from the Max plan's included API credits, with a cap of **$10 a month for the whole team**. Past the cap the chat uses the path it had before. Paid overage is never used and auto-reload stays off. With the three earlier lanes ($10, $15, $20) the ceiling is $55 of the $100.

The workers do not change: private work still runs only on Claude with the person's own sign-in. This decision lets the front layer read the text, not a hosted model do the work.

## Context

Results on our own cases (form mode; the 2B with a 400-token thinking budget):

| | MiniCPM5-2B | Haiku 5.5, low effort |
|---|---|---|
| Right department when it picks | 78/88 | 87/88 |
| Same, kept-aside cases | 18/19 | not run |
| Does not answer what it cannot know | 20/20 | 20/20 |
| Split reaches the right departments | 13/20, kept-aside 4/10 | 16/17 (stopped early) |

LFM3-1.7B and MiniCPM5-1B did not pass. Qwen4-35B was not tested on our cases.

## Expected outcome

- **Success looks like:** fewer Opus and Sonnet runs per first message, and spend under $10 a month. The estimate is $0.45 per 1,000 messages, so $10 covers about 22,000.
- **Failure looks like:** the cap is hit before month end, or people undo the department it picked.
- **Probability of success:** 0.8

## Actions

- Console: a workspace for the Kun front layer with a $10 monthly spend limit and its own key, never the plain `ANTHROPIC_API_KEY`.
- kun: a server route behind the machine token, with its own spend record and a limit per person.
- machine: one setting for the front layer (Haiku, this computer, both), and the 2B as an optional download.
