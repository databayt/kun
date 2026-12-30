---
id: D-20261230-sajiyah-chat-claude
title: Sajiyah's site chat runs on Claude, hard cap 10 USD a month
date: 2026-12-30
decided_by: founder
type: 2
status: approved
review_by: 2027-01-13
---

# Sajiyah chat on Claude (hard cap)

**Decision.** Approved by Abdout on 2026-12-30 ("yes", to 10 USD a month), databayt/sajiyah#254. The chat on
Sajiyah's public pages and the parent's own is answered by Claude (`claude-sonnet-5-6`, low effort).

**Billing guard.**

- Paid from the plan's included API credits, never from bought credit.
- Its own key, used by no other product.
- The key's own Console workspace, `sajiyah-chatbot`, has a 10 USD monthly limit as well.
- `CHAT_CAP_USD=10` on the Worker: enforced in code under a lock before each call; one day may use a fifth.
- No key or no cap: no button, and the site works as before.
- The key does not open Sajiyah's other AI features (stories, documents, talk): they wait for `engine.cap`, which is not set.

**Canon.** The Lean Startup: a small capped spend, measured, then a decision on a bigger line.

**Expected outcome.** Success: visitors use it and the month stays under the cap. Failure: the cap is reached in the
first week, or almost nobody writes. P(success) = 0.6; there is no usage data yet, and the cap bounds the loss.

**Alternatives rejected.** Sharing Seek's key (one product could use up the other's limit); doing nothing (the chat is
built and stays dark).

**Open.** Whether the lawyer has read the chat section of the privacy page is not confirmed.

**Measured on the first day.** Live 2026-12-30. The first three replies cost about 0.009 USD each, so 10 USD is about 1,150 replies.
To switch it off: `wrangler secret delete CHAT_CAP_USD --name smar`.
