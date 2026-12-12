# Sales outreach and social run on the clock, with no per-item yes

**ID**: D-20261212-loops-on-the-clock
**Date**: 2026-12-12
**Decided by**: founder (Abdout)
**Type**: 2 (reversible: set `autopilot` off in departments/sales/pack.json or departments/marketing/pack.json, or pause the loop from its card in the Machine docs)
**Status**: executing
**Supersedes**: D-20261202-sales-wave-yes (one yes per wave), and the social rule "nothing is published before a recorded human yes"
**Reviewed-by**: 2027-01-15
**Tags**: #sales #marketing #social #autopilot #drive

## Decision

There are no more numbered waves. Outreach (sales → outreach) and posting (marketing → social) are continuous loops
with a stock floor: every send pulls one substitute in (a newly scraped school, a readied post). Every 10 sends the
loop pauses, digests what the last 10 taught, and bumps its funnel or post template version (v1, v2, …). Sends need
no human yes. Instead they must pass: the daily cap, quiet hours (09–20 Khartoum for schools), jitter, the stop list,
the funnel template version, and for posts, the craft gate plus media-qa. mkan broker care and broker consent still apply.
A person still takes: price exceptions, discounts, contracts, anger, and any reply past the funnel's scripted stages.

Issues filed by the sprint maker and labelled `auto` run through the issue door with no `yes`, as long as the body
fingerprint still matches. Code must be green before it is pushed. Deploys, launchd loads and hogwarts production are
left for Abdout as one `!` line.

## Why

Cash flow first. Zero openers had reached a school since August, because every lane stalled at a human press. The
yes per wave still made the owner the bottleneck. The caps carry the risk now, and the digest every 10 makes the loop
learn.

## Premortem

What breaks: a bad template version is sent 10 times before the digest catches it (bounded by the cap), the WhatsApp
number is banned for volume (warm-up caps, kun#236), or an auto post goes out with wrong Arabic shaping (media-qa
gate). The safety nets are a pause switch on every card and a digest that can roll back to vN-1.

## Where it lives

Plan `~/.claude/plans/read-machine-repository-read-velvet-gray-of-a002071b-8768-4288-94dc-bff7424f8f0f.md`. Tracked in
kun#376 and machine#175, and in the sales and social sub-department sprints filed from them.
