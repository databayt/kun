# Go-to-Market — Commission Strategy

> **Internal · Confidential.** Contains commission terms. Do **not** publish to the public docs site (`content/docs/`) or share with prospects. The prospect-facing material lives in [`docs/sales/`](./sales) and carries no commission figures.

> Last updated 2026-12-02. Terms: decision D-20261129-pricing-minimum-quarters (source: hogwarts `src/components/saas-marketing/pricing/rates.ts`).

> **Related:** social-media marketing build plan lives in [`docs/SOCIAL-AUTOMATION.md`](./SOCIAL-AUTOMATION.md) (channel-feasibility matrix, credential plan, phasing). Public social docs: `content/docs/social/`.

## Executive summary

Databayt is a 7-person team with a built, production-ready school platform (school-facing brand: **Balqalam / بالقلم**). **Client #1 is مدارس الإبداع أونلاين (Al-Ibda)** — an online school in Khartoum, 48 students, live since 2026-11-09, contract 1 Nov 2026 → 30 Jun 2027, 6,000 SAR = 4 × 1,500 (first instalment due 30 Nov). It is now the case study. King Fahad Schools was a dormant Apr–Oct pilot (14 students) and is back in discovery; it is no longer the proof of concept.

The offer: **1-month free trial → yearly contract at 24 SAR per student per year** (yearly minimum 6,000 SAR, covers up to 250 students). Commission-based sales run in parallel through a small bench of external salespeople with school relationships in **Sudan and Saudi Arabia**. Target: **5 signed schools** before we decide whether to build a salaried sales team.

**Status (2026-12-02):** one external rep, Nashwa (Egypt), is working at 30% with her agreement not yet signed; no commission is owed. Pipeline (funnel-gates 2026-11-20):

| CRM schools | Contacted | Warm | In trial | Paid | Reachable, never messaged |
| ----------- | --------- | ---- | -------- | ---- | ------------------------- |
| 3,902       | 20        | 3    | 2        | 0    | 362                       |

## Sales model — commission partnerships

We pay salespeople a percentage of the **first-year revenue** of each school they land.

| Rate | **30%** of the year-1 revenue we collect, for every school, from the first one (D-20261202-commission-30-flat) |
| ---- | -------------------------------------------------------------------------------------------------------------- |

