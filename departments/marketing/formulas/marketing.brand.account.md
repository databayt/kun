---
{
  "id": "marketing.brand.account",
  "label": {
    "en": "Create or repair a brand account",
    "ar": "أنشئ أو أصلح حساب علامة"
  },
  "icon": "UserPlus",
  "when": {
    "intent": "create or repair one brand's account on one platform"
  },
  "route": "do",
  "subs": ["brand"],
  "gate": null,
  "slots": {
    "brand": {
      "choice": [
        "Balqalam",
        "Mkan",
        "Databayt"
      ],
      "default_by_repo": {
        "hogwarts": "Balqalam",
        "mkan": "Mkan",
        "kun": "Databayt"
      },
      "default": "Balqalam"
    },
    "platform": {
      "choice": [
        "Instagram",
        "LinkedIn",
        "TikTok",
        "X",
        "YouTube",
        "Snapchat",
        "WhatsApp Business"
      ],
      "default": "Instagram"
    },
    "today": {
      "context": "today"
    },
    "accounts_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/social/accounts.mdx"
    }
  },
  "data": "own",
  "drive": 0.3,
  "weight": 1,
  "role": "start",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "create a brand account",
      "set up the brand account",
      "open an account for the brand",
      "repair the brand account",
      "new account on instagram",
      "new account on tiktok"
    ],
    "ar": [
      "أنشئ حساب العلامة",
      "افتح حساباً للعلامة",
      "جهّز حساب العلامة",
      "أصلح حساب العلامة",
      "حساب جديد على إنستغرام",
      "حساب جديد على تيك توك"
    ]
  },
  "next": ["marketing.page.connect", "marketing.brand.review"]
}
---

## Task
Create the account of brand {{brand}} on {{platform}}, or repair it if it exists and is broken.

## Context
- Brand: {{brand}}; platform: {{platform}}; today: {{today}}
- The company signs in, not a person: the account's login is the brand's company email address.
- The account map and the rules: {{accounts_doc_url}}

## References
- Follow the brand kit (name, handle, voice, logo, cover) for the profile, and the naming rule in the accounts page.
- Use the facebook skill for a Facebook Page; for any other platform, work from the browser lane the engine allows.

## Constraints
- Sign in with the company email and turn on two-step login before anything else; keep every secret in the Keychain, never in a message, an issue or a file.
- At most one new account per platform per day. If the platform refuses, suspends or challenges the account, stop, record it and appeal; never open a second account to get around it.
- A CAPTCHA, a phone code or a selfie check goes to a person: stop and say exactly what they must do.
- Never create a fake person or a personal profile for the company.
- Record the handle in `content/docs/social/accounts.mdx`: handles only, never a password, key or recovery code.

## Deliverable
- The state of the account: created, repaired, or blocked, with the handle and the date.
- What a person must do next, if anything.

Done when: the account of {{brand}} on {{platform}} is created, repaired or recorded as blocked, its handle is in content/docs/social/accounts.mdx, and anything a person must do is named.
