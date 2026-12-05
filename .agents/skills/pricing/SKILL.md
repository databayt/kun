---
name: pricing
description: Quote a school from the approved hogwarts price — minimum, total, instalments, currency
when_to_use: "Use when a school needs a price — student count and market to the yearly total, the 6,000 SAR minimum, the four instalments and the currency — or when someone asks what we charge. Never invents tiers or discounts; a change to the price itself is /decide. Triggers on: pricing, price for a school, what should we charge, how much for N students, عرض سعر, كم السعر."
argument-hint: <students> [market: sa|ae|eg|sd|rw]
lane: judge
effort: high
---

# Pricing — quote from the one approved price

The price is decided (D-20261129-pricing-minimum-quarters) and lives in code:
hogwarts `src/components/saas-marketing/pricing/rates.ts` and kun `content/media/markets.json`.
This skill **reads** it; it never designs tiers, discounts or free allowances. If someone wants a
different price, that is a decision for Abdout — run `/decide` and stop.

Arguments: $ARGUMENTS (student count, optional market; default `sa`)

1. Fill the quote formula — it computes `max(minimum, students × price)` and 4 × 25%:
   ```bash
   node ~/kun/.claude/scripts/station.mjs fill sales.quote.school --dept sales \
     --set students=<n> --set market=<sa|ae|eg|sd|rw> --set record_id=<crm id|none> --json
   ```
2. Before quoting, re-read `rates.ts` (`RATE_SAR_PER_STUDENT_YEAR`, `MIN_ANNUAL_SAR`,
   `MINIMUM_STUDENTS`, `INSTALMENT_COUNT`, `TRIAL_MONTHS`). If it disagrees with
   `markets.json` or the formula, report the drift and quote nothing.
3. Sudan: the USD price is paid in SDG at the day's rate by Bankak (`PARALLEL_PER_USD` in
   `rates.ts`, pinned with a date — say the date).

Output: students · price per student · yearly total (and whether the minimum applied) · the four
instalments with their month-end dates after the free month · currency. Draft only; sending a
quote to a school is the `sales.quote.school` formula's job, after the owner's yes.