> Until 2026-12-02 this read "50% for a salesperson's first 5 schools, 30% after". Nobody signed that. Ali offered Nashwa (Egypt, rep #1) 30% on 11-28 and Abdout confirmed it as the one rate.

### Scope — who counts

> **Commission applies only to schools landed by recruited external salespeople.**
> **King Fahad** and **Albayan** are **team-sourced (both Mutaz)** and are **outside the commission program** — no commission is owed on them. The program exists to motivate the new external bench, not to pay the founding team for relationships it already owns.

### How commission works

1. Salesperson sources the school and closes the deal.
2. School **signs a contract and makes its first payment**.
3. We pay the salesperson 30% of the **first-year revenue collected**, within **30 days** of collecting that payment.
4. If the school leaves before 12 months, commission is 30% of **revenue actually collected** (pro-rated, not the full year).
5. **First year only.** After 12 months — even if the school renews for years 2, 3, … — no further commission accrues on that school.
6. Each **new** deal the salesperson lands starts its own fresh 12-month commission window.

### Why this structure

- **Protects cash flow** — we only pay after the school pays us.
- **Rewards stickiness** — pro-rating on early churn means reps want schools that stay.
- **Fair both ways** — reps are paid well for the hard initial close; the company doesn't bleed margin on renewals it services itself.
- **Simple** — one rate a rep can repeat in a sentence; nothing to recalculate at the 6th school.

## Recruitment

### Target profile

Experienced education salespeople in **Sudan and Saudi Arabia** with **existing school relationships**, who understand school budget cycles and decision-makers, and are self-motivated by commission.

### Channels

LinkedIn outreach · local ed-tech and school networks · referrals from existing contacts.

### Sales kit (provide to each rep)

- Prospect one-pager — [`docs/sales/one-pager.ar.md`](./sales/one-pager.ar.md) (Arabic) / [`one-pager.en.md`](./sales/one-pager.en.md) (English)
- Commission agreement — [`docs/sales/commission-agreement.md`](./sales/commission-agreement.md)
- Demo access to the platform
- Talking points / pitch templates
- Al-Ibda case study — live since 2026-11-09, 48 students, first instalment 1,500 SAR (prospect-facing use needs the school's consent)

## Timeline

### Now (2026-12-02)

| Track      | State                                                                                  |
| ---------- | -------------------------------------------------------------------------------------- |
| Client #1  | Al-Ibda live (48 students); instalments 1,500 SAR × 4, first due 30 Nov                |
| Trials     | 2 schools in the 1-month trial; 3 warm                                                 |
| Pipeline   | 3,902 in CRM, 20 contacted, 0 paid; 362 reachable schools never messaged               |
| Salespeople| Nashwa (Egypt) at 30%, unsigned                                                   |
| King Fahad | Dormant Apr–Oct pilot (14 students); back in discovery                                 |

### Next moves

1. Convert the 2 trials to paid; first paid school beyond Al-Ibda is the next milestone.
2. Message the 362 reachable schools never contacted (lead lane, trial offer).
3. Write the Al-Ibda case study once the school consents.
4. Recruit 2–3 commission salespeople (Sudan / KSA) and arm them with the sales kit + demo access.
5. Track pipeline weekly against funnel-gates; screen deals with the quality filters below.

### Post-traction

Close the pipeline to **5 schools**, then decide: hire a salaried sales team or keep the commission bench.

## Payment terms

**School:**

| Term         | Value                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------- |
| Trial        | **1 month free** for every new school (the 3-month pilot / MENA-10 cohort ended 2026-11-08)     |
| Price        | **24 SAR per student per year** ($6.40), all-in, no VAT added                                   |
| Minimum      | **6,000 SAR per year**, covers up to 250 students; **+24 SAR** per student above 250            |
| Instalments  | **4 equal 25%**, due the last day of 4 consecutive months from the month billing starts         |
| Currency     | Sudan: price fixed in USD, paid in SDG at the day's rate via Bankak. Saudi: SAR bank            |

**Salesperson:** paid only after the school **signs and the first payment is collected**, within **30 days** of that collection; pro-rated to actual revenue if the school churns inside 12 months. All of this is written into the [commission agreement](./sales/commission-agreement.md) (definition of "landed", payment mechanics, dispute resolution).

## School quality filters

Screen every deal before closing:

- Is there **real budget** allocated?
- What's the **decision timeline**?
- Who are the **actual decision-makers**?
- What **pain point** are they solving?
- Genuinely committed, or just kicking tires?

**Red flags:** vague about budget · no clear timeline · too many approvals needed · doesn't understand their own problem.

## Competitive context

Most school-management SaaS bill **annually**, some with 1–3 month free trials. Databayt follows the same shape — 1-month free trial, then a yearly contract — with a flat per-student price and a low minimum, so the offer reads as familiar to school buyers, with our open-source / sharing-economy positioning as the differentiator.

## Success metrics (next 6 months)

- Al-Ibda collects all 4 instalments (6,000 SAR) and renews.
- The 2 trials convert; **5 paying schools** by mid-2027, then salaried-vs-commission decision.
- Commission cost: 30% of collected year-1 revenue, paid only after the school pays.
- Real trial feedback feeding product iterations.

## Next steps

1. ~~Commission agreement template~~ → [`docs/sales/commission-agreement.md`](./sales/commission-agreement.md) ✅ (needs legal review before use)
2. ~~One-pager pitch~~ → [`docs/sales/`](./sales) ✅
3. Identify 2–3 candidate salespeople in Sudan / KSA (one so far: Nashwa, Egypt, 2026-11-23).
4. Reach out with the offer.
5. Provide demo access + sales kit.
6. Track pipeline weekly.
7. Support reps' questions — but let them drive the hustle.

## Related

- Sprint Epic 12 (Sales & Pilots) — `content/docs/sprint.mdx`
- Enterprise motion (on-prem, annual licensing) — `content/docs/aldar.mdx`
- Value distribution model — `content/docs/share-economy.mdx`
