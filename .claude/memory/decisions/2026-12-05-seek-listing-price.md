---
id: D-20261205-seek-listing-price
title: Seek charges 199 SAR per opportunity listing; plans publish free
date: 2026-12-05
decided_by: founder
type: 2
status: approved
review_by: 2027-01-15
---

# Seek opportunity listing price

**Decision.** Abdout set this on 2026-12-05, after the provider listings of databayt/seek#54
(epic #47) shipped behind a flag:

- **One opportunity listing:** 199 SAR before VAT. 15% VAT (29.85) brings it to 228.85 SAR. It
  covers one scholarship, programme, internship, accelerator, competition, event or volunteering
  listing for 30 days. Nothing renews by itself.
- **Plans:** an organisation on an active Starter or Growth plan publishes listings without
  paying again, until the plan ends (at most 30 days per listing). No per-plan cap yet.
- **Candidates never pay** (unchanged from D-20261203-seek-pricing-moyasar).

**Where it lives.** `SEEK_LISTING_PRICE_SAR = "199"` in `vars` of `wrangler.jsonc` in
databayt/seek, so it ships with the code. Same gateway and merchant as the role prices:
Moyasar, the client's Saudi entity.

**Why this number.** Below one job role (299 SAR) because a listing reaches students and
graduates rather than an employer's hire, and programmes and NGOs pay from smaller budgets. A
single listing should not cost more than a month of Starter's per-role rate (~160 SAR) by much.

**Open.** Whether Starter and Growth get a listing cap. To take to the client at the 9 Dec review
together with the R4 amendment (approved apply policies).
