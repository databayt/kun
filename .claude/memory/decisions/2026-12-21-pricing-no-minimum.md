# Pricing: no minimum charge, 24 SAR per student from the first student

**ID**: D-20261221-pricing-no-minimum
**Date**: 2026-12-21
**Decided by**: founder (Abdout)
**Type**: 1 (public price)
**Status**: executing
**Amends**: D-20261129-pricing-minimum-quarters (its point 1, the 6,000 SAR yearly minimum, is gone; its four instalments stay)
**Reviewed-by**: 2027-01-31
**Tags**: #pricing #hogwarts #revenue

## Decision

1. **24 SAR per student a year, from the first student.** A school of 1 pays 24 SAR, 48 pay 1,152, 250 pay 6,000.
2. The other currencies follow the same rule: 6.40 USD in Sudan, Egypt and Rwanda, 24 AED in the UAE.
3. **Unchanged:** the free first month, four equal instalments of 25% at four month-ends in a row, no VAT added, fair use of live classes, a dedicated contract above 1,000 students.

## Why

Abdout: "remove min charge from pricing … it is to be 24 per students even if 1 student."

## Open

- **Contracts already written under the minimum are not changed by this record.** Al-Ibda's is one. The founder decides.
- The economics move: no school brings a fixed amount any more, so cover for our costs is counted in students
  (about 940 at 24 SAR for 500 USD a month), not in schools.

## Where it lives

- hogwarts `src/components/saas-marketing/pricing/rates.ts` (the one source), the site text, the docs, the chat agent and the emails (databayt/hogwarts#663).
- kun: the quote and proposal formulas, the sales funnel, the price tool (databayt/kun#561).
- marketing: the contract, the invoice and the brochure.

## Premortem

Small schools cost more to support than they pay: 48 students bring about 307 USD a year. Watch the support
minutes per school; a school that needs a person every week is the signal to review this.
