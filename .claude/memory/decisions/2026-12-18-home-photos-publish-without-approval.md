# mkan home photos go live on automatic checks, without a person

**ID**: D-20261218-home-photos-publish-without-approval
**Date**: 2026-12-18
**Decided by**: founder
**Type**: 2 (reversible)
**Status**: decided
**Reviewed-by**: 2027-01-01
**Tags**: #mkan #image #publishing

## Decision

Photos, titles and descriptions made from a TikTok home's own video are written to the CRM and the mkan website by the line itself, from the first home. The Image department's rule that a person approves every set stays for everything else. Abdout chose "Automatic from the first home" over approving the first three homes or each home.

Two related choices on the same day: the free Mac engine now, and Nano Banana only by a route Google allows (Gemini is restricted on the company account since 2026-12-04); and photos first with the video below on the home's page, replacing the 2026-11-15 "video only" rule.

## Expected outcome

- **Success looks like**: homes held back by a broker's number on their photos become public with clean photos, and no photo shows something that was not filmed.
- **Failure looks like**: a tenant finds a room that does not match its photo, or a broker's number gets through.
- **Probability of success**: 0.7
- **Reasoning**: every pixel comes from the video, each photo is read again for text and compared with its frame, and a home with fewer than three good photos is left alone. The weak point is that the comparing is done by a model.

## Alternatives considered

1. **Approve the first three homes, then automatic**: one human look before the line runs alone. Recommended, not chosen.
2. **Approve each home**: safest, but about 1,100 taps.
3. **Do nothing**: about 280 homes stay hidden because of a number on their stills.

## Action

- Owner: Claude Code (databayt/mkan#170, databayt/kun#492)
- Undo: `pnpm tt:photos --remove=<code> --apply`, or `image.homes.undo` in the Kun app
- Next checkpoint: 2027-01-01, read `pnpm tt:photos --status` and twenty live homes by eye
