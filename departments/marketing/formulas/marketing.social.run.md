---
{
  "id": "marketing.social.run",
  "label": {
    "en": "A post, start to finish",
    "ar": "منشور من البداية للنهاية"
  },
  "icon": "Workflow",
  "when": {
    "intent": "take one post the whole way to the approval gate"
  },
  "route": "do",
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
    "channel": {
      "choice": [
        "Facebook",
        "Instagram",
        "LinkedIn",
        "TikTok",
        "WhatsApp"
      ],
      "default": "Facebook"
    },
    "topic": {
      "ask": "the topic of the post, in one line"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    }
  },
  "data": "own",
  "drive": 0.8,
  "weight": 3,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "a post start to finish",
      "social post",
      "run a social post",
      "post about the topic from start to finish",
      "full social post",
      "social automation"
    ],
    "ar": [
      "منشور من البداية للنهاية",
      "منشور تواصل",
      "شغل منشور تواصل",
      "منشور كامل",
      "انشر عن موضوع",
      "أتمتة المنشور"
    ]
  }
}
---

## Task
Take one post for brand {{brand}} on {{channel}} about "{{topic}}" through the social steps: slot, copy, media, then the approval gate.

## Context
- Brand: {{brand}}; channel: {{channel}}; repo: {{repo}}; today: {{today}}
- Arabic first, English mirrored.

## References
- Follow the social skill, which chains the calendar, draft, media and approve steps.
- If the topic is a feature, read its code and docs in {{repo}} and keep the file names.

## Constraints
- Use the social skill and stop at its approval gate. Nothing is published before a recorded human yes, and delivery goes through the publish skill only.
- Claims only from what the product does. No real names, faces or data of students or parents. No invented number, price or date.

## Deliverable
- The draft with its media in the review queue, marked DRAFT: not approved.
- The slot you chose and why, and the question to the owner: approve, change or drop?
