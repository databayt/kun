# Private departments are open to every agent

**ID**: D-20261223-private-departments-open
**Date**: 2026-12-23
**Decided by**: founder (Abdout)
**Type**: 2 (one switch turns it back)
**Status**: open since 23 Dec 2026, after a rehearsal in the real app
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

- Publishing, payments and releases still need a person's yes.
- **The switch answers who may read, never where a record may be written.** The first version (open for some minutes on 23 Dec 2026)
  mixed the two and was closed; no issue was filed from private work in that time. A chat with a client record still files no
  public issue, a long run of a private department still files in the private repo, and a meeting transcript is still not saved.
- **Public GitHub issues are narrower than the decision**, because an issue is copied within minutes and holds other people's
  details: phone numbers and private emails are masked, and a plan's sales or support step shows neither the person's words nor its answer.
- **Keys and passwords** are cut out of private work before another agent, a chat site or a free model reads it. The person's own Claude gets the words as they are.
- **Not covered:** a person's name in the plan of another department. No rule finds a name, so it is not masked.

## Where it lives

- kun `.claude/scripts/lib/data-policy.mjs`; the Kun app `src/components/pack/policy.rs` (databayt/machine#323), from the first release after 0.3.25.
