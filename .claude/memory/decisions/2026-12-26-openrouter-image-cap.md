---
id: D-20261226-openrouter-image-cap
title: Team image generation through OpenRouter, hard cap 20 USD a month
date: 2026-12-26
decided_by: founder
type: 2
status: approved
review_by: 2027-01-26
---

# OpenRouter image cap

**Decision.** Approved by Abdout on 2026-12-26 ("approve $20 monthly cap, build it"), databayt/kun#613:

- One OpenRouter key, held only by the Hub. The Kun app asks the Hub; no key sits on a teammate's computer.
- Hard cap of 20 USD per UTC month for the whole team, the card fee included, kept in the database.
- A daily call limit per person. The key itself also gets a 20 USD monthly limit at OpenRouter.
- Private departments and messages that cite client records never go to it.

**Why.** `/image` drives a web page and runs only on macOS; 8 of the 9 machine profiles are Windows.
A scripted web account also risks closure.

**Canon.** Probe before committing (docs/PRINCIPLES.md): a small capped spend, reviewed after a month.

**Expected outcome.** At the review: a real cost per image from `usage.cost`, and at least one Windows
teammate has made a picture.

**Alternatives rejected.** A key per person (accounts and money for each); ChatGPT Plus (one seat,
hand use); higher caps before a month of data.

## Amendment, 2026-12-26: agents may use it, on GPT Image 2.6

Asked by the founder ("I can use it, or I can delegate to it"). Claude sessions and the agents they spawn may draw
through `scripts/picture.mjs`, which calls the Hub route. The same $20 month and 10 a day per person bound it (60 since 2026-12-27, below).
Unchanged: the Kun app's agent bus, packs, `media-run` and unattended loops cannot pick the paid lane.
The model is `openai/gpt-image-2.6-sunburst` (same token price as 2.5; one test picture $0.053).

## 2026-12-27 · The daily limit is 60 pictures per person

Abdout: "raise it", to draw a story's page pictures in one go. 10 a day became 60 for everyone on the team. The $20 month is unchanged and is what bounds the money.

## 2026-12-27 · The daily limit is 200 pictures per person

Abdout: "raise the daily picture limit and draw the rest now", for Sajiyah's avatar art. 60 a day became 200 for everyone on the team. The $20 month is unchanged and still bounds the money: at about $0.05 each it is reached near 400 pictures.

## 2026-12-28 · The month is 25 USD

Abdout: "raise the limit and draw the missing pages now", after December's 20 USD ran out with 14 page pictures of Sajiyah's
library stories undrawn. He named no figure; 25 was chosen as the smallest round step that finishes them (about 1.20 USD) and
leaves room for redraws. It holds for every month until he changes it. The daily 200 is unchanged.

## 2026-12-29 · The key's own limit follows: 25 USD

Abdout: "raise it". The raise of 2026-12-28 changed the Hub only; the key at OpenRouter kept its own 20 USD monthly limit and began to
refuse. It is 25 USD a month now, confirmed by OpenRouter. Raising the cap takes three things, and all three must agree: the Hub
(`IMAGE_CAP_MAX_USD`), the key's limit, and enough bought credit on the company account (hi@databayt.org). Credit is prepaid by
hand: 20 USD was bought, 0.86 is left, and OpenRouter refuses a picture before the balance reaches zero.
