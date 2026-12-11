---
{
  "id": "marketing.feature.post",
  "label": {
    "en": "Post about a feature",
    "ar": "منشور عن ميزة"
  },
  "icon": "Sparkles",
  "when": {
    "intent": "write a post about one product feature"
  },
  "route": "do",
  "subs": ["content"],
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
      "ask": "the feature to post about, in a few words"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "channel": {
      "choice": [
        "Facebook",
        "Instagram",
        "LinkedIn",
        "TikTok",
        "WhatsApp",
        "X",
        "Snapchat"
      ],
      "default": "Facebook"
    },
    "lane_kind": {
      "choice": [
        "feature-post"
      ],
      "default": "feature-post"
    },
    "recipe": {
      "lane": "recipe",
      "of": "lane_kind",
      "default": "No lane recipe for this job yet: use the steps below."
    },
    "lane_questions": {
      "lane": "questions",
      "of": "lane_kind",
      "default": "none"
    }
  },
  "data": "own",
  "drive": 0.7,
  "weight": 2,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "post about a feature",
      "feature post",
      "write a post about a feature",
      "announce a feature",
      "post about the feature",
      "feature announcement"
    ],
    "ar": [
      "منشور عن ميزة",
      "اكتب منشورا عن ميزة",
      "منشور عن الميزة",
      "أعلن عن ميزة",
      "إعلان ميزة",
      "منشور ميزة جديدة"
    ]
  },
  "next": ["marketing.draft.approve", "marketing.carousel.make"]
}
---

## Task
Write a {{channel}} post for brand {{brand}} about the feature: {{topic}}. Arabic first, English mirrored.

## Context
- The lane ({{lane_kind}}): the tools, model lanes, effort and gates it was built for.

{{recipe}}

- Lane questions (when you ask the owner anything, ask only these; a lane question replaces a generic one about the same choice): {{lane_questions}}
- Brand: {{brand}}; repo: {{repo}}; channel: {{channel}}; today: {{today}}
- The reader is the person the feature helps, not a developer, unless the brand is Databayt.

## References
- Read the feature's code and docs in repo {{repo}} before you write a word, and keep the file names.
- Follow the draft skill: the copy rules and the media brief.

## Constraints
- Use the draft skill. Claims only from what the product does today; if you cannot find it in the code or docs, leave it out.
- No real names, faces or data of students or parents. No invented number, price or date.
- It stops at a draft; approval and publishing are separate steps.

## Deliverable
- The draft, Arabic first, English mirrored, marked DRAFT: not approved.
- The files that back each claim, and a question to the owner: ready for the review queue?

Done when: a draft about the feature exists for {{brand}}, Arabic first with the English mirror, marked DRAFT, and the files that back each claim are listed.
Stops at: the owner's yes in the approve queue.
