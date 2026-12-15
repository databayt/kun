# A unit nobody measures is not green

**ID**: D-20261215-unmeasured-is-not-green
**Date**: 2026-12-15
**Decided by**: founder
**Type**: 2 (reversible)
**Status**: decided
**Reviewed-by**: 2027-01-15
**Tags**: #measurement #scorecard #rnd

## Decision

On the company scorecard (`.claude/scripts/scorecard.mjs`) a unit is green only when its own result number is measured and fresh, and nothing about it is red. A unit without that number is `unknown`. A green sub no longer makes its department green. Red is unchanged: a red or stale job, or a lower exam grade.

## Context

Measured on 2026-12-15: 42 units declare 84 numbers, 2 had a value, and 32 units were green. Green meant "its scheduled jobs run" or "it has an exam grade". Nobody could tell a healthy department from one that is not measured. Work is tracked in databayt/kun#477.

The same day the scorecard learned to read its sources. On that first run 17 of 84 numbers were measured, 5 were stale and 62 were unmeasured; 4 units were green, 12 red and 26 unknown.

Green still does not mean good. The cards hold no targets, so zero schools paying is a measured number and shows green. Targets are a later decision.

## Expected outcome

- **Success looks like**: by the review date at least 30 of the 84 numbers are measured, and no one reads an unknown unit as a healthy one.
- **Failure looks like**: the board stays mostly unknown and people stop opening it, or someone adds a reader that returns a number the card does not name, only to turn a unit green.
- **Probability of success**: 0.6
- **Reasoning**: the easy local sources are done. Most of the rest need a network read or a record nobody keeps today.

## Alternatives considered

1. **Keep the colours and add a coverage line**: nothing on the board changes, and 32 green units go on saying the wrong thing.

## Review (filled at reviewed-by date)

- **Actual outcome**: ...
- **Was the prediction right?** (yes/no/partially)
- **Was the decision right** (independent of outcome)? (yes/no)
- **Lesson**: ...
