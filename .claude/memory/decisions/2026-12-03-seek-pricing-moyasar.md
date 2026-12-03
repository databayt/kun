---
id: D-20261203-seek-pricing-moyasar
title: Seek charges 299 SAR per role, Starter 799, Growth 1,999 a month, through Moyasar
date: 2026-12-03
decided_by: founder
type: 2
status: approved
review_by: 2027-01-15
---

# Seek pricing and gateway

**Decision.** Abdout chose these on 2026-12-03, while planning databayt/seek#28:

- **One role:** 299 SAR. It buys one more open role for 30 days.
- **Starter:** 799 SAR a month.
- **Growth:** 1,999 SAR a month.

All prices exclude VAT. 15% VAT is added and shown at checkout, so one role costs 343.85 SAR in
total. Nothing renews by itself: a plan lasts 30 days, then returns to Free unless the employer
pays again.

**Gateway.** Moyasar takes mada, Apple Pay and cards, through its hosted invoice page. The
merchant is the client's Saudi entity, which holds the commercial registration and the VAT
number. Databayt builds and verifies in test mode; the client supplies the live keys.

**Why these numbers.** Sabbar charges 295, 545 or 695 SAR per post, before VAT. 299 SAR matches
Sabbar's entry price, and verified employers plus explained matching carry the difference.
Starter's 5 roles cost about 160 SAR each, and Growth's 25 about 80 each. A subscription
therefore beats paying per role from the third role on.

**Canon.** Monetizing Innovation: the price comes before the product. The 9 Dec pilot tests
willingness to pay with a real checkout, not a survey.

**Type 2 (reversible).** The prices live in `src/lib/billing/prices.ts`, so changing them is a
deploy, not a migration.

**Expected outcome.**

- Success: at least one pilot company pays for a role by 15 January 2027.
- Failure: no payment after three pilot companies have used Seek.
- P(success) = 0.5.

**Alternatives rejected.**

- Tap: it covers the wider GCC but needs more setup.
- Price per role only: it leaves no reason to commit.
- Include VAT in the 299: the market quotes prices before VAT.
