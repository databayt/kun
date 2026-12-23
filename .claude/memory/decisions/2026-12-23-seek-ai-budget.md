---
id: D-20261223-seek-ai-budget
title: Seek's AI cap stays at 10 USD until the contract is signed, then 200 USD
date: 2026-12-23
decided_by: founder
type: 2
status: approved
review_by: 2027-01-07
---

# Seek AI budget

**Decision.** Approved by Abdout on 2026-12-23 with the Seek plan:

- `SEEK_CHAT_MONTHLY_CAP_USD` stays at 10 until the client signs, then rises to 200.
- One voice test of at most 15 USD is allowed before that (databayt/seek#79).
- Voice calls are metered in the same `ai_usage` ledger and stop at the same cap.

**Why.** Two-way voice costs far more than text: an 8-minute call is estimated at 0.12 to 0.51 USD
from list prices, against about 0.006 USD for a chat call in the ledger. The spread is only settled
by real calls.

**Canon.** Probe before committing (docs/PRINCIPLES.md): a small paid test comes before the budget.

**Expected outcome.** A measured cost per call by 30 December, replacing the estimate in the plan.

**Alternatives rejected.** Raising the cap before signature; building voice before the test; using a
personal chat subscription inside the product.
