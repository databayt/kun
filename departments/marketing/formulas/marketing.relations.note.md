---
{
  "id": "marketing.relations.note",
  "label": {
    "en": "Press or partner note",
    "ar": "بيان صحفي أو إعلان شراكة"
  },
  "icon": "Megaphone",
  "when": {
    "intent": "write a press or partner announcement"
  },
  "route": "do",
  "subs": ["campaigns"],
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
    },
    "topic": {
      "ask": "what the announcement is about (a partner, a milestone, a launch), in a few words"
    },
    "audience": {
      "choice": [
        "press",
        "partners",
        "community"
      ],
      "default": "press"
    },
    "social_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/social/index.mdx"
    }
  },
  "data": "own",
  "drive": 0.4,
  "weight": 1,
  "role": "start",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "press release",
      "partner announcement",
      "write a press note",
      "announce the partnership",
      "community announcement",
      "tell the press about"
    ],
    "ar": [
      "بيان صحفي",
      "إعلان شراكة",
      "اكتب بياناً صحفياً",
      "أعلن عن الشراكة",
      "إعلان للمجتمع",
      "أخبر الصحافة عن"
    ]
  },
  "next": ["marketing.draft.approve"]
}
---

## Task
Write a {{audience}} announcement for brand {{brand}} about: {{topic}}.

## Context
- Brand: {{brand}}; audience: {{audience}}; today: {{today}}
- The social system: {{social_doc_url}}

## References
- Follow the draft skill for the copy, and the approve skill for the gate.

## Constraints
- Arabic first, English mirrored: the English is a sibling, not a literal translation.
- It goes through the approve queue before it reaches anyone; deliver nothing yourself and message no one.
- Name a partner, a school or a person only with their approved wording; never invent a number, a date or a quote.
- No real names, faces or data of students or parents.

## Deliverable
- The Arabic note and the English note, staged in the approve queue.
- A one-line question to the owner: approve, change or drop.

Done when: the Arabic note and the English note are staged in the approve queue, and nothing has been sent to anyone.
Stops at: the owner's yes in the approve queue.
