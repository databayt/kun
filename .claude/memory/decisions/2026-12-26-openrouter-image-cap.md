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
