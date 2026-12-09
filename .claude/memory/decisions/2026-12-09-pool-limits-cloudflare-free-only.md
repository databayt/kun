# The pool stays inside Cloudflare's free allowance; OpenRouter gets a one-time $10

**ID**: D-20261209-pool-limits-cloudflare-free-only
**Date**: 2026-12-09
**Decided by**: founder (Abdout)
**Type**: 2 (reversible; caps and a credit)
**Status**: decided
**Reviewed-by**: 2026-12-23
**Tags**: #pool #economy #machine

## Decision

1. **Cloudflare Workers AI: free allowance only, $0.** Gateway caps (1.0M tokens a day pool, 50k support)
   plus a neuron backstop that switches the connection off at 9,000 neurons until 00:00 UTC.
2. **OpenRouter: Abdout pays a one-time $10 credit** to lift free models from 50 to 1,000 requests a day.
   The key keeps a $0 credit limit, so it still reaches `:free` models only.
3. **Free sign-ups through /behalf**, one account per provider. Results 2026-12-09: NVIDIA waits on a phone
   code (person), Groq refused both company Google accounts, Mistral has no free API plan (card), so off.

## Context

The account is on Workers Paid, so Cloudflare never refused past its 10k free neurons. Dead models at the
head of every class (Nous `hy4-flash:free` ended its free period) pushed traffic to it: ~959k neurons on
1 Dec, ~703k on 2 Dec, about **$25.34 over 30 days** at list price while `harvest.mjs` reported cost 0.
Most came from `seek:wave` at ~43k input tokens a turn.

## Expected outcome

Cloudflare under 10,000 neurons every day; classes still answer ≥99%; seek:wave turns ~3K tokens (lean mode).
Check after 48 h, and Abdout confirms the bill in Cloudflare → Billing → Billable Usage.

## Refs

databayt/kun#315 · databayt/machine#117 · commits 35de8b5, c2d4618, c602ba1
