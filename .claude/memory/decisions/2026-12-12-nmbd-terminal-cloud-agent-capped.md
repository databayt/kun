# nmbd dashboard terminal: a cloud Claude agent, hard-capped at $10/month

**ID**: D-20261212-nmbd-terminal-cloud-agent-capped
**Date**: 2026-12-12
**Decided by**: founder
**Type**: 2 (reversible)
**Status**: decided
**Reviewed-by**: 2026-12-26
**Tags**: #billing #nmbd #api-credits

## Decision

The nmbd dashboard's Terminal (the machine port, databayt/nmbd#28) is a Claude agent running on the server through the Anthropic API, not a local pty. It spends API credits, so it is hard-capped in code: `TERMINAL_MONTHLY_CAP_USD=10` (the month's `TerminalUsage.costUsd` sum is checked before every call, and `max_tokens` is clamped to the remaining budget), plus `TERMINAL_DAILY_TURNS=30` per member. It runs only when `TERMINAL_AGENT_ENABLED=1`. Only signed-in members who are in a secretariat (or are ADMIN/DEVELOPER) may use it. Its tools are read-only, over the movement's GitHub issues and the docs.

## Context

Billing is Claude Max $100/mo, subscription-only. Any API spend beyond the included credits needs `/decide` plus Abdout's approval. The existing capped lanes are the scrape readers ($10) and mkan /find ($15) (D-20261021). On 2026-12-12 Abdout chose "cloud agent terminal" over "opens the Kun app" or "leave it out", and set the cap at $10.

## Expected outcome

- **Success looks like**: members use the terminal on issue prompts handed off from the banner and the workflow cards. Spend stays ≤ $10 every month, and the ledger shows real use.
- **Failure looks like**: the cap is hit in the first days, so members find it dead most of the month. Or spend leaks past the cap through a path that skips the ledger.
- **Probability of success**: 0.7
- **Reasoning**: the cap is enforced before every call and recorded after it, and the per-member turn limit spreads the budget. The risk is in adoption, not overspend.

## Alternatives considered

1. **Terminal opens the Kun desktop app**: $0, but members on phones or without the app get nothing. Rejected by Abdout.
2. **Free open models**: no Claude quality on the movement's work. Possible later behind the same UI.
3. **Do nothing (hide Terminal)**: breaks the "exact machine nav" requirement.

## Action

- Owner: Claude Code (nmbd#28 build). Abdout sets `ANTHROPIC_API_KEY` and `TERMINAL_AGENT_ENABLED=1` as Worker secrets.
- Due: with the nmbd dashboard deploy
- Next checkpoint: 2026-12-26, read the `TerminalUsage` totals

## Review (filled at reviewed-by date)

- **Actual outcome**:
- **Was the prediction right?**
- **Was the decision right**?
- **Lesson**:
