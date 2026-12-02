---
name: proposal
description: Write a school proposal from the approved price, ready for the /contract papers
when_to_use: "Use when a school needs a written proposal — its challenge, the solution, the approved price and instalments, the trial-to-go-live timeline — drafted for the owner before the signed contract. Not the price itself (/pricing) or the signed paper (marketing /contract). Triggers on: proposal, draft the offer, client proposal, send them a proposal, اكتب عرضا, عرض لمدرسة."
argument-hint: <crm record id> <students> [market]
lane: judge
effort: high
---

# Proposal — one school, drafted for the owner

Arguments: $ARGUMENTS (the CRM record id, the student count, optional market; default `sa`)

1. Fill the proposal formula; it carries the price, the minimum and the 4 × 25% schedule:
   ```bash
   node ~/kun/.claude/scripts/station.mjs fill sales.proposal.write --dept sales \
     --set record_id=<id> --set students=<n> --set market=<m> --json
   ```
   Ask for anything in `missing`, then hand the filled prompt to the `sales` agent.
2. The school's challenge comes only from its CRM record or its own words; read it through the
   `lead` / `funnel` agent. Never copy contact details out of the CRM.
3. Arabic first, English mirrored. The school sees the brand **Balqalam**, not Hogwarts.
4. When the school says yes, the signed paper is the marketing `/contract` studio
   (databayt.org/contract) — Databayt LTD, TIN 157332933, signer "Osman Ali, Managing Director".

Output: the proposal in Markdown + the two-line carrying message marked **DRAFT: not sent** + the
CRM note logged as drafted. It goes out only after the owner's explicit yes.
