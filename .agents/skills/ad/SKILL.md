---
name: ad
description: Boost a published video post as a paid ad, switch it on and off, read what it spent
when_to_use: "Use when a post should be promoted with money, or an ad's state, budget or numbers are the question — boost, pause, resume, cap, remove, how much it spent and reached. Paid distribution only: never writes copy (/draft), publishes organically (/publish) or judges organic reach (/measure). Triggers on: ad, ads, boost, promote this post, paid post, ad budget, switch off the ad, how is the ad doing, إعلان, إعلان ممول, ترويج, موّل المنشور."
argument-hint: "list | posts | add <variantId> --usd N --days N | on|off|remove <id> | budget <id> --usd N --days N"
lane: mechanical
context: fork
model: haiku
effort: low
---

# Ad — a boost of a post that already exists

An ad here is **a boost of an existing video post**: the post is published first, then given a
budget and a length. There is no button and no creative of its own; the ad is the post. One ad
per post, planned until someone switches it on.

Arguments: $ARGUMENTS — a command and its ids. kun owns the state, so an ad made here shows up
in the Kun app's **Ads** tab and as the **AD** marker on the post in the queue.

## Commands (`scripts/ad.mjs`, `pnpm ad …`)

```bash
node scripts/ad.mjs posts [--brand balqalam]          # posts that can be boosted, variant id, existing ad
node scripts/ad.mjs add <variantId> --usd 6 --days 3  # create the ad (planned, not spending)
node scripts/ad.mjs on <id>                           # switch it on
node scripts/ad.mjs off <id>                          # pause it
node scripts/ad.mjs budget <id> --usd 10 --days 5     # change budget and length
node scripts/ad.mjs remove <id> [--yes]               # delete it (asks y/N)
node scripts/ad.mjs list [--brand balqalam]           # state, $spent/$budget, days, reach, plays, end
node scripts/ad.mjs numbers                           # the same, numbers only
```

Every command takes `--json`. Bounds are checked before the call: whole dollars, days 1-30,
at least $1 a day, at most $50 an ad. kun's own refusal sentence is printed as it comes; exit
codes: 0 ok · 1 refused · 2 bad usage · 3 no token · 4 route not found. Token: `KUN_MACHINE_TOKEN`
or the keychain; `KUN_API` overrides the base URL.

## Steps

1. `posts` — pick a published, eligible video post; note its variant id.
2. Say the plan back in one line (brand, post, dollars, days, country) before `add`.
3. `add`, then `on` only when Abdout has said yes to spending.
4. Read back with `list`; `off` the moment something looks wrong.

## Deeper work — the Meta ads MCP

For audiences, placements and breakdowns the CLI does not carry, use the `meta-ads` MCP server
(`https://mcp.facebook.com/ads`) against the ad account `act_1061546010306478` (Balqalam Ads,
USD). Reads freely; every write spends money, so it follows the same hard lines below.

## Hard lines

- **Sudan is refused by Meta (#2641). Never work around it** — no proxy country, no relabelled
  audience. The current target is Saudi Arabia.
- **Nothing above $50 per ad without Abdout.** The CLI refuses it; do not split an ad to dodge it.
- **Never type card details.** Payment lives on the account; a person adds or changes the card.
- **Mkan's WhatsApp number is never used for Balqalam ads.** Each brand's ad talks to its own line.
- Nothing is switched on without a yes; a failed ad stays visible with its error.

## Numbers

Spend, reach and plays land in the app's Ads tab and are read back with `/measure` beside the
organic numbers; report them side by side, never merged.

## Exit gate

The ad's id and state, its budget and days as kun stores them, and (once on) spent and reach
from `list`. A refusal is reported with kun's sentence, not retried with different numbers.
