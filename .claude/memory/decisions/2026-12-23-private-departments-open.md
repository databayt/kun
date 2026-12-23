# Private departments are open to every agent

**ID**: D-20261223-private-departments-open
**Date**: 2026-12-23
**Decided by**: founder (Abdout)
**Type**: 2 (one switch turns it back)
**Status**: executing
**Amends**: the rule that work of sales, support, tech, business and ceo runs only on the person's own Claude
**Reviewed-by**: 2027-01-31
**Tags**: #privacy #agents #machine

## Decision

1. Work of the private departments may go to any agent, web seat or free model, on every computer that has kun.
2. The switch is `departments/_shared/data-policy.json`. Any value other than `"open"`, or no file, brings the old rule back.

## Why

Abdout: "We don't have private information here. Everything is public and transparent." Asked how far, the answer was "Open everything", with
the note that school leads' phone numbers and parents' support cases can then reach outside chat sites and free models.

## What stays

- Keys and passwords are removed from every prompt.
- Publishing, payments and releases still need a person's yes.
- **Public GitHub issues are narrower than the decision**, because an issue is copied within minutes and holds other people's details: phone
  numbers and private emails are masked, a plan with a sales or support step never shows the person's own words, and the output of a
  `data:private` issue is still withheld. A name in another department's plan cannot be found by a rule and is not masked.

## Where it lives

- kun `.claude/scripts/lib/data-policy.mjs`; the Kun app `src/components/pack/policy.rs` (databayt/machine#323), from the first release after 0.3.25.
