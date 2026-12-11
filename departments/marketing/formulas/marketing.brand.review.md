---
{
  "id": "marketing.brand.review",
  "label": {
    "en": "Channels wired, tokens expiring",
    "ar": "القنوات الموصولة والتوكنات"
  },
  "icon": "ClipboardList",
  "when": {
    "intent": "read the brand sub's two numbers: brands with every channel wired and tokens expiring in 30 days"
  },
  "route": "plan",
  "subs": ["brand"],
  "gate": null,
  "slots": {
    "today": {
      "context": "today"
    },
    "accounts_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/social/accounts.mdx"
    }
  },
  "data": "own",
  "drive": 0.5,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "due": {
    "weekdays": [5]
  },
  "triggers": {
    "en": [
      "brands with every platform connected",
      "which tokens expire soon",
      "are the brand pages connected",
      "brand channels status",
      "token expiry check"
    ],
    "ar": [
      "هل كل منصة موصولة",
      "أي التوكنات تنتهي قريبا",
      "هل صفحات العلامات موصولة",
      "حالة قنوات العلامات"
    ]
  },
  "next": [
    "marketing.page.connect",
    "marketing.brand.account"
  ]
}
---

## Task
State the brand sub's two numbers for {{today}}: how many brands have every channel wired, and how many Page tokens expire within 30 days, with a table of brand against channel and the one connection to fix first.

## Context
- Today: {{today}}. A channel counts as wired when its brand's Page answers a live read and its account exists in the account map; a token counts as expiring when its own `expires_at`, or the grant behind it (`data_access_expires_at`), falls within 30 days. `0` means permanent.
- Kun is the fifth brand; its Facebook Page is its only channel so far.

## References
- The live probe: the token canary route `GET /api/social/canary` (read only, bearer `CRON_SECRET`), run twice a day by `.github/workflows/social-canary.yml`; its latest run and the JSON it returns hold each brand's health and both expiry clocks.
- The channels a brand is meant to have: `productChannelWired` in `src/components/root/social/products.ts`. The account map: {{accounts_doc_url}}
- The facebook skill for any repair, and the account skill for any account that does not exist yet.

## Constraints
- Read only: connect nothing, renew nothing and post nothing, because a test post reaches a public page and a renewal needs a person to sign in.
- Never print a token or a key, because tokens stay in the Keychain; show only the brand, the channel and the dates.
- Report a channel the probe cannot see as "not probed", not as wired, because a silent channel is the failure this check exists to catch.

## Deliverable
- Two lines: brands with every channel wired (of the brands in the map) and tokens expiring in 30 days, each with the previous value.
- A table: brand, channel, wired or not, token expiry date.
- The one repair to do first, named by its formula (`marketing.page.connect` or `marketing.brand.account`).

Done when: both numbers are stated with the date of the probe, every cell of the table is wired, not wired or not probed, and the first repair is named.
