# Sales: one human yes per wave

**ID**: D-20261202-sales-wave-yes
**Date**: 2026-12-02
**Decided by**: founder (Abdout)
**Type**: 2 (reversible: turn autopilot off in departments/sales/pack.json and `tick` sends nothing)
**Status**: superseded by D-20261212-loops-on-the-clock
**Amends**: funnel agent rule 6 (a drafted touch never sends without a recorded human yes), now per wave
**Reviewed-by**: 2027-01-15
**Tags**: #sales #funnel #autopilot #drive

## Decision

The owner gives **one yes per wave**, covering its recipients and its exact message bodies. After it the loop sends
touches 1 and 2 on its own, inside the ramp caps. Any reply stops the clock and goes to a person. Touches 3 and
later are drafted for a person, never sent by the loop. Four touches with no reply move a school to DORMANT for
90 days. The first wave is the cold queue; warm schools are worked by people and tracked on Today, never messaged
by the loop. Variant verdicts pool across waves at 10 sends per arm; after three waves a pooled winner is promoted
to the standard templates.

## Why

Cash flow first. A yes per message made the owner the bottleneck of a funnel that has never converted; a yes per
wave keeps him the gate on who is contacted and what is said, and lets the clock run without him.

## Where it lives

`departments/sales/pack.json` (autopilot, ledger, constraints), `content/docs/sales-journey.mdx`, and in hogwarts
`scripts/funnel` (`next-wave.ts --propose/--approve`, `tick.ts`). Price terms: D-20261129.

## Premortem

A wrong or stale template reaches principals. Mitigation: the yes is bound to the body hash, so any edit voids it and
`tick` refuses to send; a test send precedes each wave. A number gets burned. Mitigation: ramp caps per day, and the
loop skips a lane that is down (WhatsApp transport is down until kun#236). Watch: reply-rate collapse or a
complaint after a wave; the lever is to stop the wave, not to raise volume.
