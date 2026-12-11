---
{
  "id": "marketing.carousel.make",
  "label": {
    "en": "Carousel",
    "ar": "كاروسيل"
  },
  "icon": "GalleryHorizontal",
  "when": {
    "intent": "build a multi-slide carousel for a brand"
  },
  "route": "do",
  "subs": ["social"],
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
      "ask": "what the carousel explains, in one line"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "lane_kind": {
      "choice": [
        "carousel"
      ],
      "default": "carousel"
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
  "drive": 0.6,
  "weight": 3,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "carousel",
      "make a carousel",
      "build a carousel",
      "multi-slide post",
      "slides for instagram",
      "swipe post"
    ],
    "ar": [
      "كاروسيل",
      "اعمل كاروسيل",
      "صمم كاروسيل",
      "منشور متعدد الشرائح",
      "سلايدات للانستغرام",
      "كاروسيل لعلامة"
    ]
  },
  "next": ["marketing.draft.approve"]
}
---

## Task
Build a carousel for brand {{brand}} that explains: {{topic}}. Write the deck, then render the slides at the platform sizes.

## Context
- The lane ({{lane_kind}}): the tools, model lanes, effort and gates it was built for.

{{recipe}}

- Lane questions (when you ask the owner anything, ask only these; a lane question replaces a generic one about the same choice): {{lane_questions}}
- Brand: {{brand}}; repo: {{repo}}; today: {{today}}
- Arabic first, English mirrored; one idea per slide.

## References
- Follow the carousel skill: the deck, the exact slide sizes, the checks.
- The brand and voice doctrine: https://github.com/databayt/kun/blob/main/content/docs/brand.mdx

## Constraints
- Use the carousel skill and stop at the review queue; approval is the owner's.
- Claims only from what the product does; read the code and docs for the feature first and cite the file.
- No real names, faces or data of students or parents. No invented number or date.

## Deliverable
- The slides and the deck text, marked DRAFT: not approved.
- The files you read for any claim, and a question to the owner: ready for the queue?

Done when: the deck text and the rendered slides of the carousel exist, marked DRAFT: not approved, with the files behind every claim.
Stops at: the owner's yes in the approve queue.
