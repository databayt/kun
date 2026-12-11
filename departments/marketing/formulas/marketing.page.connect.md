---
{
  "id": "marketing.page.connect",
  "label": {
    "en": "Connect a Facebook Page",
    "ar": "اربط صفحة فيسبوك"
  },
  "icon": "Link",
  "when": {
    "intent": "connect a brand's Facebook Page to the publishing pipeline"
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
    "today": {
      "context": "today"
    }
  },
  "data": "own",
  "drive": 0.3,
  "weight": 2,
  "role": "start",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "connect a facebook page",
      "connect the facebook page",
      "add my brand page",
      "facebook token expired",
      "wire up facebook",
      "new brand page"
    ],
    "ar": [
      "اربط صفحة فيسبوك",
      "اربط الصفحة",
      "أضف صفحة العلامة",
      "انتهى توكن فيسبوك",
      "وصل فيسبوك",
      "صفحة علامة جديدة"
    ]
  },
  "next": ["marketing.brand.review"]
}
---

## Task
Connect the Facebook Page of brand {{brand}} to the publishing pipeline, or repair the connection if it is broken.

## Context
- Brand: {{brand}}; today: {{today}}
- This is connection work, not content.

## References
- Follow the facebook skill: the Page, the token and the permissions.

## Constraints
- Use the facebook skill and stop at its gates. Where a person must sign in or approve a dialog, stop and say exactly what to do.
- Never print a token or a key; they stay in the Keychain.
- Post nothing to test the connection unless the owner says yes.

## Deliverable
- The state of the connection: connected, expired or missing a permission, and the date the token runs out.
- What the owner must do next, if anything.

Done when: the connection of {{brand}} is reported as connected, expired or missing a permission, with the date its token runs out, and the owner's next step is named if there is one.
