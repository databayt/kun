# Pricing: 6,000 SAR yearly minimum, paid in four equal quarters

**Superseded in part** (2026-12-21): the 6,000 SAR yearly minimum is gone, see 2026-12-21-pricing-no-minimum.md. The four instalments stay.

**ID**: D-20261129-pricing-minimum-quarters
**Date**: 2026-11-29
**Decided by**: founder (Abdout)
**Type**: 1 (public price; it goes into the first signed contract, Al-Ibda)
**Status**: executing
**Amends**: D-20261117-pricing-proportional-sar (keeps 24 SAR/student, the 1-month trial, currency, fair use)
**Reviewed-by**: 2027-01-15
**Tags**: #pricing #hogwarts #revenue #drive #alibda

## Decision

1. **Minimum charge: 6,000 SAR a year**, which covers up to 250 students. A school with fewer than 250
   students still pays 6,000 SAR. Each student above 250 adds 24 SAR a year (300 = 7,200 SAR).
2. **Payment: 4 equal instalments of 25%, on the last day of 4 consecutive months** — the month billing
   starts (trial end, or contract start) and the three after it. The 50% + 4 × 12.5% schedule is retired.
   (Same day, second call: the first draft spread the three later quarters to the school-year end.)
3. **Al-Ibda (48 students):** 6,000 SAR a year = 4 × 1,500 SAR (was 1,152 SAR under D-20261117).
   Contract runs 1 Nov 2026 → 30 Jun 2027; due 30 Nov, 31 Dec 2026, 31 Jan, 28 Feb 2027.
4. **Contract redrafted** to a standard SaaS shape on the same day: grant of use, school obligations,
   72-hour breach notice, 90-day export, mutual 12-month liability cap (not fees or confidentiality),
   survival, no assignment, severability, Arabic text prevails. Still Rwandan law, Kigali courts.

## Why

Abdout: "we start charging from 6000 which is 250 … in case a school has less than this number, they still
going to pay the 6,000." The 24 SAR rate alone made the first schools tiny (Al-Ibda 1,152 SAR, King Fahad
336 SAR) against ~$2,700/month of full cost; a floor makes each school worth carrying. Quarters are easier
for a school to budget than a 50% opening cheque.

## Where it lives

- marketing `src/components/marketing/billing/` (contract + invoice studio, /contract), commits 713f9d8, adfbca7 —
  contract is now 2 A4 pages and names Databayt LTD, RDB company code / TIN 157332933.
- hogwarts pricing page (`saas-marketing/pricing/rates.ts` and friends), chatbot prompt + support index,
  docs `pricing.mdx` / `contract.mdx` and support pages, en + ar.

## Premortem

Small schools balk at 6,000 SAR and walk. Watch: any school lost on price alone goes to Abdout before a
discount is offered; offers are % off full price, approved by the CEO office (Temp group principle).
